# Customer announcements, drawn by tldraw itself

**Preview:** [tldraw.captainscor.ch](https://tldraw.captainscor.ch)

A looping 8-second video that reveals a customer's logo, and the app tldraw's marketing team uses to make it. Every frame of the video is a real tldraw editor: the toolbar, the cursors, the strokes, the selections, the eraser and undo all come from the SDK. Nothing in the picture imitates tldraw; it is tldraw, used for something it wasn't built for.

The brief is below, under [Original brief](#original-brief).

> **A tldraw license key is needed to run the app.** Trial keys are free at [tldraw.dev](https://tldraw.dev/installation#License). Copy `.env.example` to `.env.local` and set `VITE_TLDRAW_LICENSE_KEY`. Without a key, the SDK puts its "Get a license for production" notice into every preview and every exported video.

## The video

Four styles on one engine:

- **Sketch:** the draw tool traces the logo, and the sketch resolves into the real logo. For the next round, tldraw's undo takes it back, the way a held ⌘Z does.
- **Together:** three collaborators build the logo. One draws a part, one drags a part in, one pulls a part to size, and a selection groups it into one image.
- **Canvas** (the default): someone erases the finished logo, the camera tilts over tiles of canvas and travels one tile on, and the three cursors draw the logo there together.
- **Connect:** the logo is built as in Together, then joined to tldraw's logo by an arrow labeled "builds with".

The rules every style follows:

- **The first frame is the finished logo,** so a feed's thumbnail and the poster always show it. Frame 239 leads back into frame 0 without a jump.
- **The logo stands still across the loop's seam:** 2.0–2.6 s in Sketch and Canvas, about 2 s in Together and Connect, less for a long wordmark in Connect. The build takes the rest.
- **Cursors move like a hand,** never faster than 60 px per frame at 1080p. Whoever is done rests beside the logo, outside its clear space.
- **Everything stays inside the safe zone:** 6 % of the short side on every edge, and in 9:16 the top 14 % and bottom 35 % that Stories and Reels cover.
- **The "Made with tldraw" badge, when it is on, sits top right in every style and format.** The toolbar owns the bottom, Reels cover the bottom, and one place makes a series of posts look like a series. It is off by default, and Connect never shows it: tldraw's own logo is already in that picture.
- **The logo keeps its own colors.** Nothing is recolored behind the user's back. A logo that is hard to see gets a warning and two ways out (draw it in black, use the dark canvas).

A caption is optional. It is typed with tldraw's text tool, a character at a time, in every style.

## The app

- **Dashboard:** every video as a card that plays on hover. Drop a logo anywhere to start a video, or try a sample. Select several videos (button, ⌘-click, shift-click, or drag a box) and export them all as one zip with a folder per customer.
- **Editor:** upload a logo, pick a style, set the size, speed and caption, tick the formats. "All formats" shows every format side by side and plays them on one clock.
- **Export:** MP4 at 30 fps for social (WebM for websites), a poster per format, and a 3:4 cover for Instagram's grid. Several files download as one zip. A new video has 16:9, 4:5 and 1:1 ticked, the feeds tldraw posts to; 9:16 and 4:3 are one tick away.
- **Guard rails:** the user dials a video in but can't break it. The logo can't be dragged off its place, the size slider shows where a logo stops growing, and notices name what will look wrong (a light logo, a background, too few pixels, live text in an SVG, many small parts).

The interface is built from tldraw's own UI components, tokens and icons. Videos are stored in the browser (IndexedDB), so nothing leaves the machine.

## How it's built

The stack is Vite, React, React Router and IndexedDB: the prototype's, and the right one for a tool that runs in the browser beside a React SDK, with no server and the marketer's files staying on their machine. The prototype's own canvas renderer is replaced by a real `<Tldraw>` editor.

- **`src/engine/`** renders the video. A scene is a pure function of time: `apply(editor, t, logo, settings)` sets the editor's store to the frame at loop position `t`. The same `t` always gives the same frame, which is what makes every loop seamless and every export match its preview.
- **Capture:** Chrome paints the live editor into a canvas with HTML-in-canvas (`drawElementImage`). Other browsers use a slower fallback built from tldraw's SVG export, close but not pixel-identical.
- **Export:** WebCodecs encodes H.264, [Mediabunny](https://mediabunny.dev) writes the MP4. It needs a recent Chrome, Edge or Safari.
- **Logo:** uploads are trimmed and traced, and their colors become entries in tldraw's palette. Text recognition (Tesseract, served by the site itself) finds where a wordmark's words meet, so the styles that split a logo cut it at a natural break.
- **`src/app/engineAdapter.ts`** is the one place the interface meets the engine.

## Running it

```sh
npm install
npm run dev
```

`npm run build` writes a static single-page app to `dist/`. Serve it with a fallback to `index.html` for every route (`vercel.json` does this on Vercel). The license key is read at build time, so set it in the build's environment. `VITE_SITE_URL` sets the site's address for link previews.

The SDK's license notice is never hidden. In the preview the app lays tldraw's own notice over the one painted into the picture, so it stays clickable.

## Checks

- `npm test`: unit tests for the engine's logic (where a logo is cut, layout and safe zones, motion limits, settings).
- `npm run test:e2e`: browser tests. Every style in every format: frame 0 is the finished logo, the loop is seamless to the pixel, no cursor moves too fast, nobody stands in the logo's clear space. Fourteen problem logos in every style. A full export checked with ffprobe. See [test/README.md](test/README.md).
- `npm run lint` and `npm run format`: oxlint and oxfmt with tldraw's own config.

The scripts in `scripts/` drive a local Chrome against `npm run dev` for looking at the output by hand: stills of any scene and format, the motion of a scene frame by frame, and the export and batch export in the real app. `/harness.html?logo=google&format=landscape&scene=canvas&t=0.25` shows one frame in the dev server.

## Next

- **Ask marketing what they use,** and cut the rest. Playing all formats at once is the first candidate.
- **Sound** only if tldraw's posts start playing unmuted; X and LinkedIn play them muted.
- **What I'd do differently:** turn the check scripts into a runnable suite from day one, and agree on the essentials with the marketing team before the first build.

## Original brief

Steve's task, as it stood in the README of the prototype. The prototype's own notes are in its README at 0b5bf2b, the last commit before this work.

Hey, this is Steve. I'd like you to work on a new design for tldraw's customer announcement media assets.

There are two tasks here:

First, I want you to come up with the design itself. It should be a looping 8-second video that reveals the customer's logo. You can view our past announcements and tweets at https://x.com/tldraw (or search `from:tldraw customer` on X). Do your best to grok the brand and the vibe... but feel free to deviate from prior designs, use your own design taste, and come up with something better. It must loop seamlessly and export as MP4 at common social media sizes (16:9, 1:1, 4:3).

Second, I want you to create a new application that our sales and marketing team can use independently to produce these assets in the future. Logos come in all sorts of shapes and sizes, so your design will have to have some flex to it. The application should let a user make any adjustments needed to dial in the design for a given asset.

I took a shot at a prototype with Claude. If it helps, you can check out my prompt in [one-shot-prompt.md](one-shot-prompt.md).

Use my prototype as the starting point and deliver the finished prototype for review. Fork this repo, commit your work, and put the result online somewhere (e.g. Vercel). Send us the link to your fork and the preview so that we can review (steve@tldraw.com or andreas@tldraw.com).

Good luck!
