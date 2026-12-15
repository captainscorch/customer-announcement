# Customer announcement (design engineer take-home)

> **A tldraw license key is required to run this app.** Trial keys are free: get one at [tldraw.dev](https://tldraw.dev/installation#License), copy `.env.example` to `.env.local` and set `VITE_TLDRAW_LICENSE_KEY`. Without a key the SDK puts its "Get a license for production" notice into every preview and every exported video, and blanks the editor on a deployed site. See [tldraw license](#tldraw-license) and [Deploy](#deploy).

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

- **Dashboard** (`/`): past videos with thumbnails; create, rename, duplicate, delete (hold the menu item, there is no confirm dialog). The first card of the grid is "New video": a click asks for the name. An SVG or PNG dropped anywhere on the page becomes a video at once, named after the file. Before the first video the dashboard is a place to drop a logo, with "Choose file" and "Try with a sample logo", and shows the styles below it as real frames with a sample logo; a click on one starts a new video in that style. Deleting offers "Undo" for eight seconds in a toast, and several toasts stack. The cards have a picture from the first moment, a still from `src/assets/styles/` that `node scripts/style-stills.mjs` renders, until the engine has drawn its own. Videos are selected as files in a file browser: "Select" in the bar or in a card's menu, a cmd- or ctrl-click on a card (adds or removes it), a shift-click (the range from the card clicked last, in the order the grid shows), or a drag on the empty page, which draws a selection box and selects every card it touches (with shift, on top of the selection there is); a narrow window offers none of it; "Export N videos" in the bar at the bottom exports each one after the other with its own style, formats and export choices (file type, posters), which the editor keeps with the video, and hands out one zip, `announcements-2026-12-15.zip`, with a folder per video and the file names as they are one by one. A video without a logo or without a ticked format is listed as skipped, and one whose logo is hard to see on its canvas exports with a "Logo hard to see" line on its row. The editor's export dialog says the same with the preview's ways out ("Draw it in black", "Use dark canvas"); the export runs anyway, and a way out starts it over with the change. `node scripts/batch-export-check.mjs <out-dir>` drives it in headless Chrome, `node scripts/selection-check.mjs <out-dir>` the ways to select.
- **Narrow windows** (below 760 px): the dashboard only lists the videos, a video opens as a player with a download, and one line says that editing works best on a larger screen. The editor is laid out for 760 px and more.
- **Editor** (`/p/:id`): upload a logo, pick a style, dial in size, colors, strokes, theme, speed and caption, tick the formats, export MP4s with a PNG poster each ("Export as" also writes WebM, "Posters as" WebP, both for a website; the menu says "MP4 · for social" and "WebM · for websites" and leaves the codecs, H.264 and VP9, to this file). "All formats" shows a still of every ticked format side by side and has the same play bar: Play swaps the stills for live previews that all run on one clock, so they start, scrub and pause together; a click on a frame opens that format. "Download all" hands out one zip named after the video and the day (`acme-announcement-2026-12-15.zip`) when there is more than one file, with the files named as they are one by one. A new video has 16:9, 4:5 and 1:1 ticked, the ratios of the feeds tldraw posts to (X, LinkedIn, Bluesky), and opens on 16:9; 9:16 for Stories and Reels and the brief's 4:3 are one tick away. The first prototype's small 16:9 (1280 × 720) and 1.91:1 link post are gone: neither is in the brief, a second 16:9 at a lower resolution adds nothing, and a link post's preview is a still image. With posters on, an export that has 4:5 or 9:16 in it also hands out one 3:4 cover (1080 × 1440) for Instagram's grid. Under the preview sit the play bar and tldraw's zoom menu for the preview: the button shows the preview's size in percent of the video's pixels, the menu has Zoom in (⌘ =), Zoom out (⌘ −), Zoom to 100% (⇧ 0) and Zoom to fit (⇧ 1), and the shortcuts work anywhere in the editor outside a text field; the preview is painted at the screen's pixels, so it is sharp at every size. The timeline works like a player's: a click while the loop plays moves it and it plays on, a drag holds it for as long as it lasts. Switching the style or the format starts the loop over at its first frame, the finished logo.

There are three styles on one engine. **Sketch**: the draw tool traces the logo and the sketch resolves into the real logo. For the next round tldraw's undo takes it back, the way a held Cmd+Z does: first the logo is a sketch again, then the strokes go, last drawn first. **Together**: three collaborators build the logo, one draws a part, one drags a part in, one pulls a part to size, and a selection over all of it groups it into one image. For the next round one of them selects the logo and deletes it. **Canvas**: one of the team takes tldraw's eraser to the finished logo, then the camera tilts over tiles of canvas and travels one tile on while the customer's cursor draws the logo there.

Every video starts on the finished logo, which stands for 2.0 to 2.6 s across the loop's seam; the build takes the rest of the loop. Cursors move like a hand (slow, fast, slow, on a slight arc). On its way from one place to another no cursor is faster than 60 px per frame of a 1080p export; the pen along a stroke may be, because a logo has to be drawn in the time there is. While the logo stands, whoever is done rests beside it, outside its clear space, and stands still; the one move is the lead-in of whoever clears the logo for the next round. Speed (calm, normal, lively) is how people move, not how long the loop takes.

No cursor carries the customer's name: the logo says whose it is. A video's title, which a dropped file or a sample gives it, names the cards, the search and the exported files.

The interface is built from tldraw's own UI components, tokens and icons (`src/app/AppShell.tsx` runs them without an editor). The theme is tldraw's own menu, one level up: Theme, then Light, Dark or System, built from the SDK's menu components and the same in the dashboard's menu and the editor's. The last row of the editor's settings is "More options", off by default: the editor is on rails and puts away the video's own theme and the extra large stroke. The switch brings them back, and a video that already uses one keeps its control. A video is always light; it is dark only by explicit choice. A light logo on transparency gets a notice under the logo. For a logo of one color it reads "This logo is light. Draw it in black, or use the dark canvas?" with the actions "Draw it in black" and "Use dark canvas", and the row "Logo color" (Original or Black) stays in the Logo section for every logo of one color. A light logo of several colors gets "This logo is light. Use the dark canvas?" with "Use dark canvas" alone. Nothing turns dark by itself, and the Theme row stays in sight for as long as a video is dark. The Logo section shows one notice at a time, the most pressing of what the engine says about the logo: light, an image with a background, too few pixels, text in an SVG that is not converted to outlines, many small parts, hairlines (`logoNotice` in `src/app/engineAdapter.ts`). A new video starts in the Canvas style and draws with solid lines. Two icons are not tldraw's, because its set has no play and no pause: `src/assets/icons/play.svg` and `pause.svg`, drawn on tldraw's 30 px grid with its 2 px stroke and registered beside tldraw's icons. The interface meets the video engine in one file, `src/app/engineAdapter.ts`.

Everything is stored locally in IndexedDB (`logo-loops` database). Export uses WebCodecs (H.264) through [Mediabunny](https://mediabunny.dev), so it needs a recent Chrome, Edge or Safari; Chrome gives the exact picture, see below.

## Video engine

The videos are rendered by a real tldraw editor (`tldraw` 5.7), not by a drawing of one. Toolbar, strokes, pattern fills, undo, selections, the eraser's trail and the cursors come from the SDK; the engine only writes to the editor's store. Two things in the videos are not something tldraw does: the fade that turns the sketch into the real logo, and the tilted camera of Canvas. It lives in `src/engine/`:

- **Stage** (`stage.tsx`, `layout.ts`): mounts `<Tldraw>` for one format and paints it into a canvas at export size. The short side of every stage is 720 CSS pixels, so tldraw's UI takes the same share of every picture and every format gets its desktop layout (the interface turns mobile below 640 px width, the SDK's watermark below 700 px). Not half the export size, as before: that put 1:1, 4:5, 9:16, 1280 × 720 and 1200 × 628 on the mobile layout. Formats are listed in `src/lib/types.ts`. The safe zone is defined once, in `layout.ts`: 6 % of the picture's short side from every edge, so the margin is the same number of pixels all around (65 px in a 1080p export), and in 9:16 the top 14 % and the bottom 35 %, which story and reel UIs cover (the figures of Meta's ad guides, the only ones a platform publishes itself). In every format everything that must be seen stays inside it: logo, caption, resting cursors, and tldraw's toolbar, which sits 8 px above the zone's bottom edge instead of on the picture's. The stage does that with the variable tldraw itself reads for a phone's safe area (`--tl-sab`), so the toolbar is laid out by tldraw, not moved by the engine. The "Made with tldraw" badge (`mark.ts`) sits in the bottom right corner of the safe zone in every format, 8 px inside its edges and on one line with tldraw's toolbar; beside the toolbar of a square or upright picture it is a little smaller instead of moved up. The stage tells scenes where the badge and the license notice stand (`Frame.reserved`), and Canvas keeps its resting cursors out from under them. The SDK's license notice stays where the SDK puts it. In the preview the app lays a live copy of it over the one in the picture, at the picture's scale, so there is one notice to see and to click.
- **Chrome** (`chrome.ts`): of tldraw's interface only the toolbar is in the picture. Menus, pages, style panel, zoom and help are switched off through the SDK's `components` override; `showToolbar` off removes the toolbar too. The people menu is off as well, also in the styles with collaborators: their cursors carry their names, and avatars in the corner are noise in a thumbnail and stand where feeds crop. So is tldraw's hint at the edge for a collaborator outside the picture, which is an overlay and is replaced by its type (`videoOverlays`). The license notice is not a component and is never hidden.
- **Scene** (`types.ts`): `{ id, name, posterT, apply(editor, t, logo, settings) }`. `apply` makes the store equal to the frame at loop position `t` (0 to 1 over 8 seconds). It is a pure function of `t`: the same `t` gives the same frame, and `t = 0` equals `t → 1`, so every loop is seamless. `posterT` is the loop position of a video's first frame; the three scenes use 0, so a scene's clock is the video's. `scenes/sketch.ts` is the reference scene and the template for further ones; register a scene in `scenes/index.ts`. What scenes share lives beside them: `store.ts` writes shapes, tools, scribbles and collaborators (`setCollaborators` is the one writer of presence) and replays a round through the editor's history so that `editor.undo()` can take it back (`showUndone`), `motion.ts` has the curves, the speed limit that turns a distance into a duration, and what calm, normal and lively mean for a hand (`TEMPO`), `strokes.ts` plans how a logo is drawn by hand (fill per contour, time per stroke and per way between two strokes), `nametag.ts` knows how far a cursor's name tag reaches, so cursors at work or at rest keep their tag inside the picture.
- **Logo** (`src/lib/logo.ts`, `src/lib/background.ts`, `trace.ts`, `palette.ts`): the uploaded logo is trimmed, its contours are traced, and its exact colors become real entries in tldraw's palette. An image without transparency is opened up first: a plain white, black or gray backdrop is keyed out, anything else (a brand color to the edge, a gradient, a photo) stays and gets round corners, so the logo stands on the canvas as a tile instead of being traced as a rectangle.
- **Size** (`logoSize` in `frame.ts`): by area, so a wordmark and a square mark carry the same weight. At 100 % a 3:1 to 4:1 wordmark takes 44 to 50 % of a 16:9 frame's width, a square mark 45 % of its height; the size setting scales that from 60 to 140 %, never past what tldraw's UI and the 9:16 safe zone leave free. A 9:16 picture has 1.78 times the area its short side stands for, so there the logo is a third larger per side, up to 85 % of the safe width; otherwise the tall picture looks empty. A mark about as high as it is wide stops at 45 % of that picture's width, as in every other format: larger, and nobody could rest beside it outside its clear space. Every scene sizes its logo with this function; Canvas goes below it only where a tile is the smaller room, and gives the tile more of a 9:16 picture's width. Where those limits stop a logo before the setting runs out (a wide wordmark in 1:1 at about 66 %), the size slider says so: its value shows the size reached, the marks past it are dimmed, and a line under it reads "Largest this logo fits in 1:1". The setting itself stays as it is, so the logo grows again in a format with more room. `logoScaleLimit` reads that limit from the scene's last layout.
- **Theme** (`isLightLogo` in `palette.ts`): a logo keeps its own colors, so a black wordmark would vanish on the dark canvas and a white one on the light. The video is rendered in the theme that is set and never changes it by itself: tldraw's posts are light, and a video that turns dark shows a canvas nobody chose. `isLightLogo(logo)` says when more than a fifth of a logo is lost on the light canvas and the dark one shows more of it, so the editor can warn and offer the dark canvas; `isLostOn(logo, theme)` says the same of a dark logo on a dark canvas somebody chose. `logoWarnings(logo)` names the other things worth a notice (an opaque background, hairlines, hundreds of parts, too few pixels), and `hasLiveText(svg)` finds text that is not converted to outlines. A PNG on a white background is not a light logo, it is shown as a tile. Not a light tile behind a light logo: it turns every logo into a badge, it would be a shape that no scene draws, and the strokes that sketch the logo would still be white on white.
- **Capture**: Chrome paints the live editor into a canvas with HTML-in-canvas (`drawElementImage`). Browsers without it use a slower fallback (`capture-hybrid.ts`) built from tldraw's SVG export, its overlay canvas and a DOM raster of the UI; it is close, not pixel-identical. Before a frame is captured, `settle.ts` checks that the DOM shows what the store says.
- **Export** (`export.ts`): 240 frames at 30 fps, encoded as H.264 with WebCodecs and written as MP4 by Mediabunny, the successor of the deprecated `mp4-muxer` by the same author. The same path writes VP9 into WebM for web embeds (`VIDEO_TYPES` in `src/lib/export.ts`); a type the browser cannot encode is grayed out in the menu. A video starts at the scene's `posterT`, so its first frame is the finished logo, and that frame is also saved as a poster: PNG, or WebP at quality 0.9, a fraction of the size. The canvas writes the PNG. The WebP is not the canvas's: Safari's answers a request for WebP with a PNG and no error, and the browsers that do write it each bring their own encoder. `src/lib/webp.ts` encodes it from the PNG's pixels with libwebp as WebAssembly (`@jsquash/webp`, Squoosh's build, about 130 KB, fetched with the first WebP poster), so the option is there in every browser and writes the same file. `src/app/engineAdapter.ts` does that after the engine has handed out its PNG. No AVIF: its encoder is a download of megabytes.

The app talks to the engine through `src/engine/index.ts`: `<ScenePreview>`, `exportVideos`, `renderPoster`, `logoWarnings`, `isLostOn`, `hasLiveText`, `safeZone` and the `scenes` registry. A preview's stage is laid out like an export's and only painted at another size (`Stage.resize`), so preview and export show the same picture. `renderPoster` keeps its editors for ten seconds and reuses them, which is what makes thumbnails, the style cards and the stills of all formats cheap: the editor runs one live `<Tldraw>` per format only while "All formats" plays. Then every preview paints the position of one `LoopClock`, which runs on the time that has passed: where painting cannot keep up, the previews skip frames together and never drift apart (headless Chrome, Sketch: 3 formats about 49 frames/s, 5 formats about 28; `node scripts/overview-check.mjs out/ --formats=...` measures it). The settings a user can dial in are typed in `src/lib/settings.ts`.

### tldraw license

The SDK needs a license key outside of local development. Put it in `.env.local`, which git ignores, and never commit it:

```sh
VITE_TLDRAW_LICENSE_KEY=your-key
```

On Vercel, set the same variable in the project's environment. Without a key the SDK shows its "Get a license for production" button in the editor, and therefore in previews and exported videos, and it blanks the editor on a deployed https origin after a few seconds. The engine does not hide or cover any license UI: the editors it renders with work out of sight, so when the SDK reports no valid license the app shows tldraw's notice once more, live and clickable, over the preview. The "made with tldraw" badge in the bottom right corner (setting `showTldrawMark`) is the SDK's own artwork, placed above the license button while there is one.

### Deploy

The app is a static single-page app: `npm run build` writes `dist/`, and every route (`/`, `/p/<id>`) is served by `dist/index.html`. The license key is read at build time, so set `VITE_TLDRAW_LICENSE_KEY` in the environment of the build, not only of the server.

**Vercel.** Import the repository, framework preset Vite, and add `VITE_TLDRAW_LICENSE_KEY` under Settings → Environment Variables. `vercel.json` rewrites every path to `index.html`, so a reload or a pasted link to a video opens the video instead of a 404.

**nginx, for example a static site on Laravel Forge.** Build where the key is set, then serve `dist/` with a fallback to `index.html`:

```sh
VITE_TLDRAW_LICENSE_KEY=your-key npm ci && npm run build
```

```nginx
server {
    root /home/forge/example.com/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Text recognition, which cuts a wordmark where its words meet, is served by the site itself: the build copies Tesseract's worker, its WebAssembly core and the English model into `dist/ocr/` (about 4 MB, loaded the first time a logo is read, never from a CDN). The model is `eng.traineddata.gz`, gzip by its own bytes; Tesseract checks for the gzip header itself, so it reads right whether the server sends the file as it is or compresses it once more (nginx with `gzip_types *` does). Nothing needs configuring. Where the files cannot load, the logo is cut by its gaps.

On Forge that is a site with the web directory `/dist` and the build line above in its deploy script; the key goes into the deploy script's environment, not into the repository. Videos are stored in the browser (IndexedDB) per origin, so every host and every preview URL starts empty.

### Checking the output

`npm test` runs the unit tests and `npm run test:e2e` the browser tests, which start their own dev server; see [test/README.md](test/README.md). The scripts below are for looking at the output by hand.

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
