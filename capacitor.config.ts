import type { CapacitorConfig } from '@capacitor/cli';

// PROTOTYPE: iOS shell for testing Spotify App Remote. Not part of the web release.
const config: CapacitorConfig = {
  appId: 'net.musicnerd.mntv.prototype',
  appName: 'MNTV',
  webDir: 'dist',
  backgroundColor: '#000000',
  // Isolate the Stories review from the full app’s stored accounts and preferences.
  ...(process.env.MNTV_STORIES_REVIEW === '1' ? { server: { hostname: '127.0.0.1' } } : {}),
  ios: {
    // Keep the web view out from under the status bar and home indicator
    // without changing the web app's viewport for browsers.
    contentInset: 'never',
    backgroundColor: '#000000',
  },
};

export default config;
