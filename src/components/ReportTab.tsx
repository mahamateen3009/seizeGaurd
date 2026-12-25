import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Clock,
  FileDown,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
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
} from '../utils/logClassification';

interface ReportTabProps {
  onShowToast?: (message: string) => void;
}

function formatShortDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString([], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '—';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${secs}s`;
}

export function ReportTab({ onShowToast }: ReportTabProps) {
  const { user, profile } = useAuth();
  const [logs, setLogs] = useState<SeizureLog[]>([]);
  const [circles, setCircles] = useState<CareCircle[]>([]);
  const [circleMembers, setCircleMembers] = useState<CircleMemberPublicProfile[]>([]);
  const [selectedCircleId, setSelectedCircleId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadReportData = useCallback(
    async (showSpinner = false) => {
      if (!user) return;
      if (showSpinner) setRefreshing(true);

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

        if (!logsRes.error && logsRes.data) {
          setLogs(logsRes.data as SeizureLog[]);
        }
        if (!circlesRes.error && circlesRes.data) {
          const loadedCircles = circlesRes.data as CareCircle[];
          setCircles(loadedCircles);
          setSelectedCircleId((prev) => {
            if (prev && loadedCircles.some((c) => c.id === prev)) return prev;
            if (prev === 'personal' && loadedCircles.length === 0) return 'personal';
            return loadedCircles[0]?.id ?? 'personal';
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
    void loadReportData(false);
  }, [loadReportData]);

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

  const reportScope = useMemo(
    () =>
      resolveCircleReportScope({
        selectedCircleId,
        circles,
        circleMembers,
        logs,
        currentUserId: user?.id ?? '',
        currentUserName,
      }),
    [selectedCircleId, circles, circleMembers, logs, user?.id, currentUserName]
  );

  const summary = useMemo(() => {
    const scoped = reportScope.scopedLogs;
    const total = scoped.length;
    const selfLoggedCount = scoped.filter((l) => classifyLog(l) === 'self_logged').length;
    const autoDetectedCount = scoped.filter(
      (l) => classifyLog(l) === 'auto_detected'
    ).length;
    const emergencySosCount = scoped.filter(
      (l) => classifyLog(l) === 'emergency_sos'
    ).length;
    const latest = scoped[0]?.occurred_at ?? null;
    return {
      total,
      selfLoggedCount,
      autoDetectedCount,
      emergencySosCount,
      latest,
    };
  }, [reportScope.scopedLogs]);

  function handleDownloadPdf() {
    if (reportScope.scopedLogs.length === 0) return;
    const ok = exportDoctorReportPdf({
      patientName: reportScope.patientName,
      circleName: reportScope.circleName,
      logs: reportScope.scopedLogs,
      memberNames: reportScope.memberNames,
      circleNames: circleNameMap,
    });
    if (ok) {
      onShowToast?.(`Doctor report PDF downloaded (${reportScope.circleName})`);
    }
  }

  return (
    <div className="space-y-4 text-[#2E211B]">
      {/* Clinical Summary Export Card */}
      <section className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-5 space-y-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5 text-[#8C583A]" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[#2E211B]">
                Clinician Summary Report
              </h2>
              <p className="text-xs text-[#665044]">
                Export a circle-scoped A4 PDF summary for your neurologist or care visit
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadReportData(true)}
            disabled={refreshing}
            aria-label="Refresh report data"
            className="p-2 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-[#2E211B] transition-colors shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Care Circle Selector */}
        {circles.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#665044]">
              <Users className="w-3.5 h-3.5 text-[#8C583A]" />
              <span>Select Care Circle for Report</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {circles.map((circle) => {
                const active = selectedCircleId === circle.id;
                return (
                  <button
                    key={circle.id}
                    type="button"
                    onClick={() => setSelectedCircleId(circle.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9] shadow-sm'
                        : 'bg-[#F5EFE6] border-[#DECBB4] text-[#2E211B] hover:bg-[#EFE6D8]'
                    }`}
                  >
                    {circle.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Report Preview Stats */}
        <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#665044]">Care Circle</span>
            <span className="font-bold text-[#73462C]">{reportScope.circleName}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#665044]">Patient</span>
            <span className="font-bold text-[#2E211B]">{reportScope.patientName}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#665044]">Total Events in Circle</span>
            <span className="font-bold text-[#2E211B]">{summary.total}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#665044]">Breakdown</span>
            <span className="font-bold text-[#2E211B] text-right">
              {summary.selfLoggedCount} Self-Logged • {summary.autoDetectedCount} Auto •{' '}
              {summary.emergencySosCount} SOS
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#665044]">Most Recent Event</span>
            <span className="font-semibold text-[#2E211B]">
              {summary.latest ? formatShortDateTime(summary.latest) : 'None yet'}
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={loading || reportScope.scopedLogs.length === 0}
          onClick={handleDownloadPdf}
          className="w-full py-3.5 px-4 rounded-2xl bg-[#8C583A] hover:bg-[#73462C] disabled:opacity-55 disabled:cursor-not-allowed text-[#FFFDF9] text-sm font-bold transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
        >
          <FileDown className="w-4 h-4" />
          Download Doctor Report (PDF)
        </button>

        {!loading && reportScope.scopedLogs.length === 0 && (
          <p className="text-xs text-[#665044] text-center">
            No seizure logs recorded in {reportScope.circleName} yet. Log an episode in
            Guard or Tracker to generate a PDF report for this circle.
          </p>
        )}
      </section>

      {/* Recent Preview */}
      <section className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 space-y-3 shadow-sm">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#665044]">
            Included Events Preview ({reportScope.circleName})
          </h3>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8C583A]">
            <ShieldCheck className="w-3.5 h-3.5" />
            Client-side A4 PDF
          </span>
        </div>

        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#665044]">
            <Loader2 className="w-4 h-4 animate-spin text-[#8C583A]" />
            Loading clinical history...
          </div>
        ) : reportScope.scopedLogs.length === 0 ? (
          <p className="text-xs text-[#665044] bg-[#F5EFE6] border border-[#DECBB4] rounded-2xl p-4">
            No events found for {reportScope.circleName} yet. Switch circles above or log
            an episode to preview it here.
          </p>
        ) : (
          <div className="space-y-2">
            {reportScope.scopedLogs.slice(0, 5).map((entry) => {
              const badge = getLogBadgeInfo(entry);
              return (
                <div
                  key={entry.id}
                  className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${badge.classes}`}
                      >
                        {badge.label}
                      </span>
                      <p className="font-bold text-[#2E211B] truncate">
                        {formatClinicalEventType(entry)}
                      </p>
                    </div>
                    <p className="text-[11px] text-[#665044] inline-flex items-center gap-1 mt-1">
                      <Calendar className="w-3 h-3 text-[#8C583A]" />
                      {formatShortDateTime(entry.occurred_at)}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 font-semibold text-[#73462C] shrink-0">
                    <Clock className="w-3 h-3" />
                    {formatDuration(entry.duration_seconds)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
