# Website Change Verifier

An AI agent for the client website-change loop. It does not edit the site. It records a before-state, turns the client's request into a Lovable/Replit prompt, and after you apply it checks the preview against what the client actually asked for, generating a corrective prompt for anything that did not land.

## The workflow

1. **Before-state** (`/api/baseline`) — you send the live site URLs *before any edits*. The agent opens every page and records DOM + screenshot. This is the reference for all later comparison.
2. **Build prompt** (`/api/generate-prompt`) — you paste the client's raw change request. The agent parses it into checkable assertions and writes **one combined Lovable/Replit prompt** covering all changes. You copy it.
3. You apply the prompt in Lovable/Replit and publish a preview. (Human step. The agent never edits.)
4. **Verify** (`/api/verify`) — you send the preview URL. The agent re-loads each page, compares to the before-state, and checks every change against the client's original request. If anything is missing it writes a **corrective prompt** targeting only the unfinished items. Reapply, verify again. Loops until complete, capped at 5 rounds.

## Why it is built this way

The edit tool (Lovable/Replit) is non-deterministic, so its own report of what it did cannot be trusted. Verification must be an independent observer of the rendered page. The agent loads the live URL in a real headless browser and compares actual output against the before-state.

**Verification judges against the client's request, never against the generated prompt.** The agent writes the prompt, so if it judged success by its own prompt, an incomplete prompt would pass against itself. The client's request, parsed into assertions, is the only honest definition of done. The corrective prompt is built from *which assertions are still unmet*, not from re-reading the prior prompt.

The LLM (Claude) does four narrow jobs: parse the request into assertions, write the combined prompt, reconcile assertions against the deterministic DOM delta, and write the corrective prompt. It cannot report a change the DOM delta does not contain. The delta is ground truth.

| Engine | Job | LLM? |
|---|---|---|
| DOM delta | did each requested change land | no |
| Pixel diff | full-page visual change, secondary safety flag | no |
| Claude | parse, prompt, reconcile, correct | yes |

## The one operational rule

**Record the before-state before applying any edits.** Comparison needs a known-good reference. Send the site at the moment it goes to the client for review, before you run the prompt. Miss that window and the before-state is contaminated.

## Deploy to Vercel

1. Push this repo to GitHub.
2. Vercel → New Project → import the repo.
3. Environment Variable: `ANTHROPIC_API_KEY` = your Anthropic API key.
4. Deploy. Form served at `/`.

No database. The before-state and assertions are held in the browser session and passed between steps, which is sufficient at 3–4 sites/month.

## Local development

```bash
npm install
npx playwright install chromium
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
npm run dev
```

## Honest limits

- **Live/preview URLs only.** It loads and renders a URL. A pure in-editor state with no loadable URL cannot be inspected. The preview link you paste in step 4 must be publicly loadable (no auth wall).
- **Structured requests verify cleanly.** Vague requests ("make it pop") have no objective done-state and land in *uncertain*.
- **DOM delta drives the verdict, not the pixel percentage.** Large legitimate changes raise the pixel diff; that is expected. The pixel overlay is human evidence, not a gate.
- **Loop cap is 5 rounds.** If a change keeps failing to apply, the agent stops and flags it for manual handling rather than looping forever.
- **Up to 12 pages per baseline.** Split larger sites.
