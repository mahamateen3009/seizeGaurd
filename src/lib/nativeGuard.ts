import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { MotionSensitivity } from '../hooks/useMotionDetector';

export interface NativeGuardConfig {
  sensitivity: MotionSensitivity;
  supabaseUrl: string;
  supabaseAnonKey: string;
  accessToken: string;
  refreshToken: string;
  userId: string;
  circleIds: string[];
  lat?: number | null;
  lng?: number | null;
}

export interface NativeGuardStatus {
  isRunning: boolean;
  isCountdownActive: boolean;
  secondsLeft: number;
  isMuted: boolean;
  isAccessibilityEnabled?: boolean;
}

export interface SeizeGuardNativePlugin {
  startGuard(options: NativeGuardConfig): Promise<NativeGuardStatus>;
  stopGuard(): Promise<NativeGuardStatus>;
  updateConfig(options: Partial<NativeGuardConfig>): Promise<NativeGuardStatus>;
  cancelAlert(): Promise<NativeGuardStatus>;
  toggleMute(): Promise<NativeGuardStatus>;
  simulateAlert(options: NativeGuardConfig): Promise<NativeGuardStatus>;
  getStatus(): Promise<NativeGuardStatus>;
  openAccessibilitySettings(): Promise<void>;
  addListener(
    eventName: 'countdownStarted',
    listenerFunc: (data: { secondsLeft: number; reason: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'countdownTick',
    listenerFunc: (data: { secondsLeft: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'countdownCancelled',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'alertDispatched',
    listenerFunc: (data: { success: boolean; message: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'magnitudeSample',
    listenerFunc: (data: { magnitude: number }) => void
  ): Promise<PluginListenerHandle>;
}

export const SeizeGuardNative =
  registerPlugin<SeizeGuardNativePlugin>('SeizeGuardNative');

export function isNativeAndroidGuardSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}
