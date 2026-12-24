# The Homestead

A household's morning at a glance: what the kids should wear for the weather, today's to-dos, the grocery list and quick notes, shared live with everyone in the household.

- **App:** React + Vite, installable web app (works offline, add to home screen).
- **Accounts:** Netlify Identity (`@netlify/identity`).
- **Household sync:** Netlify Function `netlify/functions/api.mts` storing one JSON document per household in Netlify Blobs, merged per item so edits from two phones both survive.
- **End-to-end encryption:** households are locked on the phone before anything is sent. The server stores sealed items it can't read (see `src/shared/envelope.ts`, `src/lib/crypto.ts`, `src/lib/keys.ts`). Each person opens their account key with a passkey (Face ID and similar, `src/lib/passkey.ts`), a recovery code or both; household keys are sealed to each member's account key.
- **Previews never touch live data:** functions use the `homestead` Blobs store only on production, and `homestead-preview` everywhere else (`netlify/lib/db.ts`).
- **Weather:** Apple Weather (WeatherKit, 500,000 calls a month with the Apple Developer membership). The iPhone app asks Apple itself (`ios/App/App/HomesteadWeatherPlugin.swift`); the website asks through `netlify/functions/weather.mts`, which needs `WEATHERKIT_KEY_ID` and `WEATHERKIT_KEY` in Netlify and must never store or log a place. Apple's mark and source link must stay wherever its data shows (`src/components/WeatherCredit.tsx`). Town search is still Open-Meteo (free for non-commercial use only).

## Develop

```
npm install
npm run dev        # app only (accounts and sync need a Netlify deploy)
npx vitest run     # logic tests, plus end-to-end encryption tests across simulated phones
npm run build
```

## Deploy (one-time setup)

1. Connect this repo to a Netlify project (build command and publish dir come from `netlify.toml`).
2. In the Netlify project, open **Identity** and click **Enable Identity**. Leave registration **Open**. Email confirmation is on by default, which is recommended.
3. Push to `main` to deploy.

## iPhone and Android apps (Capacitor)

The store apps are this same web app bundled inside a native shell (`ios/`, `android/`, `capacitor.config.ts`). They talk to the live server, https://gethomestead.app, so they use your real household (set `VITE_SERVER_ORIGIN` at build time to point a build somewhere else).

What's different inside the app (`src/lib/native.ts`):

- Server calls name the server in full and send the login as `Authorization: Bearer`; they go through the phone's own networking (`CapacitorHttp`). The API also allows the app addresses `capacitor://localhost` and `https://localhost` (CORS) as a fallback.
- `@netlify/identity` is pointed at the server by a small build step in `vite.config.ts` (the build fails if a library update moves the line it changes).
- **Logging in with Face ID** (`netlify/lib/face-login.ts`, `loginWithPasskey` in `src/lib/keys.ts`): Netlify Identity only takes a password, so these logins are ours, sent as `x-homestead-login`. The passkey opens the account secret, and opening a number the server sealed to the account's public key proves who it is. `netlify/functions/face-login.mts` takes those two calls, limited per address. A new password ends other devices' logins and pauses new ones until a device with that password opens the account key. A login also ends after 90 days unused, on sign out, or when its passkey or account key is replaced elsewhere.
- Identity's login cookies are kept in the app's local storage, since the app's own address has no cookies.
- Invite links use the site's address. The first address, https://myhomestead.netlify.app, must keep answering without a redirect: app builds from before the move call it, and signed-in browsers there approve the new address (`src/lib/address.ts`). On iPhone, invite / password-reset / confirm-email links open the app (Universal Links: `ios/App/App/App.entitlements` + `public/.well-known/apple-app-site-association`, Team ID QZX28QUNP9) and load inside it (`appUrlOpen`). Android App Links wait for the Play signing key.
- No service worker; notifications in the app come in the next step.

Requires Node 24+, Xcode 27+ (Capacitor 9), Android Studio 2026.1+.

```
npm install
npm run app:ios       # builds, copies into ios/, opens Xcode. Pick your iPhone, press Run.
npm run app:android   # same for Android Studio
```

Icons and launch screens come from `assets/` (`npx @capacitor/assets generate`, then put back `public/icon.svg` and `public/manifest.webmanifest`, which that tool rewrites). GitHub Actions (`.github/workflows/native-build.yml`) compiles both apps on every pull request.
