import {
  AlertOctagon,
  CheckCheck,
  Clock,
  ExternalLink,
  Loader2,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import type { SosEvent } from '../types/database';

export interface EnrichedSosEvent extends SosEvent {
  triggeredByName: string;
  acknowledgedByName: string | null;
  circleName: string;
}

interface CaregiverAlertsPanelProps {
  events: EnrichedSosEvent[];
  loading: boolean;
  currentUserId: string;
  updatingId: string | null;
  onAcknowledge: (eventId: string) => void;
  onResolve: (eventId: string) => void;
}

function formatClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRelative(iso: string): string {
  const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 30) return 'Just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(iso).toLocaleDateString();
}

function formatTriggerLabel(triggerType: SosEvent['trigger_type']): string {
  switch (triggerType) {
    case 'manual_sos':
      return 'Manual SOS Button';
    case 'manual_log':
      return 'Manual Log';
    case 'erratic_touch':
      return 'Erratic Screen Tapping';
    case 'rapid_app_switch':
      return 'Rapid App Switching';
    case 'volume_button_mash':
      return 'Rapid Volume Button Presses';
    case 'power_button_toggle':
      return 'Rapid Power Button Toggles';
    case 'auto_fall':
    default:
      return 'Auto Fall / Motion Detection';
  }
}

export function CaregiverAlertsPanel({
  events,
  loading,
  currentUserId,
  updatingId,
  onAcknowledge,
  onResolve,
}: CaregiverAlertsPanelProps) {
  const alertEvents = events.filter((e) => e.trigger_type !== 'manual_log');
  const openEvents = alertEvents.filter((e) => e.status !== 'resolved');
  const recentResolved = alertEvents.filter((e) => e.status === 'resolved').slice(0, 3);

  return (
    <section className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 space-y-3.5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center border ${
              openEvents.some((e) => e.status === 'active')
                ? 'bg-red-100 border-red-300 text-red-700'
                : 'bg-[#EFE6D8] border-[#DECBB4] text-[#8C583A]'
            }`}
          >
            <AlertOctagon className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#2E211B]">Caregiver Live Alerts</h2>
            <p className="text-xs text-[#665044]">
              Real-time SOS &amp; fall alerts across your Care Circles
            </p>
          </div>
        </div>

        {openEvents.length > 0 && (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-600 text-white">
            {openEvents.length} Open
          </span>
        )}
      </div>

      {loading ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#665044]">
          <Loader2 className="w-4 h-4 animate-spin text-[#8C583A]" />
          Listening for Care Circle alerts...
        </div>
      ) : openEvents.length === 0 ? (
        <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] px-4 py-4 flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-[#8C583A] shrink-0" />
          <p className="text-xs text-[#665044] leading-relaxed">
            No active alerts right now. Any SOS or uncancelled fall alert in your Care Circles
            will appear here immediately.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {openEvents.map((ev) => {
            const isActive = ev.status === 'active';
            const isUpdating = updatingId === ev.id;
            const hasCoords = ev.lat != null && ev.lng != null;
            const mapsUrl = hasCoords
              ? `https://www.google.com/maps?q=${ev.lat},${ev.lng}`
              : null;

            return (
              <div
                key={ev.id}
                className={`rounded-2xl p-4 border space-y-3 ${
                  isActive
                    ? 'bg-red-50/90 border-red-300'
                    : 'bg-[#EFE6D8] border-[#D6C3AC]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-[#2E211B]">
                        {ev.triggeredByName}
                        {ev.triggered_by === currentUserId ? ' (You)' : ''}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                          isActive
                            ? 'bg-red-600 text-white animate-pulse'
                            : 'bg-[#8C583A] text-[#FFFDF9]'
                        }`}
                      >
                        {isActive ? 'Active SOS' : 'Acknowledged'}
                      </span>
                    </div>
                    <p className="text-xs text-[#665044] mt-0.5">
                      {formatTriggerLabel(ev.trigger_type)} • {ev.circleName}
                    </p>
                  </div>

                  <div className="text-right text-[11px] text-[#665044] shrink-0">
                    <div className="inline-flex items-center gap-1 font-semibold text-[#2E211B]">
                      <Clock className="w-3 h-3 text-[#8C583A]" />
                      {formatClockTime(ev.created_at)}
                    </div>
                    <div>{formatRelative(ev.created_at)}</div>
                  </div>
                </div>

                {ev.acknowledged_by && (
                  <p className="text-xs text-[#73462C] font-medium">
                    Acknowledged by {ev.acknowledgedByName ?? 'Care Circle Member'}
                  </p>
                )}

                {mapsUrl ? (
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#73462C] hover:text-[#2E211B] underline underline-offset-2"
                  >
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    Open Location in Google Maps ({ev.lat!.toFixed(4)}, {ev.lng!.toFixed(4)})
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ) : (
                  <p className="text-xs text-[#665044] inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    GPS coordinates unavailable for this alert
                  </p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  {isActive && (
                    <button
                      type="button"
                      disabled={isUpdating}
                      onClick={() => onAcknowledge(ev.id)}
                      className="flex-1 py-2.5 px-3 rounded-xl bg-[#8C583A] hover:bg-[#73462C] disabled:opacity-60 text-[#FFFDF9] text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {isUpdating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCheck className="w-3.5 h-3.5" />
                      )}
                      Acknowledge
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isUpdating}
                    onClick={() => onResolve(ev.id)}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-[#FFFDF9] hover:bg-[#F5EFE6] disabled:opacity-60 border border-[#D6C3AC] text-[#2E211B] text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isUpdating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 text-[#8C583A]" />
                    )}
                    Resolve
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {recentResolved.length > 0 && (
        <div className="pt-2 border-t border-[#EFE6D8] space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#665044]">
            Recently Resolved
          </p>
          {recentResolved.map((ev) => (
            <div
              key={ev.id}
              className="flex items-center justify-between gap-2 text-xs text-[#665044] bg-[#F5EFE6] rounded-xl px-3 py-2"
            >
              <span className="truncate">
                <strong className="text-[#2E211B]">{ev.triggeredByName}</strong> •{' '}
                {ev.trigger_type === 'manual_sos' ? 'Manual SOS' : 'Auto Alert'} ({ev.circleName})
              </span>
              <span className="shrink-0 text-[11px]">{formatRelative(ev.created_at)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

