import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.seizeguard.app',
  appName: 'SeizeGuard',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
};

export default config;
