import type { SeizureType } from '../types/database';

export type LogCategory = 'self_logged' | 'auto_detected' | 'emergency_sos';

export interface ClassifiableLog {
  source?: string | null;
  trigger_type?: string | null;
  seizure_type?: SeizureType | string | null;
  notes?: string | null;
}

export interface LogBadgeInfo {
  category: LogCategory;
  label: string;
  classes: string;
}

function getNormalizedTypeText(entry: ClassifiableLog): string {
  return `${entry.source ?? ''} ${entry.trigger_type ?? ''}`.trim().toLowerCase();
}

/**
 * Single source of truth classifying every seizure/alert entry into:
 * - `'self_logged'`: manual logs recorded by user or caregiver
 * - `'auto_detected'`: motion, fall, touch, app-switch, or button-guard escalations
 * - `'emergency_sos'`: direct manual Emergency SOS alerts
 */
export function classifyLog(entry: ClassifiableLog): LogCategory {
  const typeText = getNormalizedTypeText(entry);
  const notesText = (entry.notes ?? '').trim().toLowerCase();

  // 1. Direct manual Emergency SOS alerts must stay distinct
  if (
    typeText.includes('manual_sos') ||
    typeText.includes('emergency_sos') ||
    typeText.includes('emergency sos') ||
    typeText.includes('manual sos')
  ) {
    return 'emergency_sos';
  }

  // 2. Manual / Self-logged episodes (manual_log, self-logged, self_logged, manual)
  if (
    typeText.includes('manual_log') ||
    typeText.includes('self_logged') ||
    typeText.includes('self-logged') ||
    typeText.includes('self logged') ||
    typeText === 'manual' ||
    (typeText.includes('manual') && !typeText.includes('sos'))
  ) {
    return 'self_logged';
  }

  // 3. Auto-detected motion / touch / button guard escalations
  if (
    typeText.includes('auto') ||
    typeText.includes('fall') ||
    typeText.includes('shake') ||
    typeText.includes('motion') ||
    typeText.includes('erratic') ||
    typeText.includes('app_switch') ||
    typeText.includes('volume') ||
    typeText.includes('power') ||
    typeText.includes('keypress')
  ) {
    return 'auto_detected';
  }

  // 4. Generic SOS identifier fallback
  if (typeText.includes('sos')) {
    return 'emergency_sos';
  }

  // 5. Fallback on notes text only when source/trigger_type is empty/unknown
  if (notesText.includes('manual sos') || notesText.includes('emergency sos')) {
    return 'emergency_sos';
  }
  if (
    notesText.includes('manual log') ||
    notesText.includes('self-logged') ||
    notesText.includes('self logged')
  ) {
    return 'self_logged';
  }

  return 'auto_detected';
}

/**
 * Returns consistent badge label, category, and Tailwind pill styling for UI cards.
 */
export function getLogBadgeInfo(entry: ClassifiableLog): LogBadgeInfo {
  const category = classifyLog(entry);

  if (category === 'emergency_sos') {
    return {
      category: 'emergency_sos',
      label: 'Emergency SOS',
      classes: 'bg-red-600 text-white border-red-700',
    };
  }

  if (category === 'self_logged') {
    return {
      category: 'self_logged',
      label: 'Self-Logged',
      classes: 'bg-[#8C583A] text-[#FFFDF9] border-[#73462C]',
    };
  }

  return {
    category: 'auto_detected',
    label: 'Auto-Detected',
    classes: 'bg-[#EFE6D8] text-[#73462C] border-[#D6C3AC]',
  };
}

/**
 * Returns plain-English clinical event label for history rows, alerts, and PDF reports.
 */
export function formatClinicalEventType(entry: ClassifiableLog): string {
  const category = classifyLog(entry);
  const typeText = getNormalizedTypeText(entry);
  const notesText = (entry.notes ?? '').trim().toLowerCase();
  const seizureType = entry.seizure_type?.trim();

  if (category === 'emergency_sos') {
    return 'Emergency SOS';
  }

  if (category === 'self_logged') {
    return seizureType ? `Self-Logged (${seizureType})` : 'Self-Logged';
  }

  if (typeText.includes('volume') || notesText.includes('volume_button_mash')) {
    return 'Auto-Detected (Volume Button)';
  }
  if (typeText.includes('power') || notesText.includes('power_button_toggle')) {
    return 'Auto-Detected (Power Toggle)';
  }
  if (typeText.includes('erratic') || notesText.includes('erratic_touch')) {
    return 'Auto-Detected (Erratic Touch)';
  }
  if (typeText.includes('app_switch') || notesText.includes('rapid_app_switch')) {
    return 'Auto-Detected (Rapid App Switch)';
  }

  return 'Auto-Detected (Fall / Motion)';
}
