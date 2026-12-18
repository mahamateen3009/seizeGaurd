import { AlertTriangle, Volume2, VolumeX, ShieldCheck } from 'lucide-react';

export type CountdownReason =
  | 'fall_impact'
  | 'repeated_shake'
  | 'erratic_touch'
  | 'rapid_app_switch'
  | 'volume_button_mash'
  | 'power_button_toggle'
  | 'abnormal_keypress'
  | 'simulated';

interface GuardCountdownModalProps {
  secondsLeft: number;
  totalSeconds: number;
  reason: CountdownReason;
  isMuted: boolean;
  targetCircleNames: string[];
  onToggleMute: () => void;
  onCancel: () => void;
}

const REASON_LABELS: Record<CountdownReason, string> = {
  fall_impact: 'Sudden Fall or Impact Detected',
  repeated_shake: 'Sustained Shaking Motion Detected',
  erratic_touch: 'Erratic Screen Tapping Detected',
  rapid_app_switch: 'Rapid App Switching Detected',
  volume_button_mash: 'Rapid Volume Button Mashing Detected',
  power_button_toggle: 'Rapid Power Button Toggling Detected',
  abnormal_keypress: 'Abnormal Rapid Key Activity Detected',
  simulated: 'Simulated Fall / Shake Test',
};

export function GuardCountdownModal({
  secondsLeft,
  totalSeconds,
  reason,
  isMuted,
  targetCircleNames,
  onToggleMute,
  onCancel,
}: GuardCountdownModalProps) {
  const progress = Math.max(0, Math.min(1, secondsLeft / totalSeconds));
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="countdown-title"
      data-guard-ignore-touch="true"
      className="fixed inset-0 z-50 bg-[#2E211B]/55 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#FFFDF9] border-2 border-[#DECBB4] shadow-2xl p-6 space-y-5 text-[#2E211B]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-red-600/12 border border-red-600/30 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-6 h-6 text-red-700" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
                Safety Check Active
              </p>
              <h2 id="countdown-title" className="text-lg font-bold text-[#2E211B]">
                {REASON_LABELS[reason]}
              </h2>
            </div>
          </div>

          <button
            type="button"
            data-guard-ignore-touch="true"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Unmute siren' : 'Mute siren'}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-xs font-semibold text-[#2E211B] transition-colors shrink-0 cursor-pointer"
          >
            {isMuted ? (
              <>
                <VolumeX className="w-4 h-4 text-[#8C583A]" />
                Muted
              </>
            ) : (
              <>
                <Volume2 className="w-4 h-4 text-red-700 animate-pulse" />
                Mute
              </>
            )}
          </button>
        </div>

        {/* Countdown Ring */}
        <div className="flex flex-col items-center justify-center py-2">
          <div className="relative w-36 h-36 flex items-center justify-center">
            <svg className="w-36 h-36 -rotate-90" viewBox="0 0 128 128">
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke="#EFE6D8"
                strokeWidth="10"
              />
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke="#DC2626"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                className="transition-all duration-700 ease-linear"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-4xl font-extrabold tabular-nums text-[#2E211B]">
                {secondsLeft}
              </span>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#665044]">
                seconds
              </span>
            </div>
          </div>

          <p className="text-center text-sm text-[#665044] mt-3 leading-relaxed">
            {targetCircleNames.length > 0 ? (
              <>
                Alerting{' '}
                <span className="font-semibold text-[#2E211B]">
                  {targetCircleNames.join(', ')}
                </span>{' '}
                with your GPS location when timer reaches zero.
              </>
            ) : (
              'Logging event when timer reaches zero. Join a Care Circle to notify caregivers.'
            )}
          </p>
        </div>

        {/* Primary Cancel Action */}
        <button
          type="button"
          data-guard-ignore-touch="true"
          onClick={onCancel}
          className="w-full py-4 px-5 rounded-2xl bg-[#8C583A] hover:bg-[#73462C] active:scale-[0.99] text-[#FFFDF9] font-bold text-base shadow-lg transition-all flex items-center justify-center gap-2.5 cursor-pointer"
        >
          <ShieldCheck className="w-5 h-5" />
          I&apos;m Okay / Cancel Alert
        </button>
      </div>
    </div>
  );
}

