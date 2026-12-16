# Tests

Two suites, both run by Vitest.

```sh
npm test               # unit tests, a few seconds
npm run test:e2e       # browser tests, about 3 min
E2E_QUICK=1 npm run test:e2e   # smaller matrix, about 1.5 min
```

## Unit tests (`test/unit`)

Pure logic, in Node, no browser:

- `clean-cut.test.ts`: where a logo is cut in two (`halves`, `hasCleanCut`, `isCleanColumn`, `breakIn` in `src/engine/scenes/canvas.ts` and `src/engine/trace.ts`). A cut is clean at a word break or at a gap of at least 3× the letter spacing; a row cut is for a mark above its name and is never taken when a mark stands beside its wordmark. The traces are rectangles built in `fixtures.ts`.
- `together-parts.test.ts`: where Together cuts a logo in up to three parts (`cutLogo` in `src/engine/scenes/together/parts.ts`). Never inside a word: a logo with a clean place to cut (a read word break, a row, a mark beside its wordmark) is cut only there; only a single word comes apart at its letter gaps.
- `word-breaks.test.ts`: how a reading becomes word breaks (`readLogo` in `src/lib/ocr.ts`), with Tesseract replaced by made-up readings. No breaks from a line with a word under confidence 60; a case change only in a word read at 80 or more.
- `logo-files.test.ts`: which uploads are taken (`isAcceptedFile` in `src/lib/logo.ts`): SVG, PNG and JPG.
- `layout.test.ts`: safe zones per format, the stage layout, logo sizing (`logoSize`) and `offReserved`.
- `motion.test.ts`: the paces and their peak speeds, the speed limits, `moveTime` and the path helpers.
- `settings.test.ts`, `formats.test.ts`: `normalizeSettings` and the size setting, names from logo file names, the format list.

## Browser tests (`test/e2e`)

These start their own Vite dev server on port 5190 (`--strictPort --bypass-lock`, so a dev server on 5173 can keep running) and a headless Chrome on a temporary profile, through `scripts/browser.mjs`. Chrome is expected at the macOS default path; set `CHROME_PATH` otherwise.

- `motion.test.ts`: every style in every format with the Google sample, measured as `scripts/motion-check.mjs` measures it (both share `scripts/measure-motion.mjs`). Frame 0 shows the finished logo, frame 239 is pixel for pixel frame 0, no cursor moves more than 60 px per frame of the export, nobody stands in the logo's clear space on frame 0, no fill covers a counter, and no image shows without its picture.
- `logos.test.ts`: every logo in `test/fixtures/logos` prepares, gets the notice it should (`logoWarnings`), and plays in every style without an error on the page.
- `spacing.test.ts`: frame 0 with a caption in square and vertical, for the fixtures with the least room around their lockup: no cursor or name tag in the logo's clear space, none on the caption, the badge, the license notice or the toolbar (`scripts/measure-spacing.mjs`, shared with `scripts/spacing-check.mjs`).
- `ink.test.ts`: a white logo switched to black (the notice's button and the Logo color row): Canvas and Together draw it in black at once, Original brings the white back, and after a reload the preview draws in black from the start and no style card shows the sample's still.
- `style-cards.test.ts`: a style card whose frame is not drawn yet is a neutral gray skeleton that pulses, and stands still where motion is reduced.
- `export.test.ts`: the app itself: a new video from a sample logo, another style, one MP4 export. With `ffprobe` on the path, the file is checked to be 1920 × 1080, 30 fps, 240 frames and 8 s. With `ffmpeg`, the white Aries sample set to Logo color: Black is exported too, and the finished logo in the MP4 must be dark.

`E2E_QUICK=1` runs the motion checks in 16:9 and 9:16 only, the fixture logos in the Canvas style only and the spacing checks in square only.

For a wider look at frame 0, `node scripts/spacing-check.mjs <out-dir>` measures every style, format and sample logo (plus `--logo-dir=<folder>`) with the caption off and on, and writes `spacing.csv`, `spacing.md` and one contact sheet per style, worst frames first. Besides the clear space and the overlaps it lists cursors under 1.5 clear spaces from the ink (cramped) and over 6 (lost). Needs `npm run dev` or `ENGINE_URL`.
