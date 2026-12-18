import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Loader2,
  LogOut,
  Mail,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AccountModal({ open, onClose }: AccountModalProps) {
  const { user, profile, signOut, updateAlertEmailSettings, deleteAccount } = useAuth();
  const [createdCircles, setCreatedCircles] = useState<Array<{ id: string; name: string }>>([]);

  // Alert email state
  const [alertEmailInput, setAlertEmailInput] = useState('');
  const [emailAlertsEnabled, setEmailAlertsEnabled] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailStatus, setEmailStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Account deletion state
  const [confirmStep, setConfirmStep] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !user) return;
    setAlertEmailInput(profile?.alert_email ?? '');
    setEmailAlertsEnabled(Boolean(profile?.email_alerts_enabled));
    setEmailStatus(null);
    setConfirmStep(false);
    setConfirmText('');
    setErrorMessage(null);

    void supabase
      .from('care_circles')
      .select('id, name')
      .eq('created_by', user.id)
      .then(({ data }) => {
        setCreatedCircles((data ?? []) as Array<{ id: string; name: string }>);
      });
  }, [open, user, profile?.alert_email, profile?.email_alerts_enabled]);

  if (!open || !user) return null;

  const displayName =
    profile?.full_name?.trim() ||
    (typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : '') ||
    user.email?.split('@')[0] ||
    'Member';

  const canDelete = confirmText.trim().toUpperCase() === 'DELETE';

  async function handleSaveAlertEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEmailStatus(null);

    const trimmed = alertEmailInput.trim();
    if (trimmed && !EMAIL_REGEX.test(trimmed)) {
      setEmailStatus({
        type: 'error',
        text: 'Please enter a valid email address.',
      });
      return;
    }

    if (emailAlertsEnabled && !trimmed) {
      setEmailStatus({
        type: 'error',
        text: 'Enter an alert email address before turning SOS email alerts on.',
      });
      return;
    }

    setSavingEmail(true);
    try {
      const { error } = await updateAlertEmailSettings(
        trimmed || null,
        trimmed ? emailAlertsEnabled : false
      );
      if (error) {
        setEmailStatus({ type: 'error', text: error });
        return;
      }
      setEmailStatus({
        type: 'success',
        text: trimmed
          ? emailAlertsEnabled
            ? 'Alert email saved and SOS email notifications enabled.'
            : 'Alert email saved (currently paused).'
          : 'Alert email cleared.',
      });
    } finally {
      setSavingEmail(false);
    }
  }

  async function handleRemoveAlertEmail() {
    setSavingEmail(true);
    setEmailStatus(null);
    try {
      const { error } = await updateAlertEmailSettings(null, false);
      if (error) {
        setEmailStatus({ type: 'error', text: error });
        return;
      }
      setAlertEmailInput('');
      setEmailAlertsEnabled(false);
      setEmailStatus({
        type: 'success',
        text: 'Alert email removed from your profile.',
      });
    } finally {
      setSavingEmail(false);
    }
  }

  async function handleDeleteAccount() {
    if (!canDelete) return;
    setDeleting(true);
    setErrorMessage(null);

    try {
      const { error } = await deleteAccount();
      if (error) {
        setErrorMessage(error);
        return;
      }
      onClose();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      data-guard-ignore-touch="true"
      className="fixed inset-0 z-50 bg-[#2E211B]/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] shadow-2xl p-6 space-y-5 text-[#2E211B]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center shrink-0">
              <User className="w-5 h-5 text-[#8C583A]" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#8C583A]">
                Account &amp; Privacy
              </p>
              <h2 id="account-modal-title" className="text-lg font-bold text-[#2E211B]">
                {displayName}
              </h2>
              <p className="text-xs text-[#665044]">{user.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="p-2 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-[#2E211B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Emergency Email Alerts Section */}
        <form
          onSubmit={handleSaveAlertEmail}
          className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-[#8C583A]" />
              <h3 className="text-sm font-bold text-[#2E211B]">SOS Email Alerts</h3>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={emailAlertsEnabled}
              aria-label="Toggle SOS email alerts"
              onClick={() => setEmailAlertsEnabled((prev) => !prev)}
              className={`relative w-12 h-7 rounded-full border transition-colors shrink-0 cursor-pointer flex items-center px-0.5 ${
                emailAlertsEnabled
                  ? 'bg-[#8C583A] border-[#73462C]'
                  : 'bg-[#FFFDF9] border-[#D6C3AC]'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full shadow-sm transition-transform ${
                  emailAlertsEnabled
                    ? 'translate-x-5 bg-[#FFFDF9]'
                    : 'translate-x-0 bg-[#D6C3AC]'
                }`}
              />
            </button>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="account-alert-email"
              className="block text-xs font-semibold text-[#665044]"
            >
              Alert Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#8C583A] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="account-alert-email"
                type="email"
                value={alertEmailInput}
                onChange={(e) => setAlertEmailInput(e.target.value)}
                placeholder="alerts@example.com"
                className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#FFFDF9] border border-[#D6C3AC] text-sm text-[#2E211B] placeholder:text-[#9A8477] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
              />
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-[#665044]">
            Your alert email is stored privately in your profile and used strictly to send
            emergency emails for active Care Circle SOS events.
          </p>

          {emailStatus && (
            <div
              role="status"
              className={`rounded-xl px-3 py-2 text-xs border flex items-start gap-2 ${
                emailStatus.type === 'success'
                  ? 'bg-[#EFE6D8] border-[#8C583A]/40 text-[#2E211B]'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {emailStatus.type === 'success' && (
                <CheckCircle2 className="w-4 h-4 text-[#8C583A] shrink-0 mt-0.5" />
              )}
              <span>{emailStatus.text}</span>
            </div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="submit"
              disabled={savingEmail}
              className="flex-1 py-2.5 px-3 rounded-xl bg-[#8C583A] hover:bg-[#73462C] disabled:opacity-60 text-[#FFFDF9] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              {savingEmail && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Email Alerts
            </button>

            {profile?.alert_email && (
              <button
                type="button"
                disabled={savingEmail}
                onClick={() => void handleRemoveAlertEmail()}
                className="py-2.5 px-3 rounded-xl bg-[#FFFDF9] hover:bg-[#EFE6D8] disabled:opacity-60 border border-[#D6C3AC] text-xs font-bold text-[#73462C] transition-colors cursor-pointer"
              >
                Remove
              </button>
            )}
          </div>
        </form>

        {/* Sign Out */}
        <button
          type="button"
          onClick={() => {
            onClose();
            void signOut();
          }}
          className="w-full py-3 px-4 rounded-2xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-sm font-semibold text-[#2E211B] flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4 text-[#8C583A]" />
          Sign Out of SeizeGuard
        </button>

        {/* Delete Account Section */}
        <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-[#2E211B]">Delete Account</h3>
              <p className="text-xs text-[#665044] leading-relaxed">
                Permanently remove your SeizeGuard login, profile, and seizure logs.
              </p>
              {createdCircles.length > 0 ? (
                <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
                  You created{' '}
                  <strong>
                    {createdCircles.map((c) => c.name).join(', ')}
                  </strong>
                  . Deleting your account will cascade-delete{' '}
                  {createdCircles.length === 1 ? 'this Care Circle' : 'these Care Circles'},
                  all memberships, and circle SOS alerts.
                </p>
              ) : (
                <p className="text-xs text-[#665044] leading-relaxed">
                  As a Care Circle member/caregiver, deleting your account only removes
                  your own profile and memberships without deleting others&apos; circles.
                </p>
              )}
            </div>
          </div>

          {!confirmStep ? (
            <button
              type="button"
              onClick={() => setConfirmStep(true)}
              className="w-full py-2.5 px-4 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-xs font-bold text-red-700 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete My Account
            </button>
          ) : (
            <div className="space-y-2.5 pt-1">
              <label
                htmlFor="delete-account-confirm"
                className="block text-xs font-semibold text-[#2E211B]"
              >
                Type <span className="font-mono font-bold text-red-700">DELETE</span> to
                permanently erase your account:
              </label>
              <input
                id="delete-account-confirm"
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="Type DELETE"
                autoCapitalize="characters"
                className="w-full h-11 px-3.5 rounded-xl bg-[#FFFDF9] border border-[#D6C3AC] text-sm font-mono uppercase text-[#2E211B] placeholder:text-[#9A8477] placeholder:normal-case focus:outline-none focus:border-red-500"
              />

              {errorMessage && (
                <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {errorMessage}
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    setConfirmStep(false);
                    setConfirmText('');
                    setErrorMessage(null);
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-[#FFFDF9] hover:bg-[#EFE6D8] border border-[#D6C3AC] text-xs font-bold text-[#2E211B] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!canDelete || deleting}
                  onClick={() => void handleDeleteAccount()}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {deleting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  Confirm Delete
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
