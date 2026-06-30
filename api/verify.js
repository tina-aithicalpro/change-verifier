// api/verify.js
// Step 3+4 of the workflow. After you apply the prompt and publish, you send the
// preview URL. The agent re-loads each baselined page, runs the deterministic
// DOM delta + pixel diff against the before-state, and reconciles against the
// CLIENT'S original assertions (not the generated prompt).
//
// If anything is still missing, the agent generates a corrective prompt targeting
// only the unfinished items. You reapply and verify again. The loop continues until
// nothing is missing, capped by a round counter the frontend tracks.
//
// POST {
//   assertions: [...],                                  // from /api/generate-prompt
//   baseline:   { pages: [ { url, dom, screenshotBase64 } ] },
//   previewPages: [ "https://preview-url/", ... ]       // optional; defaults to baseline urls
// }

import { capturePage } from "../lib/capture.js";
import { domDelta, pixelDiff } from "../lib/diff.js";
import { reconcile, buildCorrective } from "../lib/agent.js";

export const config = { maxDuration: 120 };

function lightContext(baseline) {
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

  const { assertions, baseline, previewPages } = req.body || {};
  if (!Array.isArray(assertions) || !assertions.length) {
    return res.status(400).json({ error: "Provide assertions from /api/generate-prompt." });
  }
  if (!baseline || !Array.isArray(baseline.pages) || !baseline.pages.length) {
    return res.status(400).json({ error: "Provide baseline from /api/baseline. No baseline means no comparison." });
  }

  // Map baseline url -> preview url if the preview is on a different host.
  const previewList = Array.isArray(previewPages) ? previewPages.map((s) => String(s).trim()).filter(Boolean) : [];
  const previewFor = (i, baseUrl) => previewList[i] || baseUrl;

  try {
    const pageReports = [];
    const allMissing = [];
    const allUncertain = [];

    for (let i = 0; i < baseline.pages.length; i++) {
      const bp = baseline.pages[i];
      const after = await capturePage(previewFor(i, bp.url));
      const baselinePng = Buffer.from(bp.screenshotBase64, "base64");

      const delta = domDelta(bp.dom, after.dom);
      const pixels = pixelDiff(baselinePng, after.screenshot);
      const verdict = await reconcile({ assertions, domDelta: delta, pixelDiff: pixels });

      (verdict.missing || []).forEach((m) => allMissing.push(m));
      (verdict.uncertain || []).forEach((u) => allUncertain.push(u));

      pageReports.push({
        url: bp.url,
        previewUrl: previewFor(i, bp.url),
        verdict,
        pixelDiff: {
          diffPercent: pixels.diffPercent,
          heightChangedPx: pixels.heightChangedPx,
          diffImageBase64: pixels.diffImageBase64,
        },
      });
    }

    const complete = allMissing.length === 0 && allUncertain.length === 0;
    let correctivePrompt = null;
    if (!complete) {
      correctivePrompt = await buildCorrective({
        missing: allMissing,
        uncertain: allUncertain,
        pageContext: lightContext(baseline),
      });
    }

    return res.status(200).json({
      verifiedAt: new Date().toISOString(),
      complete,
      missingCount: allMissing.length,
      uncertainCount: allUncertain.length,
      correctivePrompt,
      pages: pageReports,
    });
  } catch (err) {
    return res.status(500).json({ error: `Verification failed: ${err.message}` });
  }
}
