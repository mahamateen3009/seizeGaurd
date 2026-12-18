import { useState, type FormEvent } from 'react';
import {
  BellRing,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthScreen() {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [alertEmail, setAlertEmail] = useState('');
  const [emailAlertsEnabled, setEmailAlertsEnabled] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    if (mode === 'signup' && !fullName.trim()) {
      setErrorMessage('Please enter your full name.');
      return;
    }

    if (!email.trim() || !password) {
      setErrorMessage('Please enter your email and password.');
      return;
    }

    if (password.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }

    const trimmedAlertEmail = alertEmail.trim();
    if (mode === 'signup') {
      if (trimmedAlertEmail && !EMAIL_REGEX.test(trimmedAlertEmail)) {
        setErrorMessage('Please enter a valid Alert Email address.');
        return;
      }
      if (emailAlertsEnabled && !trimmedAlertEmail) {
        setErrorMessage(
          'Enter an Alert Email address to enable SOS email alerts, or uncheck the opt-in box.'
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const result = await signUp(
          fullName,
          email,
          password,
          trimmedAlertEmail || undefined,
          emailAlertsEnabled
        );
        if (result.needsEmailConfirmation) {
          setInfoMessage(result.error);
          setMode('signin');
        } else if (result.error) {
          setErrorMessage(result.error);
        }
      } else {
        const result = await signIn(email, password);
        if (result.error) {
          setErrorMessage(result.error);
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#FAF6F0] text-[#2E211B] flex flex-col justify-center px-4 py-8 safe-pt safe-pb">
      <div className="w-full max-w-md mx-auto space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-3">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] shadow-sm">
            <ShieldCheck className="w-9 h-9 text-[#8C583A]" />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-[#2E211B]">SeizeGuard</h1>
            <p className="text-sm text-[#665044] mt-1">
              Personal seizure safety &amp; family Care Circle coordination
            </p>
          </div>
        </div>

        {/* Unified Role Callout */}
        <div className="rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] px-4 py-3 flex items-start gap-3">
          <Users className="w-5 h-5 text-[#8C583A] shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed text-[#665044]">
            <span className="font-bold text-[#2E211B]">Unified Protection:</span> Every
            account protects you and lets you act as a caregiver across one or more Care
            Circles at the same time.
          </p>
        </div>

        {/* Auth Card */}
        <div className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-6 shadow-sm space-y-5">
          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F5EFE6] border border-[#DECBB4]">
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setErrorMessage(null);
                setInfoMessage(null);
              }}
              className={`py-2.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'signup'
                  ? 'bg-[#8C583A] text-[#FFFDF9] shadow-sm'
                  : 'text-[#665044] hover:text-[#2E211B]'
              }`}
            >
              Sign Up
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setErrorMessage(null);
                setInfoMessage(null);
              }}
              className={`py-2.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'signin'
                  ? 'bg-[#8C583A] text-[#FFFDF9] shadow-sm'
                  : 'text-[#665044] hover:text-[#2E211B]'
              }`}
            >
              Sign In
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-full-name"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#665044]"
                >
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#8C583A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-full-name"
                    type="text"
                    autoComplete="name"
                    placeholder="e.g. Maha Mateen"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full h-12 pl-10 pr-4 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm text-[#2E211B] placeholder:text-[#9A8477] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block text-xs font-semibold uppercase tracking-wider text-[#665044]"
              >
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#8C583A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-12 pl-10 pr-4 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm text-[#2E211B] placeholder:text-[#9A8477] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="auth-password"
                className="block text-xs font-semibold uppercase tracking-wider text-[#665044]"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#8C583A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  placeholder="Minimum 6 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-12 pl-10 pr-11 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm text-[#2E211B] placeholder:text-[#9A8477] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#665044] hover:text-[#2E211B] cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {mode === 'signup' && (
              <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3.5 space-y-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-alert-email"
                    className="block text-xs font-semibold text-[#2E211B]"
                  >
                    Alert Email (optional — receive emergency emails when someone in your
                    Care Circle triggers SOS)
                  </label>
                  <div className="relative">
                    <BellRing className="w-4 h-4 text-[#8C583A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-alert-email"
                      type="email"
                      autoComplete="email"
                      placeholder="alerts@example.com"
                      value={alertEmail}
                      onChange={(e) => setAlertEmail(e.target.value)}
                      className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#FFFDF9] border border-[#D6C3AC] text-sm text-[#2E211B] placeholder:text-[#9A8477] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={emailAlertsEnabled}
                    onChange={(e) => setEmailAlertsEnabled(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[#D6C3AC] accent-[#8C583A] cursor-pointer"
                  />
                  <span className="text-xs font-medium text-[#2E211B] leading-snug">
                    Send me email alerts for active SOS events
                  </span>
                </label>

                <p className="text-[11px] leading-relaxed text-[#665044]">
                  Privacy: Your alert email is stored privately in your own profile and used
                  strictly for active Care Circle SOS notifications. Other users cannot
                  view it.
                </p>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 font-medium"
              >
                {errorMessage}
              </div>
            )}

            {infoMessage && (
              <div
                role="status"
                className="rounded-xl bg-[#EFE6D8] border border-[#D6C3AC] px-3.5 py-2.5 text-xs text-[#2E211B] font-medium"
              >
                {infoMessage}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-12 rounded-xl bg-[#8C583A] hover:bg-[#73462C] active:scale-[0.99] disabled:opacity-60 text-[#FFFDF9] font-semibold text-sm transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {mode === 'signup' ? 'Creating account...' : 'Signing in...'}
                </>
              ) : mode === 'signup' ? (
                'Create Account & Continue'
              ) : (
                'Sign In'
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
