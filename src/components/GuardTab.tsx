import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  Bell,
  BellOff,
  CheckCircle2,
  ClipboardPlus,
  FileDown,
  Hand,
  HeartHandshake,
  Loader2,
  MapPin,
  Navigation,
  Radio,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useAbnormalTouchDetector } from '../hooks/useAbnormalTouchDetector';
import type { GeoStatus } from '../hooks/useGeolocation';
import { useMotionDetector, type MotionSensitivity } from '../hooks/useMotionDetector';
import type { Coordinates } from '../lib/geo';
import { enableBrowserPushNotifications, showEmergencyNotification } from '../lib/push';
import { SeizeGuardNative, isNativeAndroidGuardSupported, type NativeGuardConfig } from '../lib/nativeGuard';
import { siren } from '../lib/siren';
import { supabase } from '../lib/supabase';
import type {
  CareCircle,
  CircleMemberPublicProfile,
  SeizureLog,
  SosEvent,
} from '../types/database';
import { resolveCircleReportScope } from '../utils/circleScope';
import { exportDoctorReportPdf } from '../utils/exportReport';
import { CaregiverAlertsPanel, type EnrichedSosEvent } from './CaregiverAlertsPanel';
import { FirstAidModal } from './FirstAidModal';
import { GuardCountdownModal, type CountdownReason } from './GuardCountdownModal';
import { ManualSeizureLogModal } from './ManualSeizureLogModal';

interface GuardTabProps {
  myCoords: Coordinates | null;
  geoStatus: GeoStatus;
  geoError: string | null;
  geoAccuracy: number | null;
  onRefreshGeo: () => void;
  getFreshLocation: () => Promise<Coordinates | null>;
  onNavigateToCircle: () => void;
  onShowToast?: (message: string) => void;
}

interface RawCircleRow {
  id: string;
  name: string;
  invite_code: string;
  created_by: string;
  created_at: string;
}

const COUNTDOWN_SECONDS = 20;

const SENSITIVITY_OPTIONS: Array<{
  value: MotionSensitivity;
  label: string;
  hint: string;
}> = [
  { value: 'gentle', label: 'Gentle', hint: 'Catches lighter shaking & drops' },
  { value: 'balanced', label: 'Balanced', hint: 'Default • drops + moderate shakes' },
  { value: 'standard', label: 'Standard', hint: 'Only strong impacts or shaking' },
];

export function GuardTab({
  myCoords,
  geoStatus,
  geoError,
  geoAccuracy,
  onRefreshGeo,
  getFreshLocation,
  onNavigateToCircle,
  onShowToast,
}: GuardTabProps) {
  const { user, session, profile, setGuardActive, updatePushSubscription } = useAuth();
  const useNativeAndroid = isNativeAndroidGuardSupported();

  // Guard & detection settings
  const [togglingGuard, setTogglingGuard] = useState(false);
  const [guardError, setGuardError] = useState<string | null>(null);
  const [sensitivity, setSensitivity] = useState<MotionSensitivity>('balanced');
  const [touchDetectionEnabled, setTouchDetectionEnabled] = useState(true);

  // Care circles & target selection
  const [circles, setCircles] = useState<CareCircle[]>([]);
  const [circleMembers, setCircleMembers] = useState<CircleMemberPublicProfile[]>([]);
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});
  const [selectedCircleIds, setSelectedCircleIds] = useState<string[]>([]);
  const [reportCircleId, setReportCircleId] = useState<string>('');

  // Countdown & siren state
  const [countdownState, setCountdownState] = useState<{
    secondsLeft: number;
    reason: CountdownReason;
    source: 'web' | 'native';
  } | null>(null);
  const [nativeMagnitude, setNativeMagnitude] = useState(0);
  const [accessibilityEnabled, setAccessibilityEnabled] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const cooldownUntilRef = useRef<number>(0);

  // SOS & alert dispatch feedback
  const [sendingSos, setSendingSos] = useState(false);
  const [dispatchNotice, setDispatchNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Caregiver live alerts & logs for Doctor Report export
  const [sosEvents, setSosEvents] = useState<SosEvent[]>([]);
  const [seizureLogs, setSeizureLogs] = useState<SeizureLog[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(true);
  const [updatingEventId, setUpdatingEventId] = useState<string | null>(null);

  // First-aid, Manual Log & Push notifications
  const [firstAidOpen, setFirstAidOpen] = useState(false);
  const [manualLogOpen, setManualLogOpen] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);

  const isGuardActive = Boolean(profile?.is_guard_active);
  const effectiveCoords: Coordinates | null =
    myCoords ??
    (profile?.lat != null && profile?.lng != null
      ? { lat: profile.lat, lng: profile.lng }
      : null);

  // Determine target Care Circles (default to all circles when none singled out)
  const targetCircles = useMemo(() => {
    if (circles.length === 0) return [];
    if (selectedCircleIds.length === 0) return circles;
    const validSelected = circles.filter((c) => selectedCircleIds.includes(c.id));
    return validSelected.length > 0 ? validSelected : circles;
  }, [circles, selectedCircleIds]);

  const targetCircleIds = useMemo(() => targetCircles.map((c) => c.id), [targetCircles]);
  const targetCircleNames = useMemo(
    () => targetCircles.map((c) => c.name),
    [targetCircles]
  );

  // Load user's Care Circles and member names
  const loadCirclesAndAlerts = useCallback(async () => {
    if (!user) return;
    setLoadingAlerts(true);

    try {
      const [{ data: circleRows, error: circleErr }, { data: dirRows }] =
        await Promise.all([
          supabase
            .from('care_circles')
            .select('id, name, invite_code, created_by, created_at')
            .order('created_at', { ascending: false }),
          supabase.rpc('get_circle_member_profiles'),
        ]);

      if (!circleErr && circleRows) {
        const nextCircles = circleRows as RawCircleRow[];
        const dirMembers = (dirRows ?? []) as CircleMemberPublicProfile[];
        const namesMap: Record<string, string> = {};

        for (const member of dirMembers) {
          if (member.full_name) {
            namesMap[member.user_id] = member.full_name;
          }
        }

        if (profile?.full_name) {
          namesMap[user.id] = profile.full_name;
        }

        setCircles(nextCircles);
        setCircleMembers(dirMembers);
        setMemberNames(namesMap);
        setSelectedCircleIds((prev) =>
          prev.filter((id) => nextCircles.some((c) => c.id === id))
        );
        setReportCircleId((prev) => {
          if (prev && nextCircles.some((c) => c.id === prev)) return prev;
          if (prev === 'personal' && nextCircles.length === 0) return 'personal';
          return nextCircles[0]?.id ?? 'personal';
        });
      }

      const [{ data: eventRows, error: eventErr }, { data: logRows, error: logErr }] =
        await Promise.all([
          supabase
            .from('sos_events')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(40),
          supabase
            .from('seizure_logs')
            .select('*')
            .order('occurred_at', { ascending: false })
            .limit(50),
        ]);

      if (!eventErr && eventRows) {
        setSosEvents(eventRows as SosEvent[]);
      }
      if (!logErr && logRows) {
        setSeizureLogs(logRows as SeizureLog[]);
      }
    } finally {
      setLoadingAlerts(false);
    }
  }, [user, profile?.full_name]);

  useEffect(() => {
    void loadCirclesAndAlerts();
  }, [loadCirclesAndAlerts]);

  // Subscribe to Realtime updates on sos_events
  const memberNamesRef = useRef(memberNames);
  memberNamesRef.current = memberNames;
  const circlesRef = useRef(circles);
  circlesRef.current = circles;

  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel(`guard-sos-realtime-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sos_events' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const nextEvent = payload.new as SosEvent;
            setSosEvents((prev) => {
              if (prev.some((item) => item.id === nextEvent.id)) return prev;
              return [nextEvent, ...prev];
            });

            if (nextEvent.triggered_by !== user.id && nextEvent.status === 'active') {
              const senderName =
                memberNamesRef.current[nextEvent.triggered_by] ?? 'A Care Circle member';
              const circleName =
                circlesRef.current.find((c) => c.id === nextEvent.circle_id)?.name ??
                'Care Circle';
              const triggerLabel =
                nextEvent.trigger_type === 'manual_sos'
                  ? 'pressed Manual SOS'
                  : nextEvent.trigger_type === 'erratic_touch'
                    ? 'triggered an erratic touch alert'
                    : nextEvent.trigger_type === 'rapid_app_switch'
                      ? 'triggered a rapid app-switch alert'
                      : nextEvent.trigger_type === 'volume_button_mash'
                        ? 'triggered a volume-button alert'
                        : nextEvent.trigger_type === 'power_button_toggle'
                          ? 'triggered a power-button alert'
                          : 'triggered an automatic fall/motion alert';
              void showEmergencyNotification(
                `SeizeGuard SOS • ${circleName}`,
                `${senderName} ${triggerLabel}. Tap to view location and respond.`
              );
            }
          } else if (payload.eventType === 'UPDATE') {
            const updatedEvent = payload.new as SosEvent;
            setSosEvents((prev) =>
              prev.map((item) => (item.id === updatedEvent.id ? updatedEvent : item))
            );
          } else if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as { id?: string }).id;
            if (deletedId) {
              setSosEvents((prev) => prev.filter((item) => item.id !== deletedId));
            }
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user]);

  // Helper to resolve current GPS quickly without blocking emergency dispatch
  const resolveAlertCoordinates = useCallback(async (): Promise<Coordinates | null> => {
    const fallback = effectiveCoords;
    try {
      const fresh = await Promise.race<Coordinates | null>([
        getFreshLocation(),
        new Promise<Coordinates | null>((resolve) =>
          window.setTimeout(() => resolve(fallback), 1200)
        ),
      ]);
      return fresh ?? fallback;
    } catch {
      return fallback;
    }
  }, [effectiveCoords, getFreshLocation]);

  // Dispatch SOS event(s) + seizure_logs entry
  const dispatchEmergencyAlert = useCallback(
    async (triggerType: 'manual_sos' | 'auto_fall', reasonLabel?: string) => {
      if (!user) return;
      setSendingSos(true);
      setDispatchNotice(null);

      try {
        const coordsToUse = await resolveAlertCoordinates();
        const nowIso = new Date().toISOString();
        const circleIdsToNotify = targetCircleIds;

        if (circleIdsToNotify.length > 0) {
          const sosRows = circleIdsToNotify.map((circleId) => ({
            triggered_by: user.id,
            circle_id: circleId,
            lat: coordsToUse?.lat ?? null,
            lng: coordsToUse?.lng ?? null,
            trigger_type: triggerType,
            status: 'active' as const,
          }));

          const { data: insertedSos, error: sosError } = await supabase
            .from('sos_events')
            .insert(sosRows)
            .select('*');

          if (sosError) {
            setDispatchNotice({
              type: 'error',
              text: `Could not broadcast SOS alert: ${sosError.message}`,
            });
            return;
          }

          if (insertedSos) {
            setSosEvents((prev) => {
              const incoming = insertedSos as SosEvent[];
              const existingIds = new Set(prev.map((p) => p.id));
              return [...incoming.filter((i) => !existingIds.has(i.id)), ...prev];
            });
          }
        }

        const logNotes =
          triggerType === 'manual_sos'
            ? `Manual SOS triggered${
                targetCircleNames.length > 0
                  ? ` (notified: ${targetCircleNames.join(', ')})`
                  : ''
              }`
            : `Auto alert (${reasonLabel ?? 'fall/motion'}) uncancelled after ${COUNTDOWN_SECONDS}s countdown${
                targetCircleNames.length > 0
                  ? ` (notified: ${targetCircleNames.join(', ')})`
                  : ''
              }`;

        const { error: logError } = await supabase.from('seizure_logs').insert({
          user_id: user.id,
          circle_id: circleIdsToNotify[0] ?? null,
          occurred_at: nowIso,
          duration_seconds: 0,
          source: triggerType,
          notes: logNotes,
        });

        if (logError) {
          setDispatchNotice({
            type: 'error',
            text: `SOS sent, but seizure log failed: ${logError.message}`,
          });
          return;
        }

        setDispatchNotice({
          type: 'success',
          text:
            circleIdsToNotify.length > 0
              ? `Emergency alert sent to ${targetCircleNames.join(', ')} and logged.`
              : 'Episode logged to your Seizure Tracker. Join a Care Circle to notify caregivers.',
        });
        void loadCirclesAndAlerts();
      } finally {
        setSendingSos(false);
      }
    },
    [user, resolveAlertCoordinates, targetCircleIds, targetCircleNames]
  );

  // Start the 20-second countdown + siren (web browser / erratic touch path)
  const startCountdown = useCallback(
    (reason: CountdownReason, bypassGuardCheck = false) => {
      if (!bypassGuardCheck && !isGuardActive) return;
      if (Date.now() < cooldownUntilRef.current) return;

      setCountdownState((current) => {
        if (current) return current;
        siren.unlock();
        siren.start();
        setIsMuted(false);
        return {
          secondsLeft: COUNTDOWN_SECONDS,
          reason,
          source: 'web',
        };
      });
    },
    [isGuardActive]
  );

  // Build native Foreground Service configuration synced from web state
  const buildNativeConfig = useCallback((): NativeGuardConfig | null => {
    if (!user || !session) return null;
    return {
      sensitivity,
      supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
      supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      accessToken: session.access_token,
      refreshToken: session.refresh_token ?? '',
      userId: user.id,
      circleIds: targetCircleIds,
      lat: effectiveCoords?.lat ?? null,
      lng: effectiveCoords?.lng ?? null,
    };
  }, [user, session, sensitivity, targetCircleIds, effectiveCoords?.lat, effectiveCoords?.lng]);

  // Sync native Android Foreground Service lifecycle and configuration
  useEffect(() => {
    if (!useNativeAndroid || !user) return;
    const cfg = buildNativeConfig();
    if (!cfg) return;

    if (isGuardActive) {
      void SeizeGuardNative.startGuard(cfg).catch(() => undefined);
    } else {
      void SeizeGuardNative.stopGuard().catch(() => undefined);
      setNativeMagnitude(0);
    }
  }, [useNativeAndroid, user, isGuardActive]);

  useEffect(() => {
    if (!useNativeAndroid || !isGuardActive) return;
    const cfg = buildNativeConfig();
    if (!cfg) return;
    void SeizeGuardNative.updateConfig(cfg).catch(() => undefined);
  }, [useNativeAndroid, isGuardActive, buildNativeConfig]);

  // Listen to native Android Foreground Service countdown & accelerometer events
  useEffect(() => {
    if (!useNativeAndroid) return;

    const handles: Array<{ remove: () => Promise<void> }> = [];
    let cancelled = false;

    async function setupListeners() {
      const h1 = await SeizeGuardNative.addListener('countdownStarted', (data) => {
        if (cancelled) return;
        const validReasons: CountdownReason[] = [
          'fall_impact',
          'repeated_shake',
          'erratic_touch',
          'rapid_app_switch',
          'volume_button_mash',
          'power_button_toggle',
          'simulated',
        ];
        const reason: CountdownReason = validReasons.includes(
          data.reason as CountdownReason
        )
          ? (data.reason as CountdownReason)
          : 'fall_impact';
        setIsMuted(false);
        setCountdownState({
          secondsLeft: data.secondsLeft || COUNTDOWN_SECONDS,
          reason,
          source: 'native',
        });
      });

      const h2 = await SeizeGuardNative.addListener('countdownTick', (data) => {
        if (cancelled) return;
        setCountdownState((prev) =>
          prev && prev.source === 'native'
            ? { ...prev, secondsLeft: data.secondsLeft }
            : prev
        );
      });

      const h3 = await SeizeGuardNative.addListener('countdownCancelled', () => {
        if (cancelled) return;
        setIsMuted(false);
        setCountdownState((prev) => (prev?.source === 'native' ? null : prev));
      });

      const h4 = await SeizeGuardNative.addListener('alertDispatched', (data) => {
        if (cancelled) return;
        setIsMuted(false);
        setCountdownState((prev) => (prev?.source === 'native' ? null : prev));
        setDispatchNotice({
          type: data.success ? 'success' : 'error',
          text: data.message,
        });
        void loadCirclesAndAlerts();
      });

      const h5 = await SeizeGuardNative.addListener('magnitudeSample', (data) => {
        if (cancelled) return;
        setNativeMagnitude(Number(data.magnitude.toFixed(1)));
      });

      handles.push(h1, h2, h3, h4, h5);

      // Reconcile native status (countdown + AccessibilityService state)
      const refreshNativeStatus = async () => {
        const status = await SeizeGuardNative.getStatus().catch(() => null);
        if (cancelled || !status) return;
        setAccessibilityEnabled(Boolean(status.isAccessibilityEnabled));
        if (status.isCountdownActive) {
          setIsMuted(status.isMuted);
          setCountdownState({
            secondsLeft: status.secondsLeft || COUNTDOWN_SECONDS,
            reason: 'fall_impact',
            source: 'native',
          });
        }
      };

      await refreshNativeStatus();

      const handleResume = () => {
        if (document.visibilityState === 'visible') {
          void refreshNativeStatus();
        }
      };
      window.addEventListener('focus', handleResume);
      document.addEventListener('visibilitychange', handleResume);

      handles.push({
        remove: async () => {
          window.removeEventListener('focus', handleResume);
          document.removeEventListener('visibilitychange', handleResume);
        },
      });
    }

    void setupListeners();

    return () => {
      cancelled = true;
      for (const h of handles) {
        void h.remove().catch(() => undefined);
      }
    };
  }, [useNativeAndroid, loadCirclesAndAlerts]);

  // Stop siren on unmount
  useEffect(() => {
    return () => {
      siren.stop();
    };
  }, []);

  // Web countdown tick effect (native Android ticks inside SeizeGuardService)
  const countdownActive = Boolean(countdownState);
  const countdownIsNative = countdownState?.source === 'native';
  const countdownReasonRef = useRef<CountdownReason>('simulated');
  if (countdownState) {
    countdownReasonRef.current = countdownState.reason;
  }

  useEffect(() => {
    if (!countdownActive || countdownIsNative) return;

    const timer = window.setInterval(() => {
      setCountdownState((prev) => {
        if (!prev || prev.source === 'native') return prev;
        if (prev.secondsLeft <= 1) {
          window.clearInterval(timer);
          siren.stop();
          cooldownUntilRef.current = Date.now() + 4000;
          void dispatchEmergencyAlert('auto_fall', countdownReasonRef.current);
          return null;
        }
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [countdownActive, countdownIsNative, dispatchEmergencyAlert]);

  const handleCancelCountdown = useCallback(() => {
    if (countdownState?.source === 'native') {
      void SeizeGuardNative.cancelAlert().catch(() => undefined);
    }
    siren.stop();
    setIsMuted(false);
    cooldownUntilRef.current = Date.now() + 3500;
    setCountdownState(null);
  }, [countdownState?.source]);

  const handleToggleMute = useCallback(() => {
    if (countdownState?.source === 'native') {
      void SeizeGuardNative.toggleMute().catch(() => undefined);
      setIsMuted((prev) => !prev);
      return;
    }
    setIsMuted((prev) => {
      const next = !prev;
      siren.setMuted(next);
      return next;
    });
  }, [countdownState?.source]);

  // Motion & Abnormal Touch detectors (DeviceMotionEvent runs as browser fallback when not on native Android)
  const {
    permissionStatus: motionPermission,
    liveMagnitude: webMagnitude,
    lastSpikeAtRef,
    requestMotionPermission,
  } = useMotionDetector({
    enabled: !useNativeAndroid && isGuardActive && !countdownActive,
    sensitivity,
    onDetected: (reason) => startCountdown(reason),
  });

  const liveMagnitude = useNativeAndroid ? nativeMagnitude : webMagnitude;

  const { recentTapCount } = useAbnormalTouchDetector({
    enabled: isGuardActive && touchDetectionEnabled && !countdownActive,
    lastMotionSpikeAtRef: lastSpikeAtRef,
    onDetected: (reason) => startCountdown(reason),
  });

  async function handleToggleGuard() {
    setGuardError(null);
    const nextActive = !isGuardActive;
    setTogglingGuard(true);

    try {
      if (nextActive) {
        siren.unlock();
        if (motionPermission === 'prompt') {
          await requestMotionPermission();
        }
        void getFreshLocation();
      }

      const { error } = await setGuardActive(nextActive);
      if (error) {
        setGuardError(error);
      }
    } finally {
      setTogglingGuard(false);
    }
  }

  function handleToggleCircleSelection(circleId: string) {
    setSelectedCircleIds((prev) => {
      if (prev.includes(circleId)) {
        return prev.filter((id) => id !== circleId);
      }
      const next = [...prev, circleId];
      // If user selected every circle individually, normalize back to [] ("All Circles")
      if (next.length >= circles.length) {
        return [];
      }
      return next;
    });
  }

  async function handleAcknowledgeEvent(eventId: string) {
    if (!user) return;
    setUpdatingEventId(eventId);
    try {
      const { data, error } = await supabase
        .from('sos_events')
        .update({
          status: 'acknowledged',
          acknowledged_by: user.id,
        })
        .eq('id', eventId)
        .select('*')
        .single();

      if (!error && data) {
        const updated = data as SosEvent;
        setSosEvents((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
      }
    } finally {
      setUpdatingEventId(null);
    }
  }

  async function handleResolveEvent(eventId: string) {
    setUpdatingEventId(eventId);
    try {
      const { data, error } = await supabase
        .from('sos_events')
        .update({
          status: 'resolved',
        })
        .eq('id', eventId)
        .select('*')
        .single();

      if (!error && data) {
        const updated = data as SosEvent;
        setSosEvents((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        );
      }
    } finally {
      setUpdatingEventId(null);
    }
  }

  async function handleEnablePush() {
    setEnablingPush(true);
    setPushMessage(null);
    try {
      const result = await enableBrowserPushNotifications();
      setPushMessage(result.message);
      if (result.subscriptionJson) {
        const { error } = await updatePushSubscription(result.subscriptionJson);
        if (error) {
          setPushMessage(`Notifications active locally, but profile sync failed: ${error}`);
        }
      }
    } finally {
      setEnablingPush(false);
    }
  }

  const circleNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of circles) {
      map[c.id] = c.name;
    }
    return map;
  }, [circles]);

  const enrichedEvents: EnrichedSosEvent[] = useMemo(() => {
    return sosEvents.map((ev) => ({
      ...ev,
      triggeredByName: memberNames[ev.triggered_by] ?? 'Care Circle Member',
      acknowledgedByName: ev.acknowledged_by
        ? (memberNames[ev.acknowledged_by] ?? 'Care Circle Member')
        : null,
      circleName: circleNameMap[ev.circle_id] ?? 'Care Circle',
    }));
  }, [sosEvents, circleNameMap, memberNames]);

  const currentUserName =
    profile?.full_name?.trim() ||
    (typeof user?.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : '') ||
    user?.email?.split('@')[0] ||
    'SeizeGuard Member';

  const reportScope = useMemo(
    () =>
      resolveCircleReportScope({
        selectedCircleId: reportCircleId,
        circles,
        circleMembers,
        logs: seizureLogs,
        sosEvents,
        currentUserId: user?.id ?? '',
        currentUserName,
      }),
    [
      reportCircleId,
      circles,
      circleMembers,
      seizureLogs,
      sosEvents,
      user?.id,
      currentUserName,
    ]
  );

  const reportEventCount =
    reportScope.scopedLogs.length > 0
      ? reportScope.scopedLogs.length
      : reportScope.scopedSosEvents.length;
  const hasReportData = reportEventCount > 0;

  const handleDownloadDoctorReport = useCallback(() => {
    if (!hasReportData) return;

    const ok = exportDoctorReportPdf({
      patientName: reportScope.patientName,
      circleName: reportScope.circleName,
      logs: reportScope.scopedLogs,
      sosEvents: reportScope.scopedSosEvents,
      memberNames: reportScope.memberNames,
      circleNames: circleNameMap,
    });
    if (ok) {
      onShowToast?.(`Doctor report PDF downloaded (${reportScope.circleName})`);
    }
  }, [hasReportData, reportScope, circleNameMap, onShowToast]);

  const hasSavedPush = Boolean(profile?.push_subscription);
  const notificationPermission =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported';

  return (
    <div className="space-y-4 text-[#2E211B]">
      {/* 1. Hero Guard Toggle & Manual SOS Card */}
      <section className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center border shrink-0 transition-colors ${
                isGuardActive
                  ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9]'
                  : 'bg-[#EFE6D8] border-[#D6C3AC] text-[#665044]'
              }`}
            >
              {isGuardActive ? (
                <Shield className="w-6 h-6" />
              ) : (
                <ShieldAlert className="w-6 h-6" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-[#2E211B]">
                  {isGuardActive ? 'Guard Active' : 'Guard Standby'}
                </h2>
                {isGuardActive && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#8C583A]/15 text-[#73462C] border border-[#8C583A]/30">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#8C583A] animate-pulse" />
                    Live
                  </span>
                )}
              </div>
              <p className="text-xs text-[#665044] mt-0.5">
                {isGuardActive
                  ? useNativeAndroid
                    ? 'Native Foreground Service active • works in other apps & screen-off'
                    : 'Monitoring motion & touch with 20s safety check'
                  : 'Turn on Guard to monitor falls, shakes & erratic taps'}
              </p>
            </div>
          </div>

          {/* Warm Caramel Toggle Switch */}
          <button
            type="button"
            role="switch"
            aria-checked={isGuardActive}
            aria-label="Toggle SeizeGuard protection"
            disabled={togglingGuard}
            onClick={() => void handleToggleGuard()}
            className={`relative w-16 h-9 rounded-full border transition-colors shrink-0 cursor-pointer flex items-center px-1 ${
              isGuardActive
                ? 'bg-[#8C583A] border-[#73462C]'
                : 'bg-[#EFE6D8] border-[#D6C3AC]'
            }`}
          >
            <span
              className={`w-7 h-7 rounded-full shadow-sm transition-transform flex items-center justify-center ${
                isGuardActive
                  ? 'translate-x-7 bg-[#FFFDF9] text-[#8C583A]'
                  : 'translate-x-0 bg-[#FFFDF9] text-[#665044]'
              }`}
            >
              {togglingGuard && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            </span>
          </button>
        </div>

        {guardError && (
          <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
            {guardError}
          </p>
        )}

        {/* GPS Status Strip */}
        <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Navigation className="w-4 h-4 text-[#8C583A] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#2E211B]">
                {effectiveCoords
                  ? `GPS Ready (${effectiveCoords.lat.toFixed(4)}, ${effectiveCoords.lng.toFixed(4)})`
                  : 'GPS Location Pending'}
              </p>
              <p className="text-[11px] text-[#665044] truncate">
                {effectiveCoords
                  ? geoAccuracy
                    ? `Accuracy ~${Math.round(geoAccuracy)} m • attached to alerts`
                    : 'Coordinates synced to profile for alerts'
                  : geoError ??
                    (geoStatus === 'watching'
                      ? 'Acquiring GPS fix...'
                      : 'Allow GPS so caregivers get a Google Maps link')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshGeo}
            className="px-2.5 py-1.5 rounded-xl bg-[#FFFDF9] hover:bg-[#EFE6D8] border border-[#D6C3AC] text-[11px] font-semibold text-[#2E211B] shrink-0 cursor-pointer"
          >
            Refresh
          </button>
        </div>

        {/* High-Contrast Emergency SOS Button */}
        <button
          type="button"
          data-guard-ignore-touch="true"
          disabled={sendingSos}
          onClick={() => void dispatchEmergencyAlert('manual_sos')}
          className="w-full py-4 px-5 rounded-2xl bg-red-600 hover:bg-red-700 active:scale-[0.99] disabled:opacity-65 text-white shadow-lg shadow-red-600/20 border border-red-700 transition-all flex items-center justify-center gap-3 cursor-pointer"
        >
          {sendingSos ? (
            <>
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-base font-extrabold tracking-wide">
                SENDING EMERGENCY SOS...
              </span>
            </>
          ) : (
            <>
              <AlertOctagon className="w-6 h-6" />
              <div className="text-left">
                <div className="text-base font-extrabold tracking-wide leading-tight">
                  EMERGENCY SOS — SEND NOW
                </div>
                <div className="text-[11px] font-medium text-red-100">
                  Immediate alert with GPS • skips 20s countdown
                </div>
              </div>
            </>
          )}
        </button>

        {dispatchNotice && (
          <div
            role="status"
            className={`rounded-2xl px-3.5 py-2.5 text-xs border flex items-start gap-2 ${
              dispatchNotice.type === 'success'
                ? 'bg-[#EFE6D8] border-[#8C583A]/40 text-[#2E211B]'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {dispatchNotice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#8C583A] shrink-0 mt-0.5" />
            ) : (
              <MapPin className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            )}
            <span>{dispatchNotice.text}</span>
          </div>
        )}
      </section>

      {/* 2. Care Circle Alert Target Selector */}
      <section className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 space-y-3 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#8C583A]" />
            <h2 className="text-sm font-bold text-[#2E211B]">Alert Recipients</h2>
          </div>
          <span className="text-[11px] font-medium text-[#665044]">
            {circles.length === 0
              ? 'No circles yet'
              : selectedCircleIds.length === 0
                ? 'All circles selected'
                : `${targetCircles.length} of ${circles.length} selected`}
          </span>
        </div>

        {circles.length === 0 ? (
          <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3.5 flex items-center justify-between gap-3">
            <p className="text-xs text-[#665044] leading-relaxed">
              Join or create a Care Circle so SOS alerts reach your family or caregivers.
            </p>
            <button
              type="button"
              onClick={onNavigateToCircle}
              className="px-3 py-2 rounded-xl bg-[#8C583A] hover:bg-[#73462C] text-[#FFFDF9] text-xs font-semibold shrink-0 cursor-pointer"
            >
              Open Circle
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedCircleIds([])}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                selectedCircleIds.length === 0
                  ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9]'
                  : 'bg-[#EFE6D8] border-[#D6C3AC] text-[#2E211B] hover:bg-[#E5D7C3]'
              }`}
            >
              All Circles ({circles.length})
            </button>

            {circles.length > 1 &&
              circles.map((circle) => {
                const isSelected = selectedCircleIds.includes(circle.id);
                return (
                  <button
                    key={circle.id}
                    type="button"
                    onClick={() => handleToggleCircleSelection(circle.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9]'
                        : 'bg-[#F5EFE6] border-[#DECBB4] text-[#665044] hover:text-[#2E211B]'
                    }`}
                  >
                    {circle.name}
                  </button>
                );
              })}
          </div>
        )}
      </section>

      {/* 3. Motion & Abnormal Touch Detection Controls */}
      <section className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 space-y-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#8C583A]" />
            <h2 className="text-sm font-bold text-[#2E211B]">
              Fall, Motion &amp; Touch Detection
            </h2>
          </div>
          {isGuardActive && (
            <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-lg bg-[#EFE6D8] text-[#73462C] border border-[#D6C3AC]">
              {liveMagnitude.toFixed(1)} m/s²
            </span>
          )}
        </div>

        {/* Sensitivity Presets */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#665044]">Motion Sensitivity</p>
          <div className="grid grid-cols-3 gap-2">
            {SENSITIVITY_OPTIONS.map((opt) => {
              const active = sensitivity === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setSensitivity(opt.value)}
                  className={`py-2 px-2.5 rounded-2xl border text-center transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9] shadow-sm'
                      : 'bg-[#F5EFE6] border-[#DECBB4] text-[#2E211B] hover:bg-[#EFE6D8]'
                  }`}
                >
                  <div className="text-xs font-bold">{opt.label}</div>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[#665044]">
            {SENSITIVITY_OPTIONS.find((o) => o.value === sensitivity)?.hint}
          </p>
        </div>

        {/* iOS Motion Permission Helper */}
        {motionPermission === 'prompt' && (
          <button
            type="button"
            onClick={() => void requestMotionPermission()}
            className="w-full py-2.5 px-3.5 rounded-2xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-xs font-bold text-[#73462C] flex items-center justify-center gap-2 cursor-pointer"
          >
            <Radio className="w-4 h-4" />
            Enable Device Motion Sensor Access
          </button>
        )}

        {motionPermission === 'denied' && (
          <p className="text-xs text-[#73462C] bg-[#EFE6D8] border border-[#D6C3AC] rounded-xl px-3 py-2">
            Motion sensor access was denied. You can still use SOS, erratic touch detection,
            or the simulation test below.
          </p>
        )}

        {/* Erratic Touch / Tap Toggle */}
        <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] px-3.5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Hand className="w-4 h-4 text-[#8C583A] shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#2E211B]">
                Erratic Touch &amp; Key Press Detection
              </p>
              <p className="text-[11px] text-[#665044]">
                Starts 20s countdown on rapid scattered taps or frantic key presses
                {isGuardActive && touchDetectionEnabled && recentTapCount > 0
                  ? ` (${recentTapCount} taps in window)`
                  : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={touchDetectionEnabled}
            aria-label="Toggle erratic touch detection"
            onClick={() => setTouchDetectionEnabled((prev) => !prev)}
            className={`relative w-12 h-7 rounded-full border transition-colors shrink-0 cursor-pointer flex items-center px-0.5 ${
              touchDetectionEnabled
                ? 'bg-[#8C583A] border-[#73462C]'
                : 'bg-[#FFFDF9] border-[#D6C3AC]'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full bg-[#FFFDF9] shadow-sm transition-transform ${
                touchDetectionEnabled ? 'translate-x-5' : 'translate-x-0 bg-[#D6C3AC]'
              }`}
            />
          </button>
        </div>

        {/* Android Hardware Button & Erratic Touch / App-Switch Guard Banner */}
        {useNativeAndroid && (
          <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <Smartphone className="w-4 h-4 text-[#8C583A] shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-[#2E211B]">
                    Hardware Button &amp; Multi-App Touch Protection
                  </p>
                  <p className="text-[11px] text-[#665044] leading-relaxed mt-0.5">
                    Volume button mashing (5+ presses/3s) and power screen toggling (4+
                    toggles/4s) are active automatically with Guard. Enable the optional
                    Accessibility Guard to also detect 12+ erratic taps (2.5s) or 5+ rapid
                    app switches (4s) across any app.
                  </p>
                </div>
              </div>
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 border ${
                  accessibilityEnabled
                    ? 'bg-[#8C583A] text-[#FFFDF9] border-[#73462C]'
                    : 'bg-[#FFFDF9] text-[#665044] border-[#D6C3AC]'
                }`}
              >
                {accessibilityEnabled ? 'Enabled' : 'Optional'}
              </span>
            </div>

            <button
              type="button"
              onClick={() =>
                void SeizeGuardNative.openAccessibilitySettings().catch(() => undefined)
              }
              className={`w-full py-2.5 px-3.5 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer border ${
                accessibilityEnabled
                  ? 'bg-[#FFFDF9] hover:bg-[#EFE6D8] border-[#D6C3AC] text-[#2E211B]'
                  : 'bg-[#8C583A] hover:bg-[#73462C] border-[#73462C] text-[#FFFDF9]'
              }`}
            >
              <Hand className="w-3.5 h-3.5" />
              {accessibilityEnabled
                ? 'Manage Erratic Touch & App-Switch Guard'
                : 'Enable Erratic Touch & App-Switch Guard'}
            </button>
          </div>
        )}

        {/* Manual Simulate Fall / Shake Button */}
        <button
          type="button"
          data-guard-ignore-touch="true"
          onClick={() => {
            if (useNativeAndroid) {
              const cfg = buildNativeConfig();
              if (cfg) {
                void SeizeGuardNative.simulateAlert(cfg).catch(() => {
                  siren.unlock();
                  startCountdown('simulated', true);
                });
                return;
              }
            }
            siren.unlock();
            startCountdown('simulated', true);
          }}
          className="w-full py-3 px-4 rounded-2xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-[#2E211B] text-xs font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-[#8C583A]" />
          Simulate Fall / Shake (Test 20s Countdown &amp; Siren)
        </button>
      </section>

      {/* 4. Caregiver Live Alerts Panel */}
      {user && (
        <CaregiverAlertsPanel
          events={enrichedEvents}
          loading={loadingAlerts}
          currentUserId={user.id}
          updatingId={updatingEventId}
          onAcknowledge={(id) => void handleAcknowledgeEvent(id)}
          onResolve={(id) => void handleResolveEvent(id)}
        />
      )}

      {/* 5. Quick Manual Seizure Log, First-Aid Guide & Push Notifications */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setManualLogOpen(true)}
          className="sm:col-span-2 rounded-3xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] p-4 text-left transition-colors shadow-sm flex items-center justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#8C583A] text-[#FFFDF9] flex items-center justify-center shrink-0">
              <ClipboardPlus className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#2E211B]">+ Log Seizure Manually</h3>
              <p className="text-xs text-[#665044]">
                Record an observed episode quietly without triggering SOS or emails
              </p>
            </div>
          </div>
          <span className="px-3 py-1.5 rounded-xl bg-[#FFFDF9] border border-[#D6C3AC] text-xs font-bold text-[#73462C] shrink-0">
            Log
          </span>
        </button>

        {/* Download Doctor Report (PDF) Card */}
        <div className="sm:col-span-2 rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center shrink-0">
                <FileDown className="w-5 h-5 text-[#8C583A]" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#2E211B]">
                  Doctor Summary Report (PDF)
                </h3>
                <p className="text-xs text-[#665044]">
                  {hasReportData
                    ? `${reportEventCount} ${reportEventCount === 1 ? 'event' : 'events'} in ${reportScope.circleName} • Patient: ${reportScope.patientName}`
                    : `No seizure logs in ${reportScope.circleName} yet`}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={loadingAlerts || !hasReportData}
              onClick={handleDownloadDoctorReport}
              className="py-2.5 px-4 rounded-xl bg-[#8C583A] hover:bg-[#73462C] disabled:opacity-50 disabled:cursor-not-allowed text-[#FFFDF9] text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              Download Doctor Report (PDF)
            </button>
          </div>

          {circles.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#EFE6D8]">
              <span className="text-[11px] font-semibold text-[#665044] mr-1">
                Circle:
              </span>
              {circles.map((circle) => {
                const active = reportCircleId === circle.id;
                return (
                  <button
                    key={circle.id}
                    type="button"
                    onClick={() => setReportCircleId(circle.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#8C583A] border-[#73462C] text-[#FFFDF9]'
                        : 'bg-[#F5EFE6] border-[#DECBB4] text-[#665044] hover:text-[#2E211B]'
                    }`}
                  >
                    {circle.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFirstAidOpen(true)}
          className="rounded-3xl bg-[#FFFDF9] hover:bg-[#EFE6D8] border border-[#DECBB4] p-4 text-left transition-colors shadow-sm space-y-1.5 cursor-pointer"
        >
          <div className="w-9 h-9 rounded-xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center">
            <HeartHandshake className="w-4 h-4 text-[#8C583A]" />
          </div>
          <h3 className="text-sm font-bold text-[#2E211B]">Seizure First-Aid Guide</h3>
          <p className="text-xs text-[#665044]">
            Calm step-by-step care &amp; when to call emergency services
          </p>
        </button>

        <div className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 shadow-sm flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="w-9 h-9 rounded-xl bg-[#EFE6D8] border border-[#DECBB4] flex items-center justify-center">
                {notificationPermission === 'denied' ? (
                  <BellOff className="w-4 h-4 text-[#73462C]" />
                ) : (
                  <Bell className="w-4 h-4 text-[#8C583A]" />
                )}
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#EFE6D8] text-[#73462C] border border-[#D6C3AC]">
                {hasSavedPush && notificationPermission === 'granted'
                  ? 'Enabled'
                  : notificationPermission === 'denied'
                    ? 'Blocked'
                    : 'Setup'}
              </span>
            </div>
            <h3 className="text-sm font-bold text-[#2E211B]">Push Alert Notifications</h3>
            <p className="text-xs text-[#665044]">
              {pushMessage ??
                (hasSavedPush && notificationPermission === 'granted'
                  ? 'Synced to your profile for caregiver SOS alerts.'
                  : 'Enable browser alerts when someone in your circle triggers SOS.')}
            </p>
          </div>

          <button
            type="button"
            disabled={enablingPush}
            onClick={() => void handleEnablePush()}
            className="w-full py-2.5 px-3 rounded-xl bg-[#8C583A] hover:bg-[#73462C] disabled:opacity-60 text-[#FFFDF9] text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {enablingPush ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Bell className="w-3.5 h-3.5" />
            )}
            {hasSavedPush && notificationPermission === 'granted'
              ? 'Re-sync Notifications'
              : 'Enable Notifications'}
          </button>
        </div>
      </div>

      {/* 20-Second Safety Countdown Modal */}
      {countdownState && (
        <GuardCountdownModal
          secondsLeft={countdownState.secondsLeft}
          totalSeconds={COUNTDOWN_SECONDS}
          reason={countdownState.reason}
          isMuted={isMuted}
          targetCircleNames={targetCircleNames}
          onToggleMute={handleToggleMute}
          onCancel={handleCancelCountdown}
        />
      )}

      {/* Seizure First-Aid Guide Drawer / Modal */}
      <FirstAidModal open={firstAidOpen} onClose={() => setFirstAidOpen(false)} />

      {/* Manual Seizure Log Modal */}
      <ManualSeizureLogModal
        open={manualLogOpen}
        circles={circles}
        onClose={() => setManualLogOpen(false)}
        onSaved={() => {
          void loadCirclesAndAlerts();
          onShowToast?.('Seizure logged to history');
        }}
      />
    </div>
  );
}

