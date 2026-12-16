# Jibrish

Minimal black-and-white sales-call tracker: a week of meetings, a **Clients** view, and a fast shorthand notepad that opens as a centred popup from the meeting (instant expand, `- ` bullets, Tab indent, Ctrl+B/I/U).

AI in the notepad (Claude Haiku 5.5, through the server function below):
1. **Paste cleanup.** Pasted text expands shorthand instantly in the browser. Then the AI rewrites it into full sentences, and a box animates over the text being replaced.
2. **Orange underlines.** A few seconds after you stop typing, vague or missing details get underlined in orange. Hovering one also tints the whole sentence it belongs to. They stream in one at a time as the model writes them. Hover (or tap) a highlight to pick a suggested answer, type your own, or mark it "Not needed". The text is rewritten in place with the same box animation.
3. **Follow-up** drafts the email (copy it, or open it in your mail app) and an agenda for the next meeting with the same people, which you can add to that meeting's notes in one click.
4. **Action items, per client.** When you close a meeting's notes, the AI pulls out the to-dos and adds them to that client's running list, which carries across every call with them. Items that need an answer from someone else (e.g. "compliance has to review, but he didn't say who") are underlined in orange and get a **Draft ✉** button. It writes a short message to the right person, which you can edit, copy, open in your mail app or mark as sent. You can also add, tick off or delete items by hand.

**Clients view** (toggle next to the logo): one card per client with the next booked meeting, the last one, and the open action items.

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

In the [Anthropic Console](https://platform.claude.com), give the demo its own workspace and key, and set a monthly spend limit on that workspace. Each highlight check, cleanup or draft costs well under $0.001 on Haiku 5.5. Highlights run automatically while you type, so the server allows 240 calls per hour per visitor.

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
