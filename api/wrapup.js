// POST /api/wrapup — the only place the Anthropic API key is used.
// The key lives in the host's environment (ANTHROPIC_API_KEY); the browser never sees it.
// The browser can only send meeting data: the prompts are fixed here, so the
// endpoint can't be used as a general-purpose Claude proxy.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

const MODEL = "claude-haiku-5-5";
const MAX_NOTES = 8000, MAX_FIELD = 4000, MAX_ANSWERS = 3000;
const PER_IP_PER_HOUR = 30;

const client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment

const Gaps = z.object({
  summary: z.string().describe("2-3 plain sentences: what happened on the call"),
  facts: z.object({
    contact: z.string().nullable(),
    company: z.string().nullable(),
    pains: z.array(z.string()),
    budget: z.string().nullable(),
    decision_maker: z.string().nullable(),
    timeline: z.string().nullable(),
    objections: z.array(z.string()),
    next_step: z.string().nullable(),
  }),
  questions: z.array(z.object({
    question: z.string(),
    why: z.string().describe("one short clause: what this unblocks"),
    suggestions: z.array(z.string()).describe("2-3 likely short answers"),
  })),
});

const Draft = z.object({
  email: z.object({ subject: z.string(), body: z.string() }),
  agenda: z.object({
    title: z.string(),
    items: z.array(z.object({ topic: z.string(), minutes: z.number(), goal: z.string() })),
  }),
});

const SYSTEM = `You are Jibrish, a sales-call assistant for solo founders and small teams.
Notes are rough shorthand typed during a call. Never invent facts that are not in the notes, the meeting details or the user's answers; leave a fact null when it is unknown.
Write like a sharp, friendly founder: plain words, short sentences, no hype, no filler.`;

const GAPS_TASK = `Read the call notes. Extract the facts, then list what is missing or unclear that would block a good follow-up email or next-meeting agenda.
Ask at most 3 questions, most important first, and only ones that truly block the follow-up (for example: agreed next step or date, who decides, budget, a vague commitment). Do not ask anything the notes or meeting details already answer. If nothing blocks, return no questions.`;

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

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: "Server is missing ANTHROPIC_API_KEY." });

  const code = process.env.DEMO_PASSCODE;
  if (code && req.headers["x-demo-code"] !== code) return res.status(401).json({ error: "passcode" });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "anon";
  if (limited(ip)) return res.status(429).json({ error: "Demo limit reached. Try again in an hour." });

  const b = req.body && typeof req.body === "object" ? req.body : {};
  const notes = clip(b.notes, MAX_NOTES).trim();
  if (!notes) return res.status(400).json({ error: "Write some notes first." });

  const base = `<meeting>\n${meetingText(b.event)}\n</meeting>\n\n<notes>\n${notes}\n</notes>`;

  try {
    if (b.step === "questions") {
      const out = await ask(Gaps, GAPS_TASK, base, 3000);
      out.questions = out.questions.slice(0, 3).map((q) => ({ ...q, suggestions: q.suggestions.slice(0, 3) }));
      return res.status(200).json(out);
    }
    if (b.step === "draft") {
      const answers = Array.isArray(b.answers)
        ? b.answers.slice(0, 3).map((a) => `Q: ${clip(a.q, 300)}\nA: ${clip(a.a, 600) || "(skipped)"}`).join("\n\n")
        : "";
      const facts = b.facts ? clip(JSON.stringify(b.facts), MAX_FIELD) : "";
      const content = [base, facts && `<facts>\n${facts}\n</facts>`, answers && `<answers>\n${clip(answers, MAX_ANSWERS)}\n</answers>`]
        .filter(Boolean).join("\n\n");
      return res.status(200).json(await ask(Draft, DRAFT_TASK, content, 5000));
    }
    return res.status(400).json({ error: "Unknown step." });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return res.status(500).json({ error: "The server's API key was rejected." });
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "Busy right now. Try again in a minute." });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: `Claude API error ${e.status ?? ""}`.trim() });
    return res.status(e.status || 500).json({ error: e.message || "Something went wrong." });
  }
}
