// api/baseline.js
// POST { url } OR { pages: [...] }
// Step 1 of the workflow. You send the website URL BEFORE applying any edits.
// The agent opens it, captures DOM + screenshot for each page, and returns a
// baseline payload. This is the before-state. Breakage and completeness are both
// measured against it, so it MUST be captured before the Lovable/Replit prompt is applied.
//
// Accepts a single url (the agent will only baseline that one page) or an explicit
// pages array. For multi-page sites pass the list of page URLs you want covered.

import { capturePage } from "../lib/capture.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });

  const body = req.body || {};
  let pages = Array.isArray(body.pages) ? body.pages : [];
  if (!pages.length && typeof body.url === "string") pages = [body.url];

  pages = pages.map((s) => String(s).trim()).filter(Boolean);
  if (!pages.length) {
    return res.status(400).json({ error: "Provide url, or pages: an array of page URLs to baseline." });
  }
  if (pages.length > 12) {
    return res.status(400).json({ error: "Baseline up to 12 pages per request. Split larger sites." });
  }

  try {
    const captured = [];
    for (const url of pages) {
      const { dom, screenshot } = await capturePage(url);
      captured.push({ url, dom, screenshotBase64: screenshot.toString("base64") });
    }
    return res.status(200).json({
      baselineId: `bl_${Date.now()}`,
      capturedAt: new Date().toISOString(),
      pages: captured,
    });
  } catch (err) {
    return res.status(500).json({ error: `Baseline capture failed: ${err.message}` });
  }
}
