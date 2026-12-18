import { useEffect, useRef, useState, type MutableRefObject } from 'react';

interface TapSample {
  t: number;
  x: number;
  y: number;
}

interface UseAbnormalTouchDetectorOptions {
  enabled: boolean;
  lastMotionSpikeAtRef?: MutableRefObject<number>;
  onDetected: (reason: 'erratic_touch' | 'abnormal_keypress') => void;
}

const WINDOW_MS = 2600;

function shouldIgnoreTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-guard-ignore-touch="true"]')) return true;
  const tagName = target.tagName.toLowerCase();
  return tagName === 'input' || tagName === 'textarea' || tagName === 'select';
}

export function useAbnormalTouchDetector({
  enabled,
  lastMotionSpikeAtRef,
  onDetected,
}: UseAbnormalTouchDetectorOptions) {
  const [recentTapCount, setRecentTapCount] = useState(0);
  const tapsRef = useRef<TapSample[]>([]);
  const keysRef = useRef<number[]>([]);
  const lastPointerAtRef = useRef<number>(0);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  useEffect(() => {
    if (!enabled) {
      tapsRef.current = [];
      keysRef.current = [];
      setRecentTapCount(0);
      return;
    }

    const recordTap = (x: number, y: number, target: EventTarget | null) => {
      if (shouldIgnoreTarget(target)) return;
      const now = Date.now();
      // Prevent double-counting touchstart + pointerdown on the same tap
      if (now - lastPointerAtRef.current < 45) return;
      lastPointerAtRef.current = now;

      const cutoff = now - WINDOW_MS;
      const recent = tapsRef.current.filter((item) => item.t >= cutoff);
      recent.push({ t: now, x, y });
      tapsRef.current = recent;
      setRecentTapCount(recent.length);

      let totalSpread = 0;
      for (let i = 1; i < recent.length; i += 1) {
        totalSpread += Math.hypot(recent[i].x - recent[i - 1].x, recent[i].y - recent[i - 1].y);
      }

      const hasRecentMotion =
        lastMotionSpikeAtRef && now - lastMotionSpikeAtRef.current <= 3000;

      const scatteredBurst = recent.length >= 7 && totalSpread >= 80;
      const motionPairedBurst = Boolean(hasRecentMotion && recent.length >= 5 && totalSpread >= 50);

      if (scatteredBurst || motionPairedBurst) {
        tapsRef.current = [];
        setRecentTapCount(0);
        onDetectedRef.current('erratic_touch');
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      recordTap(event.clientX, event.clientY, event.target);
    };

    const handleTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) return;
      recordTap(touch.clientX, touch.clientY, event.target);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldIgnoreTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const now = Date.now();
      const cutoff = now - WINDOW_MS;
      const recent = keysRef.current.filter((t) => t >= cutoff);
      recent.push(now);
      keysRef.current = recent;

      if (recent.length >= 8) {
        keysRef.current = [];
        onDetectedRef.current('abnormal_keypress');
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled, lastMotionSpikeAtRef]);

  return {
    recentTapCount,
  };
}

