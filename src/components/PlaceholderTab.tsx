import type { LucideIcon } from 'lucide-react';

interface PlaceholderTabProps {
  title: string;
  subtitle: string;
  description: string;
  icon: LucideIcon;
  highlights: string[];
}

export function PlaceholderTab({
  title,
  subtitle,
  description,
  icon: Icon,
  highlights,
}: PlaceholderTabProps) {
  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-6 space-y-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center shrink-0">
            <Icon className="w-6 h-6 text-[#8C583A]" />
          </div>
          <div>
            <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-[#8C583A]">
              {subtitle}
            </span>
            <h2 className="text-xl font-bold text-[#2E211B]">{title}</h2>
          </div>
        </div>

        <p className="text-sm text-[#665044] leading-relaxed">{description}</p>

        <div className="pt-2 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[#665044]">
            Planned Capabilities
          </p>
          <ul className="space-y-2">
            {highlights.map((item) => (
              <li
                key={item}
                className="flex items-center gap-2.5 text-sm text-[#2E211B] bg-[#F5EFE6] border border-[#DECBB4] rounded-xl px-3.5 py-2.5"
              >
                <span className="w-2 h-2 rounded-full bg-[#8C583A] shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
