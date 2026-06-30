// agent.js
// The LLM does four narrow jobs. Everything comparative is deterministic.
//
//   parseChangeList(): client's raw request -> array of checkable assertions.
//   buildPrompt():      assertions -> one combined Lovable/Replit prompt.
//   reconcile():        assertions + deterministic domDelta -> per-assertion verdict
//                       (applied / missing / uncertain). Judged against the CLIENT'S
//                       request, never against the prompt the agent wrote.
//   buildCorrective():  the still-missing assertions -> a new, tighter prompt that
//                       targets only what did not land.
//
// Why verification is judged against assertions and not the generated prompt:
// the agent writes the prompt, so if it judged success by its own prompt an
// incomplete prompt would be checked against itself and wrongly pass. The client's
// parsed request is the only honest definition of done. The DOM delta is ground truth
// for what actually changed; the LLM only maps deltas onto assertions.

import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = "claude-sonnet-4-6";

function stripFences(s) {
  return s.replace(/```json/gi, "").replace(/```/g, "").trim();
}
async function ask(system, userContent, maxTokens) {
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: userContent }],
  });
  return res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

// 1. Raw client request -> checkable assertions.
export async function parseChangeList(rawText) {
  const sys = `You convert a client's website change request into a flat list of checkable assertions.
Return ONLY valid JSON, no prose, no markdown fences.
Schema: { "assertions": [ { "id": string, "page_hint": string, "target": string, "expected": string } ] }
Rules:
- One assertion per discrete change. Split compound requests.
- "id" is a short stable slug, e.g. "about-heading", "footer-phone".
- "page_hint" is the page the change applies to, in the client's words.
- "target" is the element in the client's words ("About page heading", "team photo").
- "expected" is the observable end-state that proves the change was applied.
- Do not invent changes the client did not ask for.`;
  return JSON.parse(stripFences(await ask(sys, rawText, 1500)));
}

// 2. Assertions + baseline page context -> one combined Lovable/Replit prompt.
export async function buildPrompt({ assertions, pageContext }) {
  const sys = `You write a single combined prompt for an AI website editor (Lovable / Replit).
The prompt instructs the editor to apply a set of client-requested changes to an existing site.
Return ONLY valid JSON, no prose, no markdown fences.
Schema: { "prompt": string }
Rules:
- The "prompt" is plain text the user will paste directly into Lovable/Replit.
- Cover every assertion. Group instructions by page for clarity.
- Reference existing content from the provided page context so the editor targets the right elements.
- Be explicit and unambiguous: name the page, the element, the exact new value.
- Instruct the editor to change ONLY the listed items and leave all other content untouched.
- Do not invent changes beyond the assertions.`;
  const payload = JSON.stringify({ assertions, pageContext });
  return JSON.parse(stripFences(await ask(sys, payload, 2500))).prompt;
}

// 3. Assertions + deterministic delta -> per-assertion completeness verdict.
//    Breakage is reported as a secondary flag, not the headline.
export async function reconcile({ assertions, domDelta, pixelDiff }) {
  const sys = `You are a verification agent checking whether client-requested website changes were applied.
You are given: (1) the assertions of what the client requested, (2) a deterministic DOM delta listing every element that actually changed between the before-state and the current live preview, (3) a full-page pixel diff summary.
Return ONLY valid JSON, no prose, no markdown fences.
Schema:
{
  "applied": [ { "id": string, "target": string, "evidence_path": string } ],
  "missing": [ { "id": string, "target": string, "expected": string, "note": string } ],
  "uncertain": [ { "id": string, "target": string, "note": string } ],
  "unrequested_changes": [ { "path": string, "what_changed": string } ],
  "summary": string
}
Rules:
- An assertion is "applied" only if a DOM delta entry plausibly corresponds to it. Cite evidence_path.
- "missing" = no DOM delta entry corresponds. The change did not land. Carry the assertion id and expected end-state so a corrective prompt can target it.
- "uncertain" = ambiguous; a human must look.
- "unrequested_changes" = changed/removed elements matching no assertion. Secondary safety flag only.
- Never claim a change happened unless it appears in the DOM delta. The delta is ground truth.`;
  const payload = JSON.stringify({
    assertions,
    domDelta,
    pixelDiff: { diffPercent: pixelDiff.diffPercent, heightChangedPx: pixelDiff.heightChangedPx },
  });
  return JSON.parse(stripFences(await ask(sys, payload, 3000)));
}

// 4. Still-missing assertions -> a tighter corrective prompt targeting only the misses.
export async function buildCorrective({ missing, uncertain, pageContext }) {
  const sys = `You write a corrective prompt for an AI website editor (Lovable / Replit).
A previous prompt was applied but some client-requested changes did not land. Write a new prompt that targets ONLY the unfinished items.
Return ONLY valid JSON, no prose, no markdown fences.
Schema: { "prompt": string }
Rules:
- Address every item in "missing", and any "uncertain" items, explicitly.
- Be more specific than a general instruction would be: state the page, the exact element, and the exact required end-state, since the prior attempt failed on these.
- Instruct the editor to leave everything already-correct untouched.
- Do not reintroduce items that already succeeded.`;
  const payload = JSON.stringify({ missing, uncertain, pageContext });
  return JSON.parse(stripFences(await ask(sys, payload, 2000))).prompt;
}
