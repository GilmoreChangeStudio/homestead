# The Homestead

A household's morning at a glance: what the kids should wear for the weather, today's to-dos, the grocery list and quick notes, shared live with everyone in the household.

- **App:** React + Vite, installable web app (works offline, add to home screen).
- **Accounts:** Netlify Identity (`@netlify/identity`).
- **Household sync:** Netlify Function `netlify/functions/api.mts` storing one JSON document per household in Netlify Blobs, merged per item so edits from two phones both survive.
- **Weather:** Open-Meteo (free for non-commercial use; needs a paid plan once the app earns money).

## Develop

```
npm install
npm run dev        # app only (accounts and sync need a Netlify deploy)
npx vitest run     # outfit, grocery-aisle and merge logic tests
npm run build
```

## Deploy (one-time setup)

1. Connect this repo to a Netlify project (build command and publish dir come from `netlify.toml`).
2. In the Netlify project, open **Identity** and click **Enable Identity**. Leave registration **Open**. Email confirmation is on by default, which is recommended.
3. Push to `main` to deploy.
