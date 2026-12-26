import type { CapacitorConfig } from '@capacitor/cli';

// Phase 1 APK: remote shell. All Omni API/auth calls are same-origin relative
// (`/api/v2/...`), so the native shell loads the production origin instead of
// a bundled `dist/` — the relative calls keep working unchanged.
const config: CapacitorConfig = {
  appId: 'online.sparkafrika.omni',
  appName: 'Omni',
  webDir: 'dist',
  server: {
    url: 'https://omni.sparkafrika.online',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
