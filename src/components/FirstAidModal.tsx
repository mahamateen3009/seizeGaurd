import { HeartHandshake, PhoneCall, ShieldAlert, X } from 'lucide-react';

interface FirstAidModalProps {
  open: boolean;
  onClose: () => void;
}

const DO_STEPS = [
  {
    title: 'Stay with the person',
    detail: 'Remain calm and stay by their side until the seizure ends and they are fully alert.',
  },
  {
    title: 'Cushion their head & turn on side',
    detail:
      'Place something soft under their head and gently roll them onto one side (recovery position) if safe to help keep the airway clear.',
  },
  {
    title: 'Clear nearby hazards',
    detail:
      'Move sharp objects, furniture, hot items, or glasses away so they do not get injured.',
  },
  {
    title: 'Time the episode',
    detail:
      'Check the clock or use SeizeGuard Tracker to record how long active seizure movements last.',
  },
];

const DO_NOT_ITEMS = [
  'Do NOT hold them down or try to stop their movements.',
  'Do NOT put fingers, spoons, medication, or any object in their mouth.',
  'Do NOT offer water or food until they are completely awake and alert.',
];

export function FirstAidModal({ open, onClose }: FirstAidModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-aid-title"
      data-guard-ignore-touch="true"
      className="fixed inset-0 z-50 bg-[#2E211B]/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] shadow-2xl p-5 sm:p-6 space-y-5 text-[#2E211B]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center shrink-0">
              <HeartHandshake className="w-5 h-5 text-[#8C583A]" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#8C583A]">
                Caregiver Reference
              </p>
              <h2 id="first-aid-title" className="text-lg font-bold text-[#2E211B]">
                Seizure First-Aid Guide
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close First-Aid Guide"
            className="p-2 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-[#2E211B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step-by-step */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#665044]">
            Essential Steps
          </h3>
          {DO_STEPS.map((step, index) => (
            <div
              key={step.title}
              className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3.5 flex items-start gap-3"
            >
              <span className="w-6 h-6 rounded-full bg-[#8C583A] text-[#FFFDF9] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                {index + 1}
              </span>
              <div>
                <p className="text-sm font-bold text-[#2E211B]">{step.title}</p>
                <p className="text-xs text-[#665044] mt-0.5 leading-relaxed">{step.detail}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Do Not */}
        <div className="rounded-2xl bg-[#EFE6D8] border border-[#D6C3AC] p-4 space-y-2">
          <div className="flex items-center gap-2 text-[#73462C]">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <h3 className="text-xs font-bold uppercase tracking-wider">Important Precautions</h3>
          </div>
          <ul className="space-y-1.5 text-xs text-[#2E211B] leading-relaxed">
            {DO_NOT_ITEMS.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="text-[#8C583A] font-bold">•</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Emergency Call */}
        <div className="rounded-2xl bg-red-50 border border-red-200 p-4 flex items-start gap-3">
          <PhoneCall className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-red-800">
              When to Call Emergency Services
            </p>
            <p className="text-xs text-red-900 mt-1 leading-relaxed">
              Call emergency services immediately if the seizure lasts longer than{' '}
              <strong>5 minutes</strong>, another seizure starts before recovery, breathing is
              difficult afterward, the person is injured, pregnant, or it occurred in water.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-3 rounded-2xl bg-[#8C583A] hover:bg-[#73462C] text-[#FFFDF9] text-sm font-semibold transition-colors cursor-pointer"
        >
          Done Reading
        </button>
      </div>
    </div>
  );
}

