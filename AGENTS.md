# AGENTS.md

Guidance for AI coding agents working in this repository. The product is described in `README.md`.

## Rules for the video engine (`src/engine/`)

- A scene is a pure function of `t`: the same `t` gives the same frame. Never keep state between frames.
- Frame 0 is the finished logo, and the last frame leads back into it without a jump.
- No cursor moves faster than 60 px per frame at 1080p on its way between two places (`motion.ts`).
- Everything that must be seen stays inside the safe zone (`layout.ts`). The optional badge sits top right in every style and format.
- Everything in the picture comes from the tldraw SDK. Write to the editor's store; don't draw tldraw-looking things yourself.
- Never hide, cover or move tldraw's license notice or watermark.
- Never recolor or distort a customer's logo on your own. Warn and offer a way out instead.

## Rules for the app

- Build the UI from tldraw's own components, tokens and icons (`tldraw` exports). Use sentence case for labels.
- The interface meets the engine in one file, `src/app/engineAdapter.ts`.
- US English in code, comments and UI copy. Comments explain why, not what.

## Checks

Run before you call a change done:

- `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
- `npm run test:e2e` when the engine or the export changes (`E2E_QUICK=1` for a quick pass). See `test/README.md`.
- For a visual change, look at stills: `node scripts/stills.mjs out/ --logos=google,blackrock --formats=landscape,vertical,square` against `npm run dev`.

Format with `npm run format` (oxfmt, tldraw's config). A license key in `.env.local` is never committed.
