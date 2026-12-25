import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Calendar,
  CheckCircle2,
  ClipboardPlus,
  Clock,
  FileDown,
  Loader2,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import type {
  CareCircle,
  CircleMemberPublicProfile,
  SeizureLog,
} from '../types/database';
import { resolveCircleReportScope } from '../utils/circleScope';
import { exportDoctorReportPdf } from '../utils/exportReport';
import {
  classifyLog,
  formatClinicalEventType,
  getLogBadgeInfo,
  type LogCategory,
} from '../utils/logClassification';
import { ManualSeizureLogModal } from './ManualSeizureLogModal';

interface TrackerTabProps {
  onShowToast?: (message: string) => void;
}

type FilterMode = 'all' | LogCategory;

function formatDuration(totalSeconds: number): string {
  if (!totalSeconds || totalSeconds <= 0) return 'Not timed';
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${secs}s`;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function TrackerTab({ onShowToast }: TrackerTabProps) {
  const { user, profile } = useAuth();
  const [logs, setLogs] = useState<SeizureLog[]>([]);
  const [circles, setCircles] = useState<CareCircle[]>([]);
  const [circleMembers, setCircleMembers] = useState<CircleMemberPublicProfile[]>([]);
  const [selectedCircleId, setSelectedCircleId] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [localToast, setLocalToast] = useState<string | null>(null);

  const showToast = useCallback(
    (msg: string) => {
      if (onShowToast) {
        onShowToast(msg);
      } else {
        setLocalToast(msg);
        window.setTimeout(() => {
          setLocalToast((current) => (current === msg ? null : current));
        }, 3200);
      }
    },
    [onShowToast]
  );

  const fetchTrackerData = useCallback(
    async (showSpinner = false) => {
      if (!user) return;
      if (showSpinner) setRefreshing(true);
      setLoadError(null);

      try {
        const [logsRes, circlesRes, dirRes] = await Promise.all([
          supabase
            .from('seizure_logs')
            .select('*')
            .order('occurred_at', { ascending: false })
            .limit(100),
          supabase
            .from('care_circles')
            .select('id, name, invite_code, created_by, created_at')
            .order('created_at', { ascending: false }),
          supabase.rpc('get_circle_member_profiles'),
        ]);

        if (logsRes.error) {
          setLoadError(logsRes.error.message);
        } else {
          setLogs((logsRes.data ?? []) as SeizureLog[]);
        }

        if (!circlesRes.error && circlesRes.data) {
          const loadedCircles = circlesRes.data as CareCircle[];
          setCircles(loadedCircles);
          setSelectedCircleId((prev) => {
            if (prev === 'all') return 'all';
            if (loadedCircles.some((c) => c.id === prev)) return prev;
            return 'all';
          });
        }

        if (!dirRes.error && dirRes.data) {
          setCircleMembers(dirRes.data as CircleMemberPublicProfile[]);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  useEffect(() => {
    void fetchTrackerData(false);
  }, [fetchTrackerData]);

  // Realtime sync for seizure_logs across Care Circle members
  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel(`tracker-seizure-logs-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'seizure_logs' },
        () => {
          void fetchTrackerData(false);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, fetchTrackerData]);

  async function handleDeleteLog(logId: string) {
    if (!user) return;
    setDeletingId(logId);
    try {
      const { error } = await supabase
        .from('seizure_logs')
        .delete()
        .eq('id', logId)
        .eq('user_id', user.id);

      if (!error) {
        setLogs((prev) => prev.filter((item) => item.id !== logId));
      }
    } finally {
      setDeletingId(null);
    }
  }

  const currentUserName =
    profile?.full_name?.trim() ||
    (typeof user?.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : '') ||
    user?.email?.split('@')[0] ||
    'SeizeGuard Member';

  const circleNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of circles) {
      map[c.id] = c.name;
    }
    return map;
  }, [circles]);

  const memberNames = useMemo(() => {
    const namesMap: Record<string, string> = {};
    for (const member of circleMembers) {
      if (member.full_name?.trim()) {
        namesMap[member.user_id] = member.full_name.trim();
      }
    }
    if (user?.id && currentUserName) {
      namesMap[user.id] = currentUserName;
    }
    return namesMap;
  }, [circleMembers, user?.id, currentUserName]);

  // Circle-scoped logs for tracker stats and history list (non-mutating)
  const circleScopedLogs = useMemo(() => {
    if (selectedCircleId === 'all') return logs;
    return logs.filter((l) => l.circle_id === selectedCircleId);
  }, [logs, selectedCircleId]);

  const stats = useMemo(() => {
    const total = circleScopedLogs.length;
    const selfLoggedCount = circleScopedLogs.filter(
      (l) => classifyLog(l) === 'self_logged'
    ).length;
    const autoDetectedCount = circleScopedLogs.filter(
      (l) => classifyLog(l) === 'auto_detected'
    ).length;
    const emergencySosCount = circleScopedLogs.filter(
      (l) => classifyLog(l) === 'emergency_sos'
    ).length;
    const timed = circleScopedLogs.filter((l) => l.duration_seconds > 0);
    const avgSeconds =
      timed.length > 0
        ? Math.round(
            timed.reduce((sum, item) => sum + item.duration_seconds, 0) / timed.length
          )
        : 0;

    return {
      total,
      selfLoggedCount,
      autoDetectedCount,
      emergencySosCount,
      avgDurationLabel: avgSeconds > 0 ? formatDuration(avgSeconds) : '—',
    };
  }, [circleScopedLogs]);

  const filteredLogs = useMemo(() => {
    if (filterMode === 'all') return circleScopedLogs;
    return circleScopedLogs.filter((l) => classifyLog(l) === filterMode);
  }, [circleScopedLogs, filterMode]);

  // For PDF export, always scope strictly to a specific circle (or personal logs if no circles exist)
  const exportCircleId =
    selectedCircleId !== 'all' ? selectedCircleId : (circles[0]?.id ?? 'personal');

  const exportScope = useMemo(
    () =>
      resolveCircleReportScope({
        selectedCircleId: exportCircleId,
        circles,
        circleMembers,
        logs,
        currentUserId: user?.id ?? '',
        currentUserName,
      }),
    [exportCircleId, circles, circleMembers, logs, user?.id, currentUserName]
  );

  const handleDownloadDoctorReport = useCallback(() => {
    if (exportScope.scopedLogs.length === 0) return;
    const ok = exportDoctorReportPdf({
      patientName: exportScope.patientName,
      circleName: exportScope.circleName,
      logs: exportScope.scopedLogs,
      memberNames: exportScope.memberNames,
      circleNames: circleNameMap,
    });
    if (ok) {
      showToast(`Doctor report PDF downloaded (${exportScope.circleName})`);
    }
  }, [exportScope, circleNameMap, showToast]);

  return (
    <div className="space-y-4 text-[#2E211B]">
      {/* Local Toast fallback if parent doesn't supply one */}
      {localToast && (
        <div
          role="status"
          className="rounded-2xl bg-[#8C583A] text-[#FFFDF9] px-4 py-3 text-xs font-bold flex items-center gap-2 shadow-md"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{localToast}</span>
        </div>
      )}

      {/* Tracker Header & Manual Log CTA */}
      <section className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-5 space-y-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center shrink-0">
              <Activity className="w-5 h-5 text-[#8C583A]" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#2E211B]">Seizure Tracker</h2>
              <p className="text-xs text-[#665044]">
                Self-logged episodes, motion-guard alerts &amp; Emergency SOS history
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void fetchTrackerData(true)}
            disabled={refreshing}
            aria-label="Refresh seizure history"
            className="p-2 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-[#2E211B] transition-colors shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Care Circle Selector */}
        {circles.length > 0 && (
          <div className="space-y-1.5">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#665044]">
              <Users className="w-3.5 h-3.5 text-[#8C583A]" />
              Care Circle Scope
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCircleId('all')}
                className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                  selectedCircleId === 'all'
                    ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9]'
                    : 'bg-[#F5EFE6] border-[#DECBB4] text-[#665044] hover:text-[#2E211B]'
                }`}
              >
                All Circles
              </button>
              {circles.map((circle) => {
                const active = selectedCircleId === circle.id;
                return (
                  <button
                    key={circle.id}
                    type="button"
                    onClick={() => setSelectedCircleId(circle.id)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9]'
                        : 'bg-[#F5EFE6] border-[#DECBB4] text-[#665044] hover:text-[#2E211B]'
                    }`}
                  >
                    {circle.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="w-full py-3.5 px-4 rounded-2xl bg-[#8C583A] hover:bg-[#73462C] active:scale-[0.99] text-[#FFFDF9] text-sm font-bold transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            + Log Seizure Manually
          </button>

          <button
            type="button"
            disabled={loading || exportScope.scopedLogs.length === 0}
            onClick={handleDownloadDoctorReport}
            className="w-full py-3.5 px-4 rounded-2xl bg-[#EFE6D8] hover:bg-[#E5D7C3] disabled:opacity-55 disabled:cursor-not-allowed border border-[#D6C3AC] text-[#2E211B] text-sm font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-[#8C583A]" />
            Download Doctor Report (PDF)
          </button>
        </div>

        <p className="text-xs text-[#665044] text-center">
          Record an observed episode quietly without triggering SOS or emails.
        </p>

        {!loading && circles.length > 1 && selectedCircleId === 'all' && (
          <p className="text-[11px] text-[#665044] text-center">
            PDF export is scoped to <strong>{exportScope.circleName}</strong> (Patient:{' '}
            <strong>{exportScope.patientName}</strong>). Select another circle above to
            export its report.
          </p>
        )}

        {!loading && exportScope.scopedLogs.length === 0 && (
          <p className="text-[11px] text-[#665044] text-center">
            Record or log at least one seizure episode in {exportScope.circleName} to
            generate a printable Doctor Report.
          </p>
        )}

        {/* Stats Summary Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#665044]">
              Total Episodes
            </p>
            <p className="text-xl font-extrabold text-[#2E211B] mt-0.5">{stats.total}</p>
          </div>
          <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#665044]">
              Self-Logged
            </p>
            <p className="text-xl font-extrabold text-[#8C583A] mt-0.5">
              {stats.selfLoggedCount}
            </p>
          </div>
          <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#665044]">
              Auto-Detected
            </p>
            <p className="text-xl font-extrabold text-[#73462C] mt-0.5">
              {stats.autoDetectedCount}
            </p>
          </div>
          <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#665044]">
              Emergency SOS
            </p>
            <p className="text-xl font-extrabold text-red-700 mt-0.5">
              {stats.emergencySosCount}
            </p>
          </div>
        </div>
        <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] px-3.5 py-2 flex items-center justify-between text-xs">
          <span className="font-semibold text-[#665044]">Average Timed Duration</span>
          <span className="font-extrabold text-[#2E211B]">{stats.avgDurationLabel}</span>
        </div>
      </section>

      {/* History List & Filter Pills */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#665044]">
            Seizure History ({filteredLogs.length})
          </h3>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'self_logged', label: 'Self-Logged' },
                { key: 'auto_detected', label: 'Auto-Detected' },
                { key: 'emergency_sos', label: 'Emergency SOS' },
              ] as const
            ).map(({ key, label }) => {
              const active = filterMode === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterMode(key)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9]'
                      : 'bg-[#FFFDF9] border-[#DECBB4] text-[#665044] hover:text-[#2E211B]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {loadError && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs text-red-800">
            Could not load seizure history: {loadError}
          </div>
        )}

        {loading ? (
          <div className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-8 flex flex-col items-center justify-center gap-2 text-[#665044] shadow-sm">
            <Loader2 className="w-6 h-6 animate-spin text-[#8C583A]" />
            <p className="text-sm">Loading seizure history...</p>
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-6 text-center space-y-2.5 shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] text-[#8C583A] flex items-center justify-center mx-auto">
              <ClipboardPlus className="w-6 h-6" />
            </div>
            <h4 className="text-base font-bold text-[#2E211B]">
              {circleScopedLogs.length === 0
                ? 'No episodes recorded yet'
                : filterMode === 'self_logged'
                  ? 'No self-logged episodes yet'
                  : filterMode === 'auto_detected'
                    ? 'No auto-detected alerts yet'
                    : 'No Emergency SOS alerts yet'}
            </h4>
            <p className="text-xs text-[#665044] max-w-xs mx-auto leading-relaxed">
              {circleScopedLogs.length === 0
                ? 'Use "+ Log Seizure Manually" to record an observed episode when the phone wasn\'t nearby, without triggering a live SOS alarm.'
                : 'Switch filter tabs above or add a new entry to view matching events.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredLogs.map((entry) => {
              const badge = getLogBadgeInfo(entry);
              const eventTitle = formatClinicalEventType(entry);
              const memberName =
                memberNames[entry.user_id] ??
                (entry.user_id === user?.id ? 'You' : 'Care Circle Member');
              const circleName = entry.circle_id
                ? circleNameMap[entry.circle_id] ?? 'Care Circle'
                : 'Personal Log';
              const entryCircleScope = entry.circle_id
                ? resolveCircleReportScope({
                    selectedCircleId: entry.circle_id,
                    circles,
                    circleMembers,
                    logs,
                    currentUserId: user?.id ?? '',
                    currentUserName,
                  })
                : null;
              const circlePatientName = entryCircleScope?.patientName ?? '';
              const showSeparatePatient =
                Boolean(circlePatientName) &&
                circlePatientName.toLowerCase() !== memberName.toLowerCase();
              const isOwn = entry.user_id === user?.id;

              return (
                <article
                  key={entry.id}
                  className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 space-y-2.5 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${badge.classes}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-xs font-bold text-[#2E211B]">
                        {eventTitle}
                      </span>
                    </div>

                    {isOwn && (
                      <button
                        type="button"
                        disabled={deletingId === entry.id}
                        onClick={() => void handleDeleteLog(entry.id)}
                        aria-label="Delete log entry"
                        title="Delete entry"
                        className="p-1.5 rounded-lg text-[#665044] hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                      >
                        {deletingId === entry.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  {/* Timestamp & Duration Row */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#665044]">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#2E211B]">
                      <Calendar className="w-3.5 h-3.5 text-[#8C583A]" />
                      {formatDateTime(entry.occurred_at)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Clock className="w-3.5 h-3.5 text-[#8C583A]" />
                      Duration: {formatDuration(entry.duration_seconds)}
                    </span>
                  </div>

                  {/* Member, Circle & Trigger Metadata */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#665044]">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3 h-3 text-[#8C583A]" />
                      {showSeparatePatient
                        ? `Patient: ${circlePatientName} • Logged by ${memberName}${isOwn ? ' (You)' : ''} • ${circleName}`
                        : `${memberName}${isOwn ? ' (You)' : ''} • ${circleName}`}
                    </span>
                    {entry.possible_trigger && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F5EFE6] border border-[#DECBB4] text-[#73462C] font-semibold">
                        <Tag className="w-3 h-3" />
                        {entry.possible_trigger}
                      </span>
                    )}
                  </div>

                  {entry.notes && entry.notes.trim().length > 0 && (
                    <p className="text-xs text-[#2E211B] bg-[#F5EFE6] border border-[#DECBB4] rounded-2xl px-3.5 py-2.5 leading-relaxed">
                      {entry.notes}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ManualSeizureLogModal
        open={modalOpen}
        circles={circles}
        defaultCircleId={selectedCircleId !== 'all' ? selectedCircleId : undefined}
        onClose={() => setModalOpen(false)}
        onSaved={() => {
          void fetchTrackerData(false);
          showToast('Seizure logged to history');
        }}
      />
    </div>
  );
}
