// api/generate-prompt.js
// Step 2 of the workflow. After the baseline exists, you paste the client's raw
// change request. The agent parses it into checkable assertions and writes ONE
// combined Lovable/Replit prompt covering all changes.
//
// The assertions are returned alongside the prompt because the verify step needs
// them: verification judges the live site against the client's ORIGINAL request
// (the assertions), never against the prompt the agent generated.
//
// POST {
//   changeList: "raw client text",
//   baseline:   { pages: [ { url, dom, ... } ] }   // from /api/baseline, for page context
// }

import { parseChangeList, buildPrompt } from "../lib/agent.js";

export const config = { maxDuration: 60 };

// Trim the baseline DOM down to lightweight per-page context for prompt grounding.
// We pass element text/tags so the editor prompt can reference real existing content,
// but we drop screenshots and geometry the prompt writer does not need.
function toPageContext(baseline) {
  return (baseline.pages || []).map((p) => ({
    url: p.url,
    title: p.dom?.title || "",
    elements: (p.dom?.elements || [])
      .filter((e) => e.text || e.src)
      .slice(0, 120)
      .map((e) => ({ tag: e.tag, text: e.text, src: e.src, href: e.href })),
  }));
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });

  const { changeList, baseline } = req.body || {};
  if (!changeList || typeof changeList !== "string") {
    return res.status(400).json({ error: "Provide changeList: the client's requested changes as text." });
  }
  if (!baseline || !Array.isArray(baseline.pages) || !baseline.pages.length) {
    return res.status(400).json({ error: "Provide baseline from /api/baseline first." });
  }

  try {
    const assertions = (await parseChangeList(changeList)).assertions || [];
    const pageContext = toPageContext(baseline);
    const prompt = await buildPrompt({ assertions, pageContext });
    return res.status(200).json({ assertions, prompt });
  } catch (err) {
    return res.status(500).json({ error: `Prompt generation failed: ${err.message}` });
  }
}
