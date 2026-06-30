// diff.js
// Two deterministic comparisons between a baseline capture and an after capture.
// Neither uses an LLM. They are mechanical, free, and reproducible.
//
//   missedAndAppliedChanges(): does the after-state differ from baseline in the
//   places the client asked about? Answers "did requested changes land".
//
//   detectBreakage(): did anything change on the page that nobody requested?
//   Answers "did we break something that was fine". This is the half of the
//   bottleneck that text-only checking cannot catch.

import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

// Build a lookup of baseline elements by structural path.
function indexByPath(dom) {
  const map = new Map();
  for (const el of dom.elements) map.set(el.path, el);
  return map;
}

// A change is "material" if text, image src, link target, or geometry moved
// beyond a small tolerance. Tiny sub-pixel shifts are ignored to avoid noise.
function elementChanged(before, after) {
  if (!before || !after) return true;
  const reasons = [];
  if (before.text !== after.text) reasons.push("text");
  if (before.src !== after.src) reasons.push("image");
  if (before.href !== after.href) reasons.push("link");
  const moved =
    Math.abs(before.box.x - after.box.x) > 8 ||
    Math.abs(before.box.y - after.box.y) > 8 ||
    Math.abs(before.box.w - after.box.w) > 8 ||
    Math.abs(before.box.h - after.box.h) > 8;
  if (moved) reasons.push("layout");
  return reasons.length ? reasons : false;
}

// Compares before/after DOM. Returns every element that changed, with what changed.
// The assertion-matching step (did THIS change correspond to a requested change)
// happens in the LLM layer, which has the change list. Here we just surface facts.
export function domDelta(baselineDom, afterDom) {
  const beforeIdx = indexByPath(baselineDom);
  const afterIdx = indexByPath(afterDom);
  const changed = [];
  const removed = [];
  const added = [];

  for (const [path, before] of beforeIdx) {
    const after = afterIdx.get(path);
    if (!after) {
      removed.push({ path, tag: before.tag, text: before.text, src: before.src });
      continue;
    }
    const reasons = elementChanged(before, after);
    if (reasons) {
      changed.push({
        path,
        tag: after.tag,
        reasons,
        before: { text: before.text, src: before.src, href: before.href, box: before.box },
        after: { text: after.text, src: after.src, href: after.href, box: after.box },
      });
    }
  }
  for (const [path, after] of afterIdx) {
    if (!beforeIdx.has(path)) {
      added.push({ path, tag: after.tag, text: after.text, src: after.src });
    }
  }
  return { changed, removed, added };
}

// Pixel-level full-page comparison. Returns the percentage of pixels that differ
// and a diff image buffer (red overlay on changed regions). A human looks at the
// diff image for anything the DOM delta did not explain.
export function pixelDiff(baselinePng, afterPng) {
  const a = PNG.sync.read(baselinePng);
  const b = PNG.sync.read(afterPng);

  // Pages can differ in height after edits. Compare on the shared canvas size
  // and report the height delta separately rather than crashing.
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const diff = new PNG({ width, height });

  const crop = (src) => {
    if (src.width === width && src.height === height) return src.data;
    const out = new PNG({ width, height });
    PNG.bitblt(src, out, 0, 0, width, height, 0, 0);
    return out.data;
  };

  const mismatched = pixelmatch(crop(a), crop(b), diff.data, width, height, {
    threshold: 0.1,
  });
  const totalPixels = width * height;

  return {
    diffPercent: +((mismatched / totalPixels) * 100).toFixed(3),
    heightChangedPx: b.height - a.height,
    diffImageBase64: PNG.sync.write(diff).toString("base64"),
  };
}
