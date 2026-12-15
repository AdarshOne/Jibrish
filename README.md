# Jibrish

Minimal black-and-white sales-meeting tracker: your Google Calendar week, event details, and a fast shorthand notepad per meeting (instant expand, `- ` bullets, Tab indent, Ctrl+B/I/U).

Live: https://adarshone.github.io/Jibrish/

## Connect Google Calendar (one-time, ~5 min, free)

1. Go to https://console.cloud.google.com/ and create a project (e.g. "Jibrish").
2. **APIs & Services → Library** → enable **Google Calendar API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform) → External → fill app name + your email → add yourself under **Test users**.
4. **Credentials → Create credentials → OAuth client ID** → type **Web application** →
   **Authorized JavaScript origins**: `https://adarshone.github.io` (add `http://localhost:8000` for local testing).
5. Copy the client ID into `config.js` → `googleClientId`, commit, push. Pages redeploys in ~1 min.

Read-only access (`calendar.readonly`). The token lives in the browser tab only; nothing goes to a server.

## Where things live

- `index.html` – the whole app (no build step).
- `config.js` – public config (Google OAuth client ID only).
- Notes are stored in your browser's localStorage on this host. Inside Claude (as an artifact) they sync via Claude's storage instead.

## Never commit secrets

API keys (e.g. Anthropic) must never go in this repo — anyone can read a public site's code. AI features will go through a small serverless function that holds the key as an environment variable.

## Run locally

```bash
python3 -m http.server 8000
```
