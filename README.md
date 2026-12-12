# Customer announcement (design engineer take-home)

## Task

Hey, this is Steve. I'd like you to work on a new design for tldraw's customer announcement media assets.

There are two tasks here:

First, I want you to come up with the design itself. It should be a looping 8-second video that reveals the customer's logo. You can view our past announcements and tweets at https://x.com/tldraw (or search `from:tldraw customer` on X). Do your best to grok the brand and the vibe... but feel free to deviate from prior designs, use your own design taste, and come up with something better. It must loop seamlessly and export as MP4 at common social media sizes (16:9, 1:1, 4:3).

Second, I want you to create a new application that our sales and marketing team can use independently to produce these assets in the future. Logos come in all sorts of shapes and sizes, so your design will have to have some flex to it. The application should let a user make any adjustments needed to dial in the design for a given asset.

I took a shot at a prototype with Claude. If it helps, you can check out my prompt in [one-shot-prompt.md](one-shot-prompt.md).

Use my prototype as the starting point and deliver the finished prototype for review. Fork this repo, commit your work, and put the result online somewhere (e.g. Vercel). Send us the link to your fork and the preview so that we can review (steve@tldraw.com or andreas@tldraw.com).

Good luck!

## About the prototype

You can start the app with:

```sh
npm install
npm run dev
```

- **Dashboard** (`/`): past videos with thumbnails; create, duplicate, delete.
- **Editor** (`/p/:id`): upload a logo, set its size and caption, pick export sizes, export MP4s with a PNG poster each.

Everything is stored locally in IndexedDB (`logo-loops` database). Export uses WebCodecs (H.264) + `mp4-muxer`, so it needs a recent Chrome, Edge or Safari; Chrome gives the exact picture, see below.

## Video engine

The videos are rendered by a real tldraw editor (`tldraw` 5.7), not by a drawing of one. Toolbar, style panel, strokes, pattern fills, the eraser's trail and the cursors come from the SDK; the engine only writes to the editor's store. It lives in `src/engine/`:

- **Stage** (`stage.tsx`): mounts `<Tldraw>` for one format at half the export size and paints it at 2× into a canvas. Formats are listed in `src/lib/types.ts`; 9:16 keeps the editor out of the areas that story and reel UIs cover.
- **Scene** (`types.ts`): `{ id, name, posterT, apply(editor, t, logo, settings) }`. `apply` makes the store equal to the frame at loop position `t` (0 to 1 over 8 seconds). It is a pure function of `t`: the same `t` gives the same frame, and `t = 0` equals `t → 1`, so every loop is seamless. `scenes/sketch.ts` is the reference scene and the template for further ones; register a scene in `scenes/index.ts`.
- **Logo** (`src/lib/logo.ts`, `trace.ts`, `palette.ts`): the uploaded logo is trimmed, its contours are traced, and its exact colours become real entries in tldraw's palette (the extra row in the style panel).
- **Capture**: Chrome paints the live editor into a canvas with HTML-in-canvas (`drawElementImage`). Browsers without it use a slower fallback (`capture-hybrid.ts`) built from tldraw's SVG export, its overlay canvas and a DOM raster of the UI; it is close, not pixel-identical. Before a frame is captured, `settle.ts` checks that the DOM shows what the store says.
- **Export** (`export.ts`): 240 frames at 30 fps into WebCodecs (H.264) and `mp4-muxer`. A video starts at the scene's `posterT`, so its first frame is the finished logo, and that frame is also saved as a PNG poster.

The app talks to the engine through `src/engine/index.ts`: `<ScenePreview>`, `exportVideos`, `renderPoster` and the `scenes` registry. The settings a user can dial in are typed in `src/lib/settings.ts`.

### tldraw license

The SDK needs a license key outside of local development. Put it in `.env.local`, which git ignores, and never commit it:

```sh
VITE_TLDRAW_LICENSE_KEY=your-key
```

On Vercel, set the same variable in the project's environment. Without a key the SDK shows its "Get a license for production" button in the editor, and therefore in previews and exported videos, and it blanks the editor on a deployed https origin after a few seconds. The engine does not hide or cover any license UI. The "made with tldraw" badge in the bottom right corner (setting `showTldrawMark`) is the SDK's own artwork, placed above the license button while there is one.

### Checking the output

Both scripts drive a local Chrome through `puppeteer-core` and need `npm run dev` running (`ENGINE_URL` and `CHROME_PATH` override the defaults):

```sh
# Stills of a scene: poster frame, +25 % and +50 % of the loop
node scripts/stills.mjs out/ --logos=google,blackrock --formats=landscape,vertical,square

# Create a video in the real app, export it and collect the downloads
node scripts/export-check.mjs out/
```

`/harness.html?logo=google&format=landscape&t=0.25` shows one frame of one scene in the dev server; add `&capture=hybrid` to see the fallback path.
