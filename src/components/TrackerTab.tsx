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
import { exportDoctorReportPdf } from '../utils/exportReport';
import { ManualSeizureLogModal } from './ManualSeizureLogModal';

interface TrackerTabProps {
  onShowToast?: (message: string) => void;
}

type FilterMode = 'all' | 'manual_log' | 'alerts';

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

function getSourceBadge(source: SeizureLog['source']): {
  label: string;
  classes: string;
} {
  switch (source) {
    case 'manual_log':
      return {
        label: 'Manual Log',
        classes: 'bg-[#8C583A] text-[#FFFDF9] border-[#73462C]',
      };
    case 'manual_sos':
      return {
        label: 'Manual SOS',
        classes: 'bg-red-600 text-white border-red-700',
      };
    case 'auto_fall':
    default:
      return {
        label: 'Auto Alert',
        classes: 'bg-[#EFE6D8] text-[#73462C] border-[#D6C3AC]',
      };
  }
}

export function TrackerTab({ onShowToast }: TrackerTabProps) {
  const { user, profile } = useAuth();
  const [logs, setLogs] = useState<SeizureLog[]>([]);
  const [circles, setCircles] = useState<CareCircle[]>([]);
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});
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
          setCircles(circlesRes.data as CareCircle[]);
        }

        const namesMap: Record<string, string> = {};
        for (const member of (dirRes.data ?? []) as CircleMemberPublicProfile[]) {
          if (member.full_name) {
            namesMap[member.user_id] = member.full_name;
          }
        }
        if (profile?.full_name) {
          namesMap[user.id] = profile.full_name;
        }
        setMemberNames(namesMap);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, profile?.full_name]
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

  const circleNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of circles) {
      map[c.id] = c.name;
    }
    return map;
  }, [circles]);

  const stats = useMemo(() => {
    const total = logs.length;
    const manualCount = logs.filter((l) => l.source === 'manual_log').length;
    const alertCount = logs.filter((l) => l.source !== 'manual_log').length;
    const timed = logs.filter((l) => l.duration_seconds > 0);
    const avgSeconds =
      timed.length > 0
        ? Math.round(
            timed.reduce((sum, item) => sum + item.duration_seconds, 0) / timed.length
          )
        : 0;

    return {
      total,
      manualCount,
      alertCount,
      avgDurationLabel: avgSeconds > 0 ? formatDuration(avgSeconds) : '—',
    };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    if (filterMode === 'manual_log') {
      return logs.filter((l) => l.source === 'manual_log');
    }
    if (filterMode === 'alerts') {
      return logs.filter((l) => l.source !== 'manual_log');
    }
    return logs;
  }, [logs, filterMode]);

  const handleDownloadDoctorReport = useCallback(() => {
    if (logs.length === 0) return;
    const patientName =
      profile?.full_name?.trim() ||
      (typeof user?.user_metadata?.full_name === 'string'
        ? user.user_metadata.full_name
        : '') ||
      user?.email?.split('@')[0] ||
      'SeizeGuard Member';

    const ok = exportDoctorReportPdf({
      patientName,
      logs,
      memberNames,
      circleNames: circleNameMap,
    });
    if (ok) {
      showToast('Doctor report PDF downloaded');
    }
  }, [logs, profile?.full_name, user, memberNames, circleNameMap, showToast]);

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
                Complete timeline of manual entries, SOS alerts &amp; motion events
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
            disabled={loading || logs.length === 0}
            onClick={handleDownloadDoctorReport}
            className="w-full py-3.5 px-4 rounded-2xl bg-[#EFE6D8] hover:bg-[#E5D7C3] disabled:opacity-55 disabled:cursor-not-allowed border border-[#D6C3AC] text-[#2E211B] text-sm font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-[#8C583A]" />
            Download Doctor Report (PDF)
          </button>
        </div>

        {!loading && logs.length === 0 && (
          <p className="text-[11px] text-[#665044] text-center">
            Record or log at least one seizure episode to generate a printable Doctor Report.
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
              Manual Logs
            </p>
            <p className="text-xl font-extrabold text-[#8C583A] mt-0.5">
              {stats.manualCount}
            </p>
          </div>
          <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#665044]">
              SOS &amp; Auto
            </p>
            <p className="text-xl font-extrabold text-[#2E211B] mt-0.5">
              {stats.alertCount}
            </p>
          </div>
          <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#665044]">
              Avg Duration
            </p>
            <p className="text-xl font-extrabold text-[#2E211B] mt-0.5">
              {stats.avgDurationLabel}
            </p>
          </div>
        </div>
      </section>

      {/* History List & Filter Pills */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#665044]">
            Seizure History ({filteredLogs.length})
          </h3>
          <div className="flex items-center gap-1.5">
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'manual_log', label: 'Manual Logs' },
                { key: 'alerts', label: 'SOS & Auto' },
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
            <h4 className="text-base font-bold text-[#2E211B]">No episodes recorded yet</h4>
            <p className="text-xs text-[#665044] max-w-xs mx-auto leading-relaxed">
              Use &ldquo;+ Log Seizure Manually&rdquo; to record an observed episode when the
              phone wasn&apos;t nearby, without triggering a live SOS alarm.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredLogs.map((entry) => {
              const badge = getSourceBadge(entry.source);
              const memberName =
                memberNames[entry.user_id] ??
                (entry.user_id === user?.id ? 'You' : 'Care Circle Member');
              const circleName = entry.circle_id
                ? circleNameMap[entry.circle_id] ?? 'Care Circle'
                : 'Personal Log';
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
                      {entry.seizure_type && (
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#EFE6D8] text-[#2E211B] border border-[#D6C3AC]">
                          {entry.seizure_type}
                        </span>
                      )}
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
                      {memberName}
                      {entry.user_id === user?.id ? ' (You)' : ''} • {circleName}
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
        onClose={() => setModalOpen(false)}
        onSaved={() => {
          void fetchTrackerData(false);
          showToast('Seizure logged to history');
        }}
      />
    </div>
  );
}
