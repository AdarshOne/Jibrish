// POST /api/wrapup — the only place the Anthropic API key is used.
// The key lives in the host's environment (ANTHROPIC_API_KEY); the browser never sees it.
// The browser can only send meeting data: the prompts are fixed here, so the
// endpoint can't be used as a general-purpose Claude proxy.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

const MODEL = "claude-haiku-5-5";
const MAX_NOTES = 8000, MAX_PASTE = 4000;
const PER_IP_PER_HOUR = 240; // highlights run automatically while typing

const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment

const Draft = z.object({
  email: z.object({ subject: z.string(), body: z.string() }),
  agenda: z.object({
    title: z.string(),
    items: z.array(z.object({ topic: z.string(), minutes: z.number(), goal: z.string() })),
  }),
});

const Actions = z.object({
  items: z.array(z.object({
    text: z.string().describe("imperative, max 14 words"),
    contact: z.string().nullable().describe("the other person who must be contacted or asked, by name or role; null if it's solo work"),
    ask: z.boolean().describe("true if it needs a message or clarification from another person"),
  })),
});

const Nudge = z.object({ to: z.string(), subject: z.string(), body: z.string() });

const SYSTEM = `You are Jibrish, a sales-call assistant for solo founders and small teams.
Notes are rough shorthand typed during a call. Never invent facts that are not in the notes, the meeting details or the user's answers.
Write like a sharp, friendly founder: plain words, short sentences, no hype, no filler.`;

const GAPS_TASK = `Find spots in the notes where something is missing, vague or ambiguous, and a quick answer would make the follow-up email or next agenda better (for example: "budget tbd", "call nxt wk" with no day, "he" when it's unclear who, "maybe a pilot", a next step with no date or owner).
Output one JSON object per line and nothing else: no prose, no code fences. Most important first, at most 5 lines:
{"quote":"<copied character-for-character from the notes, 2-60 chars, the shortest span the question is about>","q":"<short question>","options":[{"a":"<likely answer, max 6 words>","fill":"<the quote rewritten to include this answer, same style and voice as the notes>"}]}
Give 2-3 options per line. Never ask what the notes or meeting details already answer, and skip anything listed in <skip>. If nothing is unclear, output nothing.`;

const CLEAN_TASK = `Rewrite the pasted text into full, clear words and sentences: expand shorthand, abbreviations, slang and typos (w/ -> with, nxt wk -> next week, f/u -> follow up). Keep the meaning, the order, line breaks, "- " bullets, indentation and **bold**/*italic*/++underline++ markers. Do not add facts or commentary. Output only the rewritten text.`;

const FILL_TASK = `The user answered a question about part of their notes. Rewrite only the quoted part so it includes the answer, in the same style and voice as the notes. Keep it about as short as the original plus the answer. Output only the rewritten text, no quotes.`;

const ACTIONS_TASK = `List the open action items from these call notes: things someone must do, send or find out after the call. Include anything that needs clarification from another person, for example "compliance needs to review before anything touches real member data, but he didn't say who" -> "Find out who in compliance must review before real member data is used", contact: the client contact who can answer, ask: true.
At most 6 items, most important first. Skip anything already done, and anything already covered in <existing>. Never invent facts.`;

const NUDGE_TASK = `Write a short message to resolve the action item in <item>. Send it to the person in <contact> (or, if that is empty, the main client contact). Reference the call in a few words, ask the one specific question or confirm the one thing needed, and make it answerable in one line. Under 80 words, plain and friendly. Sign off as "[Your name]". "to" is the recipient's name.`;

const DRAFT_TASK = `Write (1) a follow-up email to the main external attendee and (2) an agenda for the next meeting.
Email: under 150 words; thank them briefly, recap what you heard in their terms, confirm the next step and date, one clear ask. Sign off with the sender's first name if known, otherwise "[Your name]". Use [brackets] for anything still unknown.
Agenda: 3-6 items with minutes that fit a 30-minute call, each with a concrete goal that moves the deal forward, built on open questions and objections.`;

const hits = new Map(); // best-effort per-instance rate limit
function limited(ip) {
  const now = Date.now(), h = (hits.get(ip) || []).filter((t) => now - t < 3600e3);
  h.push(now); hits.set(ip, h);
  return h.length > PER_IP_PER_HOUR;
}

const clip = (v, n) => String(v ?? "").slice(0, n);

function meetingText(ev = {}) {
  const people = Array.isArray(ev.attendees)
    ? ev.attendees.slice(0, 20).map((a) => clip(a.name || a.email, 120)).join(", ")
    : "";
  return [
    `Title: ${clip(ev.title, 200)}`,
    `When: ${clip(ev.when, 120)}`,
    people && `Attendees: ${people}`,
    ev.description && `Calendar description: ${clip(ev.description, 1500)}`,
  ].filter(Boolean).join("\n");
}

async function ask(schema, task, content, maxTokens) {
  const r = await client.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    output_config: { effort: "low", format: zodOutputFormat(schema) },
    system: SYSTEM,
    messages: [{ role: "user", content: `${task}\n\n${content}` }],
  });
  if (r.stop_reason === "refusal") throw Object.assign(new Error("The model declined this request."), { status: 422 });
  if (r.stop_reason === "max_tokens" || !r.parsed_output) throw Object.assign(new Error("The answer was cut off. Try shorter notes."), { status: 502 });
  return r.parsed_output;
}

// Short plain-text rewrite; thinking off for speed.
async function quick(task, content, maxTokens) {
  const r = await client.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    thinking: { type: "disabled" },
    system: SYSTEM,
    messages: [{ role: "user", content: `${task}\n\n${content}` }],
  });
  if (r.stop_reason === "refusal") throw Object.assign(new Error("The model declined this request."), { status: 422 });
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("").trim();
  if (!text) throw Object.assign(new Error("Empty answer."), { status: 502 });
  return text;
}

function gapLine(line, notes) {
  const s = line.trim();
  if (!s.startsWith("{")) return null;
  let o; try { o = JSON.parse(s); } catch { return null; }
  if (!o || typeof o.quote !== "string" || typeof o.q !== "string" || !Array.isArray(o.options)) return null;
  const quote = o.quote.slice(0, 120);
  if (quote.length < 2 || !notes.toLowerCase().includes(quote.toLowerCase())) return null;
  const options = o.options
    .filter((x) => x && typeof x.a === "string" && typeof x.fill === "string" && x.fill.trim())
    .slice(0, 3)
    .map((x) => ({ a: x.a.slice(0, 80), fill: x.fill.slice(0, quote.length + 240) }));
  return { quote, q: o.q.slice(0, 200), options };
}

// Streams one gap per line (NDJSON) as soon as the model finishes writing it.
async function streamGaps(res, notes, content) {
  res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
  let buf = "", sent = 0;
  const flush = (line) => {
    const g = sent < 5 && gapLine(line, notes);
    if (g) { sent++; res.write(JSON.stringify(g) + "\n"); }
  };
  try {
    const stream = client.messages.stream({
      model: MODEL,
      max_tokens: 1500,
      thinking: { type: "disabled" },
      system: SYSTEM,
      messages: [{ role: "user", content: `${GAPS_TASK}\n\n${content}` }],
    });
    stream.on("text", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { flush(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    await stream.finalMessage();
    flush(buf);
  } catch (e) {
    res.write(JSON.stringify({ error: errMsg(e).error }) + "\n");
  }
  res.end();
}

function errMsg(e) {
  if (e instanceof Anthropic.AuthenticationError) return { status: 500, error: "The server's API key was rejected." };
  if (e instanceof Anthropic.RateLimitError) return { status: 429, error: "Busy right now. Try again in a minute." };
  if (e instanceof Anthropic.APIError) return { status: 502, error: `Claude API error ${e.status ?? ""}`.trim() };
  return { status: e.status || 500, error: e.message || "Something went wrong." };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: "Server is missing ANTHROPIC_API_KEY." });

  const code = process.env.DEMO_PASSCODE;
  if (code && req.headers["x-demo-code"] !== code) return res.status(401).json({ error: "passcode" });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "anon";
  if (limited(ip)) return res.status(429).json({ error: "Demo limit reached. Try again in an hour." });

  const b = req.body && typeof req.body === "object" ? req.body : {};

  try {
    if (b.step === "clean") {
      const text = clip(b.text, MAX_PASTE).trim();
      if (!text) return res.status(400).json({ error: "Nothing to clean." });
      return res.status(200).json({ text: await quick(CLEAN_TASK, `<pasted>\n${text}\n</pasted>`, 2500) });
    }

    const notes = clip(b.notes, MAX_NOTES).trim();
    if (!notes) return res.status(400).json({ error: "Write some notes first." });
    const base = `<meeting>\n${meetingText(b.event)}\n</meeting>\n\n<notes>\n${notes}\n</notes>`;

    if (b.step === "gaps") {
      const skip = Array.isArray(b.skip) ? b.skip.slice(0, 30).map((x) => "- " + clip(x, 200)).join("\n") : "";
      return await streamGaps(res, notes, skip ? `${base}\n\n<skip>\n${skip}\n</skip>` : base);
    }
    if (b.step === "fill") {
      const quote = clip(b.quote, 120), answer = clip(b.answer, 300).trim();
      if (!quote || !answer) return res.status(400).json({ error: "Missing answer." });
      const content = `${base}\n\n<quote>${quote}</quote>\n<question>${clip(b.q, 200)}</question>\n<answer>${answer}</answer>`;
      return res.status(200).json({ text: (await quick(FILL_TASK, content, 300)).slice(0, quote.length + 400) });
    }
    if (b.step === "actions") {
      const existing = Array.isArray(b.existing) ? b.existing.slice(0, 30).map((x) => "- " + clip(x, 200)).join("\n") : "";
      const out = await ask(Actions, ACTIONS_TASK, existing ? `${base}\n\n<existing>\n${existing}\n</existing>` : base, 2000);
      out.items = out.items.slice(0, 6).map((i) => ({ text: clip(i.text, 200), contact: i.contact ? clip(i.contact, 80) : null, ask: !!i.ask }));
      return res.status(200).json(out);
    }
    if (b.step === "nudge") {
      const content = `${base}\n\n<item>${clip(b.item, 300)}</item>\n<contact>${clip(b.contact, 120)}</contact>\n<client>${clip(b.client, 120)}</client>`;
      return res.status(200).json(await ask(Nudge, NUDGE_TASK, content, 1500));
    }
    if (b.step === "draft") return res.status(200).json(await ask(Draft, DRAFT_TASK, base, 5000));
    return res.status(400).json({ error: "Unknown step." });
  } catch (e) {
    const m = errMsg(e);
    return res.status(m.status).json({ error: m.error });
  }
}
