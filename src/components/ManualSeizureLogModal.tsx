import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CalendarClock,
  ClipboardPlus,
  Clock,
  FileText,
  Loader2,
  ShieldCheck,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import type { CareCircle, SeizureType } from '../types/database';

interface ManualSeizureLogModalProps {
  open: boolean;
  circles: CareCircle[];
  defaultCircleId?: string;
  onClose: () => void;
  onSaved: () => void;
}

const SEIZURE_TYPES: SeizureType[] = [
  'Tonic-Clonic',
  'Absence',
  'Focal',
  'Myoclonic',
  'Other',
];

const TRIGGER_TAGS = [
  'Missed dose',
  'Lack of sleep',
  'Stress',
  'Illness',
  'Unknown',
] as const;

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function ManualSeizureLogModal({
  open,
  circles,
  defaultCircleId,
  onClose,
  onSaved,
}: ManualSeizureLogModalProps) {
  const { user } = useAuth();

  const [occurredAtLocal, setOccurredAtLocal] = useState(() =>
    toLocalDateTimeInputValue(new Date())
  );
  const [seizureType, setSeizureType] = useState<SeizureType>('Tonic-Clonic');
  const [durationMinutes, setDurationMinutes] = useState('1');
  const [durationSeconds, setDurationSeconds] = useState('0');
  const [selectedTriggers, setSelectedTriggers] = useState<string[]>(['Unknown']);
  const [selectedCircleId, setSelectedCircleId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;

    const preferredCircleId =
      defaultCircleId && circles.some((c) => c.id === defaultCircleId)
        ? defaultCircleId
        : (circles[0]?.id ?? '');

    setOccurredAtLocal(toLocalDateTimeInputValue(new Date()));
    setSeizureType('Tonic-Clonic');
    setDurationMinutes('1');
    setDurationSeconds('0');
    setSelectedTriggers(['Unknown']);
    setSelectedCircleId(preferredCircleId);
    setNotes('');
    setErrorMessage(null);
  }, [open, defaultCircleId, circles]);

  useEffect(() => {
    if (!open || selectedCircleId || circles.length === 0) return;
    const preferredCircleId =
      defaultCircleId && circles.some((c) => c.id === defaultCircleId)
        ? defaultCircleId
        : circles[0].id;
    setSelectedCircleId(preferredCircleId);
  }, [open, selectedCircleId, defaultCircleId, circles]);

  if (!open || !user) return null;

  function toggleTrigger(tag: string) {
    setSelectedTriggers((prev) => {
      if (tag === 'Unknown') {
        return prev.includes('Unknown') ? [] : ['Unknown'];
      }
      const withoutUnknown = prev.filter((t) => t !== 'Unknown');
      if (withoutUnknown.includes(tag)) {
        return withoutUnknown.filter((t) => t !== tag);
      }
      return [...withoutUnknown, tag];
    });
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!user) return;
    setErrorMessage(null);

    const parsedDate = new Date(occurredAtLocal);
    if (Number.isNaN(parsedDate.getTime())) {
      setErrorMessage('Please choose a valid date and time.');
      return;
    }

    const mins = Math.max(0, Number.parseInt(durationMinutes || '0', 10) || 0);
    const secs = Math.max(0, Math.min(59, Number.parseInt(durationSeconds || '0', 10) || 0));
    const totalDurationSeconds = mins * 60 + secs;

    const occurredAtIso = parsedDate.toISOString();
    const triggerText =
      selectedTriggers.length > 0 ? selectedTriggers.join(', ') : 'Unknown';
    const trimmedNotes = notes.trim();
    const targetCircleId = selectedCircleId || null;

    setSaving(true);
    try {
      // 1. Insert canonical episode record into public.seizure_logs
      const { error: logError } = await supabase.from('seizure_logs').insert({
        user_id: user.id,
        circle_id: targetCircleId,
        occurred_at: occurredAtIso,
        duration_seconds: totalDurationSeconds,
        source: 'manual_log',
        seizure_type: seizureType,
        possible_trigger: triggerText,
        notes: trimmedNotes,
      });

      if (logError) {
        // Fallback if schema hasn't had seizure_type / possible_trigger columns migrated yet
        const fallbackNotes = [
          `Type: ${seizureType}`,
          `Trigger: ${triggerText}`,
          trimmedNotes,
        ]
          .filter(Boolean)
          .join(' • ');

        const { error: fallbackLogError } = await supabase.from('seizure_logs').insert({
          user_id: user.id,
          circle_id: targetCircleId,
          occurred_at: occurredAtIso,
          duration_seconds: totalDurationSeconds,
          source: 'manual_log',
          notes: fallbackNotes,
        });

        if (fallbackLogError) {
          setErrorMessage(fallbackLogError.message);
          return;
        }
      }

      // 2. Also record quietly into public.sos_events with status='resolved' & trigger_type='manual_log'
      // so it does NOT trigger live SOS alarms or the active-only email webhook.
      if (targetCircleId) {
        const { error: sosLogError } = await supabase.from('sos_events').insert({
          triggered_by: user.id,
          circle_id: targetCircleId,
          trigger_type: 'manual_log',
          status: 'resolved',
          seizure_type: seizureType,
          duration_seconds: totalDurationSeconds,
          possible_trigger: triggerText,
          notes: trimmedNotes,
          created_at: occurredAtIso,
        });

        if (sosLogError) {
          // Graceful fallback if sos_events columns haven't been migrated yet
          await supabase.from('sos_events').insert({
            triggered_by: user.id,
            circle_id: targetCircleId,
            trigger_type: 'manual_log',
            status: 'resolved',
            created_at: occurredAtIso,
          });
        }
      }

      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-log-title"
      data-guard-ignore-touch="true"
      className="fixed inset-0 z-50 bg-[#2E211B]/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] shadow-2xl p-5 sm:p-6 space-y-5 text-[#2E211B]">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center shrink-0">
              <ClipboardPlus className="w-5 h-5 text-[#8C583A]" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#8C583A]">
                Quiet History Entry
              </p>
              <h2 id="manual-log-title" className="text-lg font-bold text-[#2E211B]">
                Log Seizure Manually
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close manual seizure log"
            className="p-2 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-[#2E211B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quiet Log Reassurance */}
        <div className="rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[#665044]">
          <ShieldCheck className="w-4 h-4 text-[#8C583A] shrink-0" />
          <span>
            Saves quietly as a resolved history entry — no SOS alarm or emergency email will
            be sent.
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Date & Time Picker */}
          <div className="space-y-1.5">
            <label
              htmlFor="manual-log-datetime"
              className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#665044]"
            >
              <CalendarClock className="w-3.5 h-3.5 text-[#8C583A]" />
              When did it happen?
            </label>
            <input
              id="manual-log-datetime"
              type="datetime-local"
              value={occurredAtLocal}
              max={toLocalDateTimeInputValue(new Date(Date.now() + 60000))}
              onChange={(e) => setOccurredAtLocal(e.target.value)}
              required
              className="w-full h-11 px-3.5 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm font-medium text-[#2E211B] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
            />
          </div>

          {/* Seizure Type Pills */}
          <div className="space-y-2">
            <span className="block text-xs font-bold uppercase tracking-wider text-[#665044]">
              Seizure Type
            </span>
            <div className="flex flex-wrap gap-2">
              {SEIZURE_TYPES.map((type) => {
                const selected = seizureType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setSeizureType(type)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9] shadow-sm'
                        : 'bg-[#F5EFE6] border-[#DECBB4] text-[#2E211B] hover:bg-[#EFE6D8]'
                    }`}
                  >
                    {type}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Approximate Duration */}
          <div className="space-y-1.5">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#665044]">
              <Clock className="w-3.5 h-3.5 text-[#8C583A]" />
              Approximate Duration
            </span>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="manual-log-minutes"
                  className="block text-[11px] font-semibold text-[#665044] mb-1"
                >
                  Minutes
                </label>
                <input
                  id="manual-log-minutes"
                  type="number"
                  min={0}
                  max={180}
                  inputMode="numeric"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm font-semibold text-[#2E211B] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
                />
              </div>
              <div>
                <label
                  htmlFor="manual-log-seconds"
                  className="block text-[11px] font-semibold text-[#665044] mb-1"
                >
                  Seconds
                </label>
                <input
                  id="manual-log-seconds"
                  type="number"
                  min={0}
                  max={59}
                  inputMode="numeric"
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm font-semibold text-[#2E211B] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
                />
              </div>
            </div>
          </div>

          {/* Possible Trigger Tags */}
          <div className="space-y-2">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#665044]">
              <Tag className="w-3.5 h-3.5 text-[#8C583A]" />
              Possible Trigger
            </span>
            <div className="flex flex-wrap gap-2">
              {TRIGGER_TAGS.map((tag) => {
                const active = selectedTriggers.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTrigger(tag)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#73462C] border-[#5E3822] text-[#FFFDF9] shadow-sm'
                        : 'bg-[#F5EFE6] border-[#DECBB4] text-[#665044] hover:text-[#2E211B]'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Care Circle Association */}
          {circles.length > 0 && (
            <div className="space-y-1.5">
              <label
                htmlFor="manual-log-circle"
                className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#665044]"
              >
                <Users className="w-3.5 h-3.5 text-[#8C583A]" />
                Share in Care Circle History
              </label>
              <select
                id="manual-log-circle"
                value={selectedCircleId}
                onChange={(e) => setSelectedCircleId(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm font-medium text-[#2E211B] focus:outline-none focus:border-[#8C583A]"
              >
                {circles.map((circle) => (
                  <option key={circle.id} value={circle.id}>
                    {circle.name}
                  </option>
                ))}
                <option value="">Personal log only (not shared)</option>
              </select>
            </div>
          )}

          {/* Notes */}
          <div className="space-y-1.5">
            <label
              htmlFor="manual-log-notes"
              className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#665044]"
            >
              <FileText className="w-3.5 h-3.5 text-[#8C583A]" />
              Notes (Optional)
            </label>
            <textarea
              id="manual-log-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="What happened / recovery details"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm text-[#2E211B] placeholder:text-[#9A8477] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20 resize-none"
            />
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 font-medium"
            >
              {errorMessage}
            </div>
          )}

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="py-3 px-4 rounded-2xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-xs font-bold text-[#2E211B] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 py-3 px-5 rounded-2xl bg-[#8C583A] hover:bg-[#73462C] disabled:opacity-60 text-[#FFFDF9] text-sm font-bold transition-colors flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save to Seizure Log'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
