# The Homestead

A household's morning at a glance: what the kids should wear for the weather, today's to-dos, the grocery list and quick notes, shared live with everyone in the household.

- **App:** React + Vite, installable web app (works offline, add to home screen).
- **Accounts:** Netlify Identity (`@netlify/identity`).
- **Household sync:** Netlify Function `netlify/functions/api.mts` storing one JSON document per household in Netlify Blobs, merged per item so edits from two phones both survive.
- **End-to-end encryption:** households are locked on the phone before anything is sent. The server stores sealed items it can't read (see `src/shared/envelope.ts`, `src/lib/crypto.ts`, `src/lib/keys.ts`). Each person has a recovery code; household keys are sealed to each member's account key.
- **Previews never touch live data:** functions use the `homestead` Blobs store only on production, and `homestead-preview` everywhere else (`netlify/lib/db.ts`).
- **Weather:** Open-Meteo (free for non-commercial use; needs a paid plan once the app earns money).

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
