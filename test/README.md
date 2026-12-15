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
- `word-breaks.test.ts`: how a reading becomes word breaks (`readLogo` in `src/lib/ocr.ts`), with Tesseract replaced by made-up readings. No breaks from a line with a word under confidence 60; a case change only in a word read at 80 or more.
- `layout.test.ts`: safe zones per format, the stage layout, logo sizing (`logoSize`) and `offReserved`.
- `motion.test.ts`: the paces and their peak speeds, the speed limits, `moveTime` and the path helpers.
- `settings.test.ts`, `formats.test.ts`: `normalizeSettings` and the size setting, names from logo file names, the format list.

## Browser tests (`test/e2e`)

These start their own Vite dev server on port 5190 (`--strictPort --bypass-lock`, so a dev server on 5173 can keep running) and a headless Chrome on a temporary profile, through `scripts/browser.mjs`. Chrome is expected at the macOS default path; set `CHROME_PATH` otherwise.

- `motion.test.ts`: every style in every format with the Google sample, measured as `scripts/motion-check.mjs` measures it (both share `scripts/measure-motion.mjs`). Frame 0 shows the finished logo, frame 239 is pixel for pixel frame 0, no cursor moves more than 60 px per frame of the export, nobody stands in the logo's clear space on frame 0, no fill covers a counter, and no image shows without its picture.
- `logos.test.ts`: every logo in `test/fixtures/logos` prepares, gets the notice it should (`logoWarnings`), and plays in every style without an error on the page.
- `export.test.ts`: the app itself: a new video from a sample logo, another style, one MP4 export. With `ffprobe` on the path, the file is checked to be 1920 × 1080, 30 fps, 240 frames and 8 s.

`E2E_QUICK=1` runs the motion checks in 16:9 and 9:16 only and the fixture logos in the Canvas style only.

### Known failures

`huge-paths` (over two thousand paths) is skipped in Sketch and Connect: both block the page for more than three minutes before the first frame. See `HANGS` in `logos.test.ts`.
