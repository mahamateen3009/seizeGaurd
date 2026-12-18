import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { SeizureLog, SeizureType, SosEvent, TriggerType } from '../types/database';

export interface DoctorReportInput {
  patientName: string;
  logs: SeizureLog[];
  memberNames?: Record<string, string>;
  circleNames?: Record<string, string>;
  sosEvents?: SosEvent[];
}

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const MAX_TABLE_ROWS = 40;

function formatReadableDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  const day = date.getDate();
  const month = MONTHS_SHORT[date.getMonth()];
  const year = date.getFullYear();

  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;

  return `${day} ${month} ${year}, ${hours}:${minutes} ${ampm}`;
}

function formatReadableDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]} ${date.getFullYear()}`;
}

function formatDuration(totalSeconds: number | undefined | null): string {
  if (!totalSeconds || totalSeconds <= 0) return '—';
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${secs}s`;
}

function formatEventType(
  source: SeizureLog['source'],
  seizureType?: SeizureType | null,
  notes?: string
): string {
  if (source === 'manual_log') {
    return seizureType ? `Manual Log (${seizureType})` : 'Manual Seizure Log';
  }
  if (source === 'manual_sos') {
    return 'Manual SOS Alert';
  }

  const lowerNotes = (notes ?? '').toLowerCase();
  if (lowerNotes.includes('volume_button_mash')) return 'Volume Button Alert';
  if (lowerNotes.includes('power_button_toggle')) return 'Power Toggle Alert';
  if (lowerNotes.includes('erratic_touch')) return 'Erratic Touch Alert';
  if (lowerNotes.includes('rapid_app_switch')) return 'Rapid App-Switch Alert';

  return 'Auto Fall / Motion Alert';
}

function formatSosTriggerType(
  triggerType: TriggerType,
  seizureType?: SeizureType | null
): string {
  switch (triggerType) {
    case 'manual_log':
      return seizureType ? `Manual Log (${seizureType})` : 'Manual Seizure Log';
    case 'manual_sos':
      return 'Manual SOS Alert';
    case 'erratic_touch':
      return 'Erratic Touch Alert';
    case 'rapid_app_switch':
      return 'Rapid App-Switch Alert';
    case 'volume_button_mash':
      return 'Volume Button Alert';
    case 'power_button_toggle':
      return 'Power Toggle Alert';
    case 'auto_fall':
    default:
      return 'Auto Fall / Motion Alert';
  }
}

function sanitizeNotesText(rawNotes: string | undefined): string {
  if (!rawNotes) return '';
  const trimmed = rawNotes.trim();
  if (!trimmed) return '';
  // Strip raw JSON payloads or UUIDs if any legacy text contains them
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) return '';
  return trimmed
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      ''
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildContextNotes(
  possibleTrigger: string | null | undefined,
  rawNotes: string | undefined,
  circleName?: string,
  memberName?: string
): string {
  const parts: string[] = [];

  if (possibleTrigger && possibleTrigger.trim() && possibleTrigger.trim() !== 'Unknown') {
    parts.push(`Trigger: ${possibleTrigger.trim()}`);
  } else if (possibleTrigger?.trim() === 'Unknown') {
    parts.push('Trigger: Unknown');
  }

  const cleanNotes = sanitizeNotesText(rawNotes);
  if (cleanNotes) {
    parts.push(cleanNotes);
  }

  if (circleName) {
    parts.push(`Circle: ${circleName}`);
  }
  if (memberName) {
    parts.push(`Reported by: ${memberName}`);
  }

  return parts.length > 0 ? parts.join(' | ') : '—';
}

interface NormalizedReportRow {
  occurredAtIso: string;
  occurredMs: number;
  isManual: boolean;
  durationSeconds: number;
  eventTypeLabel: string;
  contextNotes: string;
}

function normalizeReportRows(input: DoctorReportInput): NormalizedReportRow[] {
  const { logs, sosEvents = [], memberNames = {}, circleNames = {} } = input;

  if (logs.length > 0) {
    return logs
      .map((entry) => {
        const ms = new Date(entry.occurred_at).getTime();
        const circleName = entry.circle_id ? circleNames[entry.circle_id] : undefined;
        const memberName = memberNames[entry.user_id];
        return {
          occurredAtIso: entry.occurred_at,
          occurredMs: Number.isNaN(ms) ? 0 : ms,
          isManual: entry.source === 'manual_log',
          durationSeconds: entry.duration_seconds ?? 0,
          eventTypeLabel: formatEventType(entry.source, entry.seizure_type, entry.notes),
          contextNotes: buildContextNotes(
            entry.possible_trigger,
            entry.notes,
            circleName,
            memberName
          ),
        };
      })
      .sort((a, b) => b.occurredMs - a.occurredMs);
  }

  // Fallback if only sos_events are loaded
  return sosEvents
    .map((ev) => {
      const ms = new Date(ev.created_at).getTime();
      const circleName = circleNames[ev.circle_id];
      const memberName = memberNames[ev.triggered_by];
      return {
        occurredAtIso: ev.created_at,
        occurredMs: Number.isNaN(ms) ? 0 : ms,
        isManual: ev.trigger_type === 'manual_log',
        durationSeconds: ev.duration_seconds ?? 0,
        eventTypeLabel: formatSosTriggerType(ev.trigger_type, ev.seizure_type),
        contextNotes: buildContextNotes(
          ev.possible_trigger,
          ev.notes,
          circleName,
          memberName
        ),
      };
    })
    .sort((a, b) => b.occurredMs - a.occurredMs);
}

/**
 * Generates and downloads a concise, doctor-friendly A4 PDF clinical summary
 * completely client-side from currently loaded Supabase logs.
 */
export function exportDoctorReportPdf(input: DoctorReportInput): boolean {
  const allRows = normalizeReportRows(input);
  if (allRows.length === 0) {
    return false;
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;

  const totalCount = allRows.length;
  const manualCount = allRows.filter((r) => r.isManual).length;
  const sosCount = totalCount - manualCount;
  const timedRows = allRows.filter((r) => r.durationSeconds > 0);
  const avgDurationSec =
    timedRows.length > 0
      ? Math.round(
          timedRows.reduce((acc, r) => acc + r.durationSeconds, 0) / timedRows.length
        )
      : 0;

  const newestRow = allRows[0];
  const oldestRow = allRows[allRows.length - 1];
  const newestDateStr = formatReadableDate(newestRow.occurredAtIso);
  const oldestDateStr = formatReadableDate(oldestRow.occurredAtIso);
  const dateRangeLabel =
    oldestDateStr === newestDateStr
      ? newestDateStr
      : `${oldestDateStr} – ${newestDateStr}`;

  const generatedAtLabel = formatReadableDateTime(new Date().toISOString());
  const cleanPatientName = input.patientName.trim() || 'SeizeGuard Member';

  // Top Header Bar
  doc.setFillColor(245, 239, 230); // #F5EFE6
  doc.setDrawColor(222, 203, 180); // #DECBB4
  doc.roundedRect(marginX, 14, contentWidth, 28, 3, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(46, 33, 27); // #2E211B
  doc.text('SeizeGuard Clinical Summary', marginX + 5, 23);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(102, 80, 68); // #665044
  doc.text(`Patient: ${cleanPatientName}`, marginX + 5, 30);
  doc.text(`Date Range: ${dateRangeLabel}`, marginX + 5, 36);

  doc.text(`Report Generated: ${generatedAtLabel}`, pageWidth - marginX - 5, 30, {
    align: 'right',
  });

  // Quick Summary Box (3-4 short lines)
  const summaryY = 47;
  const summaryHeight = 27;
  doc.setFillColor(255, 253, 249); // #FFFDF9
  doc.setDrawColor(214, 195, 172); // #D6C3AC
  doc.roundedRect(marginX, summaryY, contentWidth, summaryHeight, 3, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(115, 70, 44); // #73462C
  doc.text('QUICK SUMMARY', marginX + 5, summaryY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(46, 33, 27);
  const recentNote =
    totalCount > MAX_TABLE_ROWS
      ? ` (table lists ${MAX_TABLE_ROWS} most recent)`
      : '';
  doc.text(
    `Total Events Logged: ${totalCount}${recentNote}`,
    marginX + 5,
    summaryY + 12
  );
  doc.text(
    `SOS / Emergency Events: ${sosCount}   •   Manual Logs: ${manualCount}`,
    marginX + 5,
    summaryY + 17.5
  );
  doc.text(
    `Most Recent Event: ${formatReadableDateTime(newestRow.occurredAtIso)}`,
    marginX + 5,
    summaryY + 23
  );
  if (avgDurationSec > 0) {
    doc.text(
      `Avg. Timed Duration: ${formatDuration(avgDurationSec)}`,
      pageWidth - marginX - 5,
      summaryY + 23,
      { align: 'right' }
    );
  }

  // Event Table (concise, recent entries for 1-2 pages max)
  const tableRows = allRows.slice(0, MAX_TABLE_ROWS).map((row) => [
    formatReadableDateTime(row.occurredAtIso),
    row.eventTypeLabel,
    formatDuration(row.durationSeconds),
    row.contextNotes,
  ]);

  autoTable(doc, {
    startY: summaryY + summaryHeight + 6,
    margin: { left: marginX, right: marginX, top: 14, bottom: 18 },
    head: [['Date & Time', 'Event Type', 'Duration / Severity', 'Notes / Context']],
    body: tableRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: { top: 2.5, right: 3, bottom: 2.5, left: 3 },
      textColor: [46, 33, 27],
      lineColor: [222, 203, 180],
      lineWidth: 0.2,
      valign: 'top',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [239, 230, 216], // #EFE6D8 subtle warm beige header
      textColor: [46, 33, 27],
      fontStyle: 'bold',
      fontSize: 8.5,
      lineColor: [214, 195, 172],
      lineWidth: 0.25,
    },
    alternateRowStyles: {
      fillColor: [250, 246, 240], // #FAF6F0
    },
    columnStyles: {
      0: { cellWidth: 37 },
      1: { cellWidth: 42 },
      2: { cellWidth: 30 },
      3: { cellWidth: 'auto' },
    },
  });

  // Page Footer with Muted Text & Page Numbers
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(102, 80, 68);
    doc.text(
      'Generated by SeizeGuard Care Circle for medical review.',
      marginX,
      pageHeight - 9
    );
    doc.text(`Page ${page} of ${totalPages}`, pageWidth - marginX, pageHeight - 9, {
      align: 'right',
    });
  }

  const today = new Date();
  const dateStamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(today.getDate()).padStart(2, '0')}`;
  doc.save(`SeizeGuard-Doctor-Report-${dateStamp}.pdf`);
  return true;
}
