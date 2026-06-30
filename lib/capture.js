// capture.js
// Loads a live URL in a headless browser and returns two things:
//   1. A DOM snapshot: visible text + structural fingerprint, used for deterministic change checks.
//   2. A full-page PNG screenshot buffer, used for pixel-level breakage detection.
//
// Why a real browser and not fetch(): client sites are rendered by Lovable/Replit,
// often client-side. fetch() returns an empty shell. We need the rendered DOM.

import chromium from "@sparticuz/chromium";
import { chromium as playwright } from "playwright-core";

const VIEWPORT = { width: 1440, height: 900 };

async function launch() {
  // On Vercel serverless we use the bundled chromium binary.
  // Locally, playwright-core finds the system install via executablePath fallback.
  const executablePath = await chromium.executablePath();
  return playwright.launch({
    args: chromium.args,
    executablePath: executablePath || undefined,
    headless: true,
  });
}

// Extracts a stable, comparable representation of the page.
// We capture per-element text keyed by a structural path so we can later ask
// "did the element the client referenced actually change" and
// "did an element nobody mentioned change anyway".
const EXTRACT_DOM = () => {
  const out = [];
  const walk = (node, path) => {
    if (node.nodeType !== 1) return; // element nodes only
    const el = node;
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "noscript") return;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return;

    // Direct text content of this element (not descendants), trimmed.
    let ownText = "";
    for (const child of el.childNodes) {
      if (child.nodeType === 3) ownText += child.textContent;
    }
    ownText = ownText.replace(/\s+/g, " ").trim();

    const rect = el.getBoundingClientRect();
    out.push({
      path,
      tag,
      id: el.id || null,
      classes: el.className && typeof el.className === "string" ? el.className : "",
      text: ownText,
      // Geometry lets us detect layout breakage (element moved/resized/overlaps)
      // even when text is unchanged.
      box: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.width),
        h: Math.round(rect.height),
      },
      // For images, the src is the thing that changes on a "replace photo" request.
      src: tag === "img" ? el.getAttribute("src") : null,
      href: tag === "a" ? el.getAttribute("href") : null,
    });

    let i = 0;
    for (const child of el.children) {
      walk(child, `${path}/${child.tagName.toLowerCase()}[${i}]`);
      i++;
    }
  };
  walk(document.body, "body");
  return {
    url: location.href,
    title: document.title,
    elements: out,
  };
};

export async function capturePage(url) {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
    // Let late animations/lazy images settle.
    await page.waitForTimeout(1500);

    const dom = await page.evaluate(EXTRACT_DOM);
    const screenshot = await page.screenshot({ fullPage: true, type: "png" });

    return { dom, screenshot };
  } finally {
    await browser.close();
  }
}
