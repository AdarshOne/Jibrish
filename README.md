# Jibrish

Minimal black-and-white sales-call tracker: a week of meetings, the details for each one, and a fast shorthand notepad (instant expand, `- ` bullets, Tab indent, Ctrl+B/I/U).

**Wrap up** turns rough notes into:
1. a 2–3 line summary, plus up to 3 questions about anything missing (tap a suggested answer or skip),
2. a follow-up email (copy it, or open it in your mail app),
3. an agenda for the next meeting with the same people, saved into that meeting's notes in one click.

The calendar is **demo data** (fictional companies, placed around today). Notes are saved in your browser's localStorage.

## How the API key stays private

```
browser ──POST /api/wrapup (notes only)──▶ Vercel function ──(key from env)──▶ Claude Haiku 5.5
```

- The key lives only in the host's environment variables (`ANTHROPIC_API_KEY`). It is never in this repo, the page or the browser.
- The prompts are fixed on the server. Visitors can send meeting notes and nothing else, so the endpoint can't be used as a free general-purpose Claude proxy.
- Input size is capped, each instance allows at most 30 requests per IP per hour, and `DEMO_PASSCODE` can gate the endpoint.

## Deploy (free, about 5 minutes)

1. Go to https://vercel.com and sign in with GitHub. Choose **Add New → Project** and import `AdarshOne/Jibrish`.
2. Set **Framework Preset** to **Other**. Leave the build settings empty.
3. Under **Environment Variables**, add:
   - `ANTHROPIC_API_KEY` set to your key. Paste it only here.
   - `DEMO_PASSCODE` set to any word. This is optional but recommended: visitors are asked for it once.
4. Click **Deploy**. Your demo will be at `https://<project>.vercel.app`.

In the [Anthropic Console](https://platform.claude.com), give the demo its own workspace and key, and set a monthly spend limit on that workspace. Each Wrap up costs roughly $0.001 on Haiku 5.5.

To change the key later, open Vercel → Project → Settings → Environment Variables, then redeploy.

## Files

- `index.html` contains the whole app, with no build step.
- `api/wrapup.js` is the serverless function and the only code that uses the key.

## Run locally

```bash
npm install
npx vercel dev
```

`vercel dev` reads the key from `.env.local`, which is git-ignored. Never commit it.
