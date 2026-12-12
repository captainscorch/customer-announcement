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

- **Dashboard** (`/`): past videos with thumbnails; create, rename, duplicate, delete (hold the menu item, there is no confirm dialog). Before the first video it shows the three styles as real frames with a sample logo; a click on one opens a finished video to play with.
- **Editor** (`/p/:id`): upload a logo, pick a style, dial in size, colours, strokes, theme, speed and caption, tick the formats, export MP4s with a PNG poster each ("Export as" also writes WebM, "Posters as" WebP, both for a website; the menu says "MP4 · for social" and "WebM · for websites" and leaves the codecs, H.264 and VP9, to this file). "All formats" shows a still of every ticked format side by side. A new video has 16:9, 4:5 and 1:1 ticked, the ratios of the feeds tldraw posts to (X, LinkedIn, Bluesky), and opens on 16:9; 9:16 for Stories and Reels and the brief's 4:3 are one tick away, a small 16:9 and 1.91:1 are listed with "More options" on. With posters on, an export that has 4:5 or 9:16 in it also hands out one 3:4 cover (1080 × 1440) for Instagram's grid. Under the preview sit the play bar and the preview size, a button after tldraw's zoom menu: Fit (Shift + 1), or 25, 50 and 100 % (Shift + 0) of the video's pixels; the preview is painted at the screen's pixels, so it is sharp at every size. Switching the style or the format starts the loop over at its first frame, the finished logo.

There are three styles on one engine. **Sketch**: the draw tool traces the logo and the sketch resolves into the real logo. For the next round tldraw's undo takes it back, the way a held Cmd+Z does: first the logo is a sketch again, then the strokes go, last drawn first. **Together**: three collaborators build the logo, one draws a part, one drags a part in, one pulls a part to size, and a selection over all of it groups it into one image. For the next round one of them selects the logo and deletes it. **Canvas**: one of the team takes tldraw's eraser to the finished logo, then the camera tilts over tiles of canvas and travels one tile on while the customer's cursor draws the logo there.

Every video starts on the finished logo, which stands for at least 60 % of the loop; in the first second and a half only a cursor moves. Cursors move like a hand (slow, fast, slow, on a slight arc). On its way from one place to another no cursor is faster than 60 px per frame of a 1080p export; the pen along a stroke is, because a logo has to be drawn in the time there is. While the logo stands they rest beside it, outside its clear space, and hop a little now and then. What moves when and why is written down in `docs/decisions-motion.md`, with the measured cursor speeds.

The customer's name comes from the logo: a sample's name, or what an uploaded file is called (`blackrock-logo.svg` gives "Blackrock"), and it changes when the logo is replaced. A name typed into "Customer name" stays; emptying the field hands the name back to the logo. A file name that names nobody (`logo.svg`) leaves the video's title as the name. Only Canvas shows it, on the cursor that draws the logo and on a sticky note; the cards, the search and the exported files are named by the video's title. In Together the customer is the one who watches and in Sketch there is one cursor, the viewer's own, which carries no name, so neither shows the field: the editor only has a control for a style that reads it (`src/app/sceneControls.ts`).

The interface is built from tldraw's own UI components, tokens and icons (`src/app/AppShell.tsx` runs them without an editor). The theme is tldraw's own menu, one level up: Theme, then Light, Dark or System, built from the SDK's menu components and the same in the dashboard's menu and the editor's. Beside it sits "More options", off by default: the editor is on rails and puts away the video's own theme (a video is light unless its logo needs the dark canvas), the dash style, the extra large stroke and the two extra formats. Nothing is removed, the switch brings them back, and a video that already uses one keeps its control. Where the app deliberately goes beyond tldraw's defaults (hold to delete, marks on the size slider, the empty dashboard and others), `docs/decisions-ui.md` lists what, why and the commit, so each can be reverted. Two icons are not tldraw's, because its set has no play and no pause: `src/assets/icons/play.svg` and `pause.svg`, drawn on tldraw's 30 px grid with its 2 px stroke and registered beside tldraw's icons. The interface meets the video engine in one file, `src/app/engineAdapter.ts`.

Everything is stored locally in IndexedDB (`logo-loops` database). Export uses WebCodecs (H.264) through [Mediabunny](https://mediabunny.dev), so it needs a recent Chrome, Edge or Safari; Chrome gives the exact picture, see below.

## Video engine

The videos are rendered by a real tldraw editor (`tldraw` 5.7), not by a drawing of one. Toolbar, strokes, pattern fills, undo, selections, the eraser's trail and the cursors come from the SDK; the engine only writes to the editor's store. Two things in the videos are not something tldraw does, and `docs/decisions-motion.md` says why they are there: the fade that turns the sketch into the real logo, and the tilted camera of Canvas. It lives in `src/engine/`:

- **Stage** (`stage.tsx`, `layout.ts`): mounts `<Tldraw>` for one format and paints it into a canvas at export size. The short side of every stage is 720 CSS pixels, so tldraw's UI takes the same share of every picture and every format gets its desktop layout (the interface turns mobile below 640 px width, the SDK's watermark below 700 px). Not half the export size, as before: that put 1:1, 4:5, 9:16, 1280 × 720 and 1200 × 628 on the mobile layout. Formats are listed in `src/lib/types.ts`. The safe zone is defined once, in `layout.ts`: 6 % of the picture's short side from every edge, so the margin is the same number of pixels all around (65 px in a 1080p export), and in 9:16 the top 14 % and the bottom 35 %, which story and reel UIs cover (the figures of Meta's ad guides, the only ones a platform publishes itself). In every format everything that must be seen stays inside it: logo, caption, resting cursors, and tldraw's toolbar, which sits 8 px above the zone's bottom edge instead of on the picture's. The stage does that with the variable tldraw itself reads for a phone's safe area (`--tl-sab`), so the toolbar is laid out by tldraw, not moved by the engine. The "Made with tldraw" badge (`mark.ts`) sits in the bottom right corner of the safe zone in every format, 12 px inside its edges and above whatever tldraw has there. The stage tells scenes where the badge and the license notice stand (`Frame.reserved`), and Canvas keeps its doodles out from under them. The SDK's license notice stays where the SDK puts it.
- **Chrome** (`chrome.ts`): of tldraw's interface only the toolbar is in the picture. Menus, pages, style panel, zoom and help are switched off through the SDK's `components` override; `showToolbar` off removes the toolbar too. The people menu is off as well, also in the styles with collaborators: their cursors carry their names, and avatars in the corner are noise in a thumbnail and stand where feeds crop. So is tldraw's hint at the edge for a collaborator outside the picture, which is an overlay and is replaced by its type (`videoOverlays`). The license notice is not a component and is never hidden.
- **Scene** (`types.ts`): `{ id, name, posterT, apply(editor, t, logo, settings) }`. `apply` makes the store equal to the frame at loop position `t` (0 to 1 over 8 seconds). It is a pure function of `t`: the same `t` gives the same frame, and `t = 0` equals `t → 1`, so every loop is seamless. `posterT` is the loop position of a video's first frame; the three scenes use 0, so a scene's clock is the video's. `scenes/sketch.ts` is the reference scene and the template for further ones; register a scene in `scenes/index.ts`. What scenes share lives beside them: `store.ts` writes shapes, tools, scribbles and collaborators (`setCollaborators` is the one writer of presence) and replays a round through the editor's history so that `editor.undo()` can take it back (`showUndone`), `motion.ts` has the curves, the speed limit that turns a distance into a duration, and the hops of a resting cursor, `strokes.ts` plans how a logo is drawn by hand (fill per contour, time per stroke and per way between two strokes), `nametag.ts` knows how far a cursor's name tag reaches, so cursors at work or at rest keep their tag inside the picture.
- **Logo** (`src/lib/logo.ts`, `src/lib/background.ts`, `trace.ts`, `palette.ts`): the uploaded logo is trimmed, its contours are traced, and its exact colours become real entries in tldraw's palette. An image without transparency is opened up first: a plain white, black or grey backdrop is keyed out, anything else (a brand colour to the edge, a gradient, a photo) stays and gets round corners, so the logo stands on the canvas as a tile instead of being traced as a rectangle.
- **Size** (`logoSize` in `frame.ts`): by area, so a wordmark and a square mark carry the same weight. At 100 % a 3:1 to 4:1 wordmark takes 44 to 50 % of a 16:9 frame's width, a square mark 45 % of its height; the size setting scales that from 60 to 140 %, never past what tldraw's UI and the 9:16 safe zone leave free. A 9:16 picture has 1.78 times the area its short side stands for, so there the logo is a third larger per side, up to 85 % of the safe width; otherwise the tall picture looks empty. Every scene sizes its logo with this function; Canvas goes below it only where a tile is the smaller room, and gives the tile more of a 9:16 picture's width.
- **Theme** (`legibleTheme` in `palette.ts`): a logo keeps its own colours, so a black wordmark would vanish on the dark canvas and a white one on the light. When more than a fifth of the logo is lost on the chosen theme and the other one shows more of it, the video is rendered on the other one and the editor says so. Not a light tile behind the logo: it turns every dark logo into a badge, it would be a shape that no scene draws, and the strokes that sketch the logo would still be black on black.
- **Capture**: Chrome paints the live editor into a canvas with HTML-in-canvas (`drawElementImage`). Browsers without it use a slower fallback (`capture-hybrid.ts`) built from tldraw's SVG export, its overlay canvas and a DOM raster of the UI; it is close, not pixel-identical. Before a frame is captured, `settle.ts` checks that the DOM shows what the store says.
- **Export** (`export.ts`): 240 frames at 30 fps, encoded as H.264 with WebCodecs and written as MP4 by Mediabunny, the successor of the deprecated `mp4-muxer` by the same author. The same path writes VP9 into WebM for web embeds (`VIDEO_TYPES` in `src/lib/export.ts`); a type the browser cannot encode is greyed out in the menu. A video starts at the scene's `posterT`, so its first frame is the finished logo, and that frame is also saved as a poster: PNG, or WebP at quality 0.9, a fraction of the size. The canvas writes the PNG. The WebP is not the canvas's: Safari's answers a request for WebP with a PNG and no error, and the browsers that do write it each bring their own encoder. `src/lib/webp.ts` encodes it from the PNG's pixels with libwebp as WebAssembly (`@jsquash/webp`, Squoosh's build, about 130 KB, fetched with the first WebP poster), so the option is there in every browser and writes the same file. `src/app/engineAdapter.ts` does that after the engine has handed out its PNG. No AVIF: its encoder is a download of megabytes.

The app talks to the engine through `src/engine/index.ts`: `<ScenePreview>`, `exportVideos`, `renderPoster`, `legibleTheme`, `safeZone` and the `scenes` registry. A preview's stage is laid out like an export's and only painted at another size (`Stage.resize`), so preview and export show the same picture. `renderPoster` keeps its editors for ten seconds and reuses them, which is what makes thumbnails, the style cards and the stills of all formats cheap: the editor never runs one live `<Tldraw>` per format. The settings a user can dial in are typed in `src/lib/settings.ts`.

### tldraw license

The SDK needs a license key outside of local development. Put it in `.env.local`, which git ignores, and never commit it:

```sh
VITE_TLDRAW_LICENSE_KEY=your-key
```

On Vercel, set the same variable in the project's environment. Without a key the SDK shows its "Get a license for production" button in the editor, and therefore in previews and exported videos, and it blanks the editor on a deployed https origin after a few seconds. The engine does not hide or cover any license UI. The "made with tldraw" badge in the bottom right corner (setting `showTldrawMark`) is the SDK's own artwork, placed above the license button while there is one.

### Checking the output

The scripts drive a local Chrome through `puppeteer-core` and need `npm run dev` running (`ENGINE_URL`, `CHROME_PATH` and `CHROME_PROFILE` override the defaults). `export-check.mjs` also reports whether ticking a format switches the preview to it and whether the live preview advances over one loop, and fails if the page logs an error:

```sh
# Stills of a scene: poster frame, +25 % and +50 % of the loop
node scripts/stills.mjs out/ --logos=google,blackrock --formats=landscape,vertical,square --settings='{"sceneId":"together"}'

# Create a video in the real app, pick a style, export it and collect the downloads
node scripts/export-check.mjs out/ --style=Canvas --formats=landscape,portrait,vertical

# Motion of a scene, frame by frame: fastest cursor in px per frame of the export, and how long the logo stands
node scripts/motion-check.mjs --scenes=sketch,together,canvas --logos=google,replit --json=out/motion.json
```

`/harness.html?logo=google&format=landscape&scene=canvas&t=0.25` shows one frame of one scene in the dev server; add `&capture=hybrid` to see the fallback path.
