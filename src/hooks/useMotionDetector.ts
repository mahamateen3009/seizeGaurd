import { useCallback, useEffect, useRef, useState } from 'react';

export type MotionSensitivity = 'gentle' | 'balanced' | 'standard';
export type MotionPermissionStatus =
  | 'unknown'
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'unsupported';

interface SensitivityConfig {
  harshThreshold: number;
  moderateThreshold: number;
  minPeaks: number;
  windowMs: number;
}

const SENSITIVITY_CONFIG: Record<MotionSensitivity, SensitivityConfig> = {
  gentle: {
    harshThreshold: 18.0,
    moderateThreshold: 6.5,
    minPeaks: 4,
    windowMs: 2200,
  },
  balanced: {
    harshThreshold: 23.0,
    moderateThreshold: 9.5,
    minPeaks: 5,
    windowMs: 2400,
  },
  standard: {
    harshThreshold: 29.0,
    moderateThreshold: 13.5,
    minPeaks: 6,
    windowMs: 2500,
  },
};

interface DeviceMotionEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface UseMotionDetectorOptions {
  enabled: boolean;
  sensitivity: MotionSensitivity;
  onDetected: (reason: 'fall_impact' | 'repeated_shake') => void;
}

export function useMotionDetector({
  enabled,
  sensitivity,
  onDetected,
}: UseMotionDetectorOptions) {
  const [permissionStatus, setPermissionStatus] =
    useState<MotionPermissionStatus>('unknown');
  const [liveMagnitude, setLiveMagnitude] = useState(0);
  const [lastMotionEventAt, setLastMotionEventAt] = useState<number>(0);

  const gravityRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const peaksRef = useRef<number[]>([]);
  const lastPeakAtRef = useRef<number>(0);
  const lastUiUpdateRef = useRef<number>(0);
  const lastSpikeAtRef = useRef<number>(0);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      setPermissionStatus('unsupported');
      return;
    }

    const dm = window.DeviceMotionEvent as unknown as DeviceMotionEventWithPermission;
    if (typeof dm.requestPermission === 'function') {
      setPermissionStatus((prev) => (prev === 'unknown' ? 'prompt' : prev));
    } else {
      setPermissionStatus('granted');
    }
  }, []);

  const requestMotionPermission = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      setPermissionStatus('unsupported');
      return false;
    }

    const dm = window.DeviceMotionEvent as unknown as DeviceMotionEventWithPermission;
    if (typeof dm.requestPermission !== 'function') {
      setPermissionStatus('granted');
      return true;
    }

    try {
      const result = await dm.requestPermission();
      if (result === 'granted') {
        setPermissionStatus('granted');
        return true;
      }
      setPermissionStatus('denied');
      return false;
    } catch {
      setPermissionStatus('denied');
      return false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || permissionStatus === 'denied' || permissionStatus === 'unsupported') {
      setLiveMagnitude(0);
      peaksRef.current = [];
      return;
    }

    const config = SENSITIVITY_CONFIG[sensitivity];

    const handleMotion = (event: DeviceMotionEvent) => {
      let magnitude = 0;

      if (
        event.acceleration &&
        event.acceleration.x !== null &&
        event.acceleration.y !== null &&
        event.acceleration.z !== null
      ) {
        magnitude = Math.hypot(
          event.acceleration.x,
          event.acceleration.y,
          event.acceleration.z
        );
      } else if (
        event.accelerationIncludingGravity &&
        event.accelerationIncludingGravity.x !== null &&
        event.accelerationIncludingGravity.y !== null &&
        event.accelerationIncludingGravity.z !== null
      ) {
        const ax = event.accelerationIncludingGravity.x;
        const ay = event.accelerationIncludingGravity.y;
        const az = event.accelerationIncludingGravity.z;

        if (!gravityRef.current) {
          gravityRef.current = { x: ax, y: ay, z: az };
        } else {
          const alpha = 0.8;
          gravityRef.current = {
            x: alpha * gravityRef.current.x + (1 - alpha) * ax,
            y: alpha * gravityRef.current.y + (1 - alpha) * ay,
            z: alpha * gravityRef.current.z + (1 - alpha) * az,
          };
        }

        magnitude = Math.hypot(
          ax - gravityRef.current.x,
          ay - gravityRef.current.y,
          az - gravityRef.current.z
        );
      } else {
        return;
      }

      const now = Date.now();
      if (magnitude >= 4.5) {
        lastSpikeAtRef.current = now;
      }

      if (now - lastUiUpdateRef.current >= 140) {
        lastUiUpdateRef.current = now;
        setLiveMagnitude(Number(magnitude.toFixed(1)));
        setLastMotionEventAt(now);
      }

      // 1. Harsh drop / impact detection
      if (magnitude >= config.harshThreshold) {
        peaksRef.current = [];
        onDetectedRef.current('fall_impact');
        return;
      }

      // 2. Repeated moderate shaking over a short window
      if (magnitude >= config.moderateThreshold && now - lastPeakAtRef.current >= 140) {
        lastPeakAtRef.current = now;
        const cutoff = now - config.windowMs;
        const recentPeaks = peaksRef.current.filter((t) => t >= cutoff);
        recentPeaks.push(now);
        peaksRef.current = recentPeaks;

        if (recentPeaks.length >= config.minPeaks) {
          peaksRef.current = [];
          onDetectedRef.current('repeated_shake');
        }
      }
    };

    window.addEventListener('devicemotion', handleMotion);
    return () => {
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, [enabled, sensitivity, permissionStatus]);

  return {
    permissionStatus,
    liveMagnitude,
    lastMotionEventAt,
    lastSpikeAtRef,
    requestMotionPermission,
  };
}

