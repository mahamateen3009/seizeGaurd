import { useCallback, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  FileText,
  Loader2,
  Shield,
  ShieldCheck,
  UserCog,
  Users,
} from 'lucide-react';
import { AccountModal } from './components/AccountModal';
import { AuthScreen } from './components/AuthScreen';
import { CircleTab } from './components/CircleTab';
import { GuardTab } from './components/GuardTab';
import { PlaceholderTab } from './components/PlaceholderTab';
import { TrackerTab } from './components/TrackerTab';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { useGeolocation } from './hooks/useGeolocation';
import type { Coordinates } from './lib/geo';

type TabKey = 'guard' | 'circle' | 'tracker' | 'report';

function SeizeGuardShell() {
  const { user, profile, loading, updateOwnLocation } = useAuth();
  const [activeTab, setActiveTab] = useState<TabKey>('guard');
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  const handleLocationChange = useCallback(
    (nextCoords: Coordinates) => updateOwnLocation(nextCoords.lat, nextCoords.lng),
    [updateOwnLocation]
  );

  const { coords, accuracy, status, errorMessage, requestRefresh, getFreshLocation } =
    useGeolocation({
      enabled: Boolean(user),
      onLocationChange: handleLocationChange,
    });

  if (loading) {
    return (
      <div className="min-h-dvh bg-[#FAF6F0] flex flex-col items-center justify-center gap-3 text-[#2E211B]">
        <Loader2 className="w-8 h-8 animate-spin text-[#8C583A]" />
        <p className="text-sm font-medium">Loading SeizeGuard...</p>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const displayName =
    profile?.full_name?.trim() ||
    (typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : '') ||
    user.email?.split('@')[0] ||
    'Member';

  const navItems: Array<{ key: TabKey; label: string; icon: typeof Shield }> = [
    { key: 'guard', label: 'Guard', icon: Shield },
    { key: 'circle', label: 'Circle', icon: Users },
    { key: 'tracker', label: 'Tracker', icon: Activity },
    { key: 'report', label: 'Report', icon: FileText },
  ];

  return (
    <div className="min-h-dvh bg-[#FAF6F0] text-[#2E211B] flex flex-col">
      {/* Top App Bar */}
      <header className="sticky top-0 z-20 bg-[#FFFDF9]/95 backdrop-blur-md border-b border-[#DECBB4] safe-pt">
        <div className="max-w-lg mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-[#8C583A]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight text-[#2E211B] leading-tight">
                SeizeGuard
              </h1>
              <p className="text-[11px] text-[#665044] truncate">
                {displayName} •{' '}
                <span
                  className={
                    profile?.is_guard_active ? 'text-[#8C583A] font-semibold' : ''
                  }
                >
                  {profile?.is_guard_active ? 'Guard Active' : 'Standby'}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setAccountModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-xs font-semibold text-[#2E211B] transition-colors shrink-0 cursor-pointer"
          >
            <UserCog className="w-3.5 h-3.5 text-[#8C583A]" />
            Account
          </button>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <main className="flex-1 w-full max-w-lg mx-auto px-4 pt-4 pb-28">
        {activeTab === 'guard' && (
          <GuardTab
            myCoords={coords}
            geoStatus={status}
            geoError={errorMessage}
            geoAccuracy={accuracy}
            onRefreshGeo={requestRefresh}
            getFreshLocation={getFreshLocation}
            onNavigateToCircle={() => setActiveTab('circle')}
            onShowToast={showToast}
          />
        )}

        {activeTab === 'circle' && (
          <CircleTab
            myCoords={coords}
            geoStatus={status}
            geoError={errorMessage}
            geoAccuracy={accuracy}
            onRefreshGeo={requestRefresh}
          />
        )}

        {activeTab === 'tracker' && <TrackerTab onShowToast={showToast} />}

        {activeTab === 'report' && (
          <PlaceholderTab
            title="Clinician Summary Report"
            subtitle="Report Tab • Coming Next"
            description="Generate clean seizure frequency and duration summaries ready to share with your neurologist or care team."
            icon={FileText}
            highlights={[
              'Frequency, duration, and time-of-day trends from seizure logs',
              'Printable / shareable neurologist visit summary',
              'Exportable event history scoped to your Care Circle',
            ]}
          />
        )}
      </main>

      {/* Mobile-First Bottom Tab Navigation */}
      <nav
        aria-label="Primary Navigation"
        className="fixed bottom-0 inset-x-0 z-30 bg-[#FFFDF9]/95 backdrop-blur-md border-t border-[#DECBB4] safe-pb"
      >
        <div className="max-w-lg mx-auto grid grid-cols-4 px-2 pt-2">
          {navItems.map(({ key, label, icon: Icon }) => {
            const isActive = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-2xl transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#73462C]'
                    : 'text-[#665044] hover:text-[#2E211B]'
                }`}
              >
                <span
                  className={`px-3.5 py-1 rounded-full transition-colors ${
                    isActive
                      ? 'bg-[#8C583A] text-[#FFFDF9]'
                      : 'bg-transparent'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Global Confirmation Toast */}
      {toastMessage && (
        <div className="fixed bottom-24 inset-x-0 z-40 px-4 pointer-events-none">
          <div
            role="status"
            className="max-w-sm mx-auto rounded-2xl bg-[#8C583A] border border-[#73462C] text-[#FFFDF9] px-4 py-3 text-xs font-bold shadow-lg flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        </div>
      )}

      {/* Account, Sign Out & Delete Account Modal */}
      <AccountModal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <SeizeGuardShell />
    </AuthProvider>
  );
}
