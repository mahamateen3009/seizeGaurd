// Supabase Edge Function: send-sos-email
// Triggered by a Supabase Database Webhook on INSERT into public.sos_events.
// Verifies x-webhook-secret using constant-time comparison, queries opted-in Care Circle
// members server-side with SUPABASE_SERVICE_ROLE_KEY, and sends alerts via Resend.
// @ts-nocheck
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface SosWebhookRecord {
  id?: string;
  triggered_by?: string;
  circle_id?: string;
  lat?: number | null;
  lng?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  trigger_type?: string;
  status?: string;
  created_at?: string;
}

interface WebhookPayload {
  type?: string;
  table?: string;
  schema?: string;
  record?: SosWebhookRecord | null;
}

interface OptedInMemberRow {
  user_id: string;
  profiles:
  | {
    alert_email: string | null;
    email_alerts_enabled: boolean;
  }
  | Array<{
    alert_email: string | null;
    email_alerts_enabled: boolean;
  }>
  | null;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTriggerLabel(triggerType: string | undefined): string {
  switch (triggerType) {
    case 'manual_sos':
      return 'Manual SOS';
    case 'manual_log':
      return 'Manual Log';
    case 'erratic_touch':
      return 'Erratic Touch';
    case 'rapid_app_switch':
      return 'Rapid App Switching';
    case 'volume_button_mash':
      return 'Rapid Volume Button Presses';
    case 'power_button_toggle':
      return 'Rapid Power Button Toggles';
    case 'auto_fall':
    default:
      return 'Motion / Fall';
  }
}

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const expectedSecret = Deno.env.get('SOS_WEBHOOK_SECRET') ?? '';
  const providedSecret = req.headers.get('x-webhook-secret') ?? '';

  if (
    !expectedSecret ||
    !providedSecret ||
    !constantTimeEqual(providedSecret, expectedSecret)
  ) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let payload: WebhookPayload;
  try {
    payload = (await req.json()) as WebhookPayload;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  if (payload.type && payload.type !== 'INSERT') {
    return jsonResponse({ skipped: true, reason: 'Only INSERT events trigger emails' }, 200);
  }

  const record = payload.record;
  if (!record || record.status !== 'active') {
    return jsonResponse({ skipped: true, reason: 'SOS status is not active' }, 200);
  }

  if (!record.circle_id || !record.triggered_by) {
    return jsonResponse({ error: 'Missing required SOS event fields' }, 400);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const resendApiKey = Deno.env.get('RESEND_API_KEY') ?? '';
  const resendFromEmail = Deno.env.get('RESEND_FROM_EMAIL') ?? '';

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server database configuration incomplete' }, 500);
  }

  if (!resendApiKey || !resendFromEmail) {
    return jsonResponse({ error: 'Server email configuration incomplete' }, 500);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey);

  const [circleResult, patientResult, membersResult] = await Promise.all([
    adminClient
      .from('care_circles')
      .select('name')
      .eq('id', record.circle_id)
      .maybeSingle(),
    adminClient
      .from('profiles')
      .select('full_name')
      .eq('id', record.triggered_by)
      .maybeSingle(),
    adminClient
      .from('circle_members')
      .select('user_id, profiles!inner(alert_email, email_alerts_enabled)')
      .eq('circle_id', record.circle_id)
      .eq('profiles.email_alerts_enabled', true)
      .not('profiles.alert_email', 'is', null),
  ]);

  if (circleResult.error || patientResult.error || membersResult.error) {
    return jsonResponse({ error: 'Failed to query Care Circle recipients' }, 500);
  }

  const circleName = circleResult.data?.name?.trim() || 'Your Care Circle';
  const patientName = patientResult.data?.full_name?.trim() || 'A Care Circle member';

  const recipientSet = new Set<string>();
  for (const row of (membersResult.data ?? []) as OptedInMemberRow[]) {
    const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    const candidate = prof?.alert_email?.trim().toLowerCase() ?? '';
    if (prof?.email_alerts_enabled && candidate && EMAIL_REGEX.test(candidate)) {
      recipientSet.add(candidate);
    }
  }

  const recipients = Array.from(recipientSet);
  if (recipients.length === 0) {
    return jsonResponse({ sent: 0, message: 'No opted-in alert emails in circle' }, 200);
  }

  const lat =
    typeof record.lat === 'number' && Number.isFinite(record.lat)
      ? record.lat
      : typeof record.latitude === 'number' && Number.isFinite(record.latitude)
        ? record.latitude
        : null;
  const lng =
    typeof record.lng === 'number' && Number.isFinite(record.lng)
      ? record.lng
      : typeof record.longitude === 'number' && Number.isFinite(record.longitude)
        ? record.longitude
        : null;

  const mapsUrl =
    lat !== null && lng !== null
      ? `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`
      : null;

  const triggerLabel = formatTriggerLabel(record.trigger_type);
  const occurredDate = record.created_at ? new Date(record.created_at) : new Date();
  const formattedTime = Number.isNaN(occurredDate.getTime())
    ? new Date().toUTCString()
    : occurredDate.toUTCString();

  const subject = `SeizeGuard SOS Alert: ${patientName} (${circleName})`;

  const textLines = [
    `SEIZEGUARD EMERGENCY ALERT`,
    ``,
    `Care Circle: ${circleName}`,
    `Member: ${patientName}`,
    `Trigger Type: ${triggerLabel}`,
    `Time: ${formattedTime}`,
    mapsUrl ? `Location: ${mapsUrl}` : `Location: GPS coordinates were not available`,
    ``,
    `Please check in on ${patientName} or acknowledge this alert in SeizeGuard.`,
  ];
  const textBody = textLines.join('\n');

  const safeCircle = escapeHtml(circleName);
  const safePatient = escapeHtml(patientName);
  const safeTrigger = escapeHtml(triggerLabel);
  const safeTime = escapeHtml(formattedTime);
  const safeMapsUrl = mapsUrl ? escapeHtml(mapsUrl) : null;

  const htmlBody = `
<!doctype html>
<html>
  <body style="margin:0;padding:24px;background-color:#FAF6F0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#2E211B;">
    <div style="max-width:520px;margin:0 auto;background-color:#FFFDF9;border:1px solid #DECBB4;border-radius:20px;padding:24px;">
      <div style="display:inline-block;padding:6px 12px;border-radius:999px;background-color:#DC2626;color:#FFFFFF;font-size:12px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">
        Active SOS Alert
      </div>
      <h1 style="margin:14px 0 6px;font-size:20px;color:#2E211B;">
        ${safePatient} may need immediate help
      </h1>
      <p style="margin:0 0 18px;font-size:14px;color:#665044;line-height:1.5;">
        An active SeizeGuard emergency alert was triggered in your Care Circle.
      </p>

      <div style="background-color:#F5EFE6;border:1px solid #DECBB4;border-radius:14px;padding:16px;font-size:14px;line-height:1.7;">
        <div><strong>Care Circle:</strong> ${safeCircle}</div>
        <div><strong>Member:</strong> ${safePatient}</div>
        <div><strong>Trigger Type:</strong> ${safeTrigger}</div>
        <div><strong>Timestamp:</strong> ${safeTime}</div>
      </div>

      ${safeMapsUrl
      ? `<div style="margin-top:20px;">
               <a href="${safeMapsUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#8C583A;color:#FFFDF9;text-decoration:none;font-weight:700;font-size:14px;padding:12px 18px;border-radius:12px;">
                 Open Location in Google Maps
               </a>
             </div>`
      : `<p style="margin-top:16px;font-size:13px;color:#665044;">GPS coordinates were not available for this alert.</p>`
    }

      <p style="margin:22px 0 0;font-size:12px;color:#665044;border-top:1px solid #EFE6D8;padding-top:14px;">
        You received this email because you opted in to SeizeGuard SOS email alerts for your Care Circle. Manage this anytime in SeizeGuard &rarr; Account.
      </p>
    </div>
  </body>
</html>`.trim();

  // Send individually so recipients do not see each other's alert_email addresses
  const sendResults = await Promise.allSettled(
    recipients.map(async (toEmail) => {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: resendFromEmail,
          to: [toEmail],
          subject,
          html: htmlBody,
          text: textBody,
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Resend error (${res.status}): ${errText}`);
      }
    })
  );

  const sentCount = sendResults.filter((r) => r.status === 'fulfilled').length;
  const failedCount = sendResults.length - sentCount;

  if (sentCount === 0 && failedCount > 0) {
    return jsonResponse({ error: 'Failed to deliver SOS emails' }, 502);
  }

  return jsonResponse({ sent: sentCount, failed: failedCount }, 200);
});
