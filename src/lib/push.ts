export interface PushEnableResult {
  status: 'subscribed' | 'fallback' | 'denied' | 'unsupported';
  subscriptionJson: Record<string, unknown> | null;
  message: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function getReadyServiceWorker(
  timeoutMs = 2000
): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

export async function enableBrowserPushNotifications(): Promise<PushEnableResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      status: 'unsupported',
      subscriptionJson: null,
      message:
        'Browser notifications are not supported on this device. In-app live alerts remain active.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }

  if (permission === 'denied') {
    return {
      status: 'denied',
      subscriptionJson: null,
      message:
        'Notification permission is blocked in browser settings. In-app live alerts remain active.',
    };
  }

  const registration = await getReadyServiceWorker();
  const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim();

  if (registration && 'pushManager' in registration) {
    try {
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription && vapidPublicKey) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      if (subscription) {
        return {
          status: 'subscribed',
          subscriptionJson: subscription.toJSON() as Record<string, unknown>,
          message: 'Push notifications enabled and synced to your profile.',
        };
      }
    } catch {
      // Fall back to browser-level notification capability record
    }
  }

  return {
    status: 'fallback',
    subscriptionJson: {
      mode: 'browser_notification_fallback',
      permission: 'granted',
      push_manager_available: 'PushManager' in window,
      updated_at: new Date().toISOString(),
    },
    message: vapidPublicKey
      ? 'Browser notifications enabled (Web Push subscription unavailable in this browser; using realtime fallback).'
      : 'Browser notifications enabled using realtime alert fallback (no VAPID key configured).',
  };
}

export async function showEmergencyNotification(
  title: string,
  body: string
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const registration = await getReadyServiceWorker(1000);
  if (registration) {
    try {
      await registration.showNotification(title, {
        body,
        icon: '/icon.svg',
        badge: '/icon.svg',
        tag: 'seizeguard-sos-alert',
        requireInteraction: true,
      });
      return;
    } catch {
      // Fallback to direct Notification constructor
    }
  }

  try {
    new Notification(title, {
      body,
      icon: '/icon.svg',
      tag: 'seizeguard-sos-alert',
    });
  } catch {
    // Ignore if browser restricts direct Notification outside SW
  }
}

