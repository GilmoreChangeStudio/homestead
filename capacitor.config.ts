import type { CapacitorConfig } from '@capacitor/cli'

// The iPhone and Android apps. Their screens are this same web app, bundled
// inside the download (not loaded from the website), talking to the same
// Netlify server as myhomestead.netlify.app.
const config: CapacitorConfig = {
  appId: 'com.gilmorechangestudio.homestead',
  appName: 'Homestead',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
  },
  plugins: {
    // Server calls go through the phone's own networking rather than the web
    // view's, so the app's different address never trips browser cross-site
    // rules (Netlify Identity doesn't answer those). Same requests, same server.
    CapacitorHttp: { enabled: true },
    // Show a household notification as a banner even while the app is open
    // (iPhone hides them by default when the app is in front).
    PushNotifications: { presentationOptions: ['alert', 'sound'] },
  },
  android: {
    // Keeps the web view's origin https://localhost, which the server allows.
    allowMixedContent: false,
  },
}

export default config
