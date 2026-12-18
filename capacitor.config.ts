import type { CapacitorConfig } from '@capacitor/cli';

// Home, both music services and Stories share this iOS app identity.
const config: CapacitorConfig = {
  appId: 'net.musicnerd.mntv.prototype',
  appName: 'MNTV',
  webDir: 'dist',
  backgroundColor: '#000000',
  // Keep capacitor://localhost for the Music Nerd iOS login on every build.
  ios: {
    // Keep the web view out from under the status bar and home indicator
    // without changing the web app's viewport for browsers.
    contentInset: 'never',
    backgroundColor: '#000000',
  },
};

export default config;
