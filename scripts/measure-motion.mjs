// The measurements behind motion-check.mjs (meanings there), on an open harness page; the e2e tests assert on them.

export const FRAMES = 240
/** Frames per second of every export. */
export const FPS = 30
/** Nothing may move more than this many pixels per frame of a 1080p export (`SPEED.cap` in src/engine/motion.ts). */
export const SPEED_CAP = 60
/** The most frames a counter may stay covered before the pen starts to draw it. */
const COVER_LIMIT = 36
/** Who draws in each scene: the ids of the pointer or of the presence records. */
const PEN = {
	sketch: ['pointer'],
	together: ['together-1'],
	canvas: ['team-0', 'team-1', 'team-2'],
	connect: ['connect-2'],
}

/**
 * @param {import('puppeteer-core').Page} page
 * @param {string} scene
 * @param {{ trace?: string }} [options] `trace`: log one cursor's speed for every frame it moves more than 20 px.
 */
export async function measureMotion(page, scene, { trace = '' } = {}) {
	// tldraw's row of tools in export pixels, measured flat (Canvas may tilt the interface, `canvas-plane.ts`).
	const toolbar = await page.evaluate(() => {
		const { stage } = window.__engine
		const container = stage.editor.getContainer()
		const tilted = container.style.getPropertyValue('--canvas-ui')
		if (tilted) container.style.setProperty('--canvas-ui', 'none')
		const tools = container.querySelector('.tlui-main-toolbar__tools')?.getBoundingClientRect()
		if (tilted) container.style.setProperty('--canvas-ui', tilted)
		if (!tools?.width) return null
		const box = container.getBoundingClientRect()
		const k = stage.canvas.width / box.width
		return {
			x: (tools.left - box.left) * k,
			y: (tools.top - box.top) * k,
			w: tools.width * k,
			h: tools.height * k,
		}
	})
	const frames = await page.evaluate(
		(FRAMES, scene) => {
			const { stage, posterT, logo: prepared } = window.__engine
			const contours = prepared?.trace.contours ?? []
			const { editor } = stage
			const scale = stage.canvas.width / editor.getContainer().offsetWidth
			const out = []
			const inPicture = (p) =>
				p.x >= 0 && p.y >= 0 && p.x <= stage.canvas.width && p.y <= stage.canvas.height
			for (let i = 0; i <= FRAMES; i++) {
				stage.show((posterT + i / FRAMES) % 1)
				const cursors = {}
				const camera = editor.getCamera()
				if (scene === 'sketch') {
					const pointer = editor.store.get('pointer:pointer')
					const at = editor.pageToViewport(pointer)
					cursors.pointer = { x: at.x * scale, y: at.y * scale }
				}
				for (const record of editor.store.allRecords()) {
					if (record.typeName !== 'instance_presence' || !record.cursor) continue
					// Presence is in page coordinates; where the camera has moved (Zoom Out), the picture shows it elsewhere.
					const seen =
						camera.x === 0 && camera.y === 0 && camera.z === 1
							? record.cursor
							: editor.pageToViewport(record.cursor)
					const at = { x: seen.x * scale, y: seen.y * scale }
					// Outside the picture nobody sees the cursor, or how it gets from one place to another.
					if (inPicture(at)) cursors[record.id.replace('instance_presence:', '')] = at
				}
				const shapes = editor.getCurrentPageShapes()
				const drawing = shapes.some((shape) => shape.type === 'draw' && !shape.props.isComplete)
				// The finished logo is one whole image; tldraw's own logo in Connect is an image too and does not count.
				const images = shapes.filter(
					(shape) =>
						shape.type === 'image' &&
						!shape.id.includes('connect-mark') &&
						!shape.id.includes('connect-fetched') &&
						!shape.id.includes('canvas-fetched')
				)
				const sketched = shapes.some(
					(shape) => shape.type === 'draw' && /sketch-|stroke-/.test(shape.id)
				)
				// The Canvas scene looks at the page through a matrix of its own.
				const plane = /matrix\(([^)]+)\)/.exec(
					editor.getContainer().style.getPropertyValue('--canvas-plane')
				)
				const m = plane ? plane[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0]
				const flat = m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1
				let logo = null
				if (
					images.length === 1 &&
					!sketched &&
					flat &&
					images[0].opacity === 1 &&
					!images[0].props.crop &&
					!editor.getErasingShapeIds().length
				) {
					const at = plane
						? { x: images[0].x + m[4], y: images[0].y + m[5] }
						: editor.pageToViewport(images[0])
					const zoom = plane ? 1 : camera.z
					logo = {
						x: at.x * scale,
						y: at.y * scale,
						w: images[0].props.w * scale * zoom,
						h: images[0].props.h * scale * zoom,
					}
				}
				// Counters a filled outline covers: the outline is closed and filled, the counter not cut out yet.
				const drawn = new Map()
				for (const shape of shapes) {
					const index = /(?:sketch|stroke)-(\d+)$/.exec(shape.id)
					if (shape.type === 'draw' && index) drawn.set(Number(index[1]), shape)
				}
				const uncut = []
				for (const [index, shape] of drawn) {
					if (shape.props.fill === 'none' || shape.props.fill === 'semi' || !shape.props.isClosed)
						continue
					contours.forEach((contour, i) => {
						if (contour.parent !== index || contour.depth % 2 !== 1) return
						const counter = drawn.get(i)
						// A counter being drawn is the hand cutting it out; it closes into the hole.
						if (
							!counter ||
							(counter.props.isComplete &&
								(!counter.props.isClosed || counter.props.fill !== 'semi'))
						)
							uncut.push(i)
					})
				}
				// The sketch resolving into the customer's logo: no counter may be missing then.
				const resolving = drawn.size > 0 && images.some((image) => !image.props.crop)
				// Everything on the page and the camera, as one number: frames that equal frame 0 in it show the finished picture.
				const text = JSON.stringify([
					camera,
					shapes
						.map((shape) => [shape.id, shape.x, shape.y, shape.opacity, shape.props])
						.sort((a, b) => (a[0] < b[0] ? -1 : 1)),
					editor.store.allRecords().filter((record) => record.typeName === 'binding').length,
				])
				let page = 5381
				for (let c = 0; c < text.length; c++) page = ((page << 5) + page + text.charCodeAt(c)) | 0
				out.push({ cursors, drawing, logo, uncut, resolving, page })
			}
			return out
		},
		FRAMES,
		scene
	)
	// Played a frame per animation frame, as the preview plays: tldraw resolves an image's asset asynchronously and not
	// while culled, so a part that comes into view first shows as an empty box.
	const unloaded = await page.evaluate(async (FRAMES) => {
		const { stage, posterT } = window.__engine
		const { editor } = stage
		const container = editor.getContainer()
		const picture = container.getBoundingClientRect()
		const out = []
		for (let i = 0; i < FRAMES; i++) {
			stage.show((posterT + i / FRAMES) % 1)
			await new Promise((resolve) => requestAnimationFrame(() => resolve()))
			for (const shape of editor.getCurrentPageShapes()) {
				if (shape.type !== 'image' || shape.opacity < 0.01) continue
				const el = container.querySelector(`.tl-shape[data-shape-id="${shape.id}"]`)
				const box = el?.getBoundingClientRect()
				const inPicture =
					!!box &&
					box.width > 0 &&
					box.right > picture.left &&
					box.left < picture.right &&
					box.bottom > picture.top &&
					box.top < picture.bottom
				if (el && !inPicture) continue
				const img = el?.querySelector('img')
				if (!img || !img.complete || !img.naturalWidth)
					out.push(`${(i / 30).toFixed(2)} s ${shape.id.replace('shape:', '')}`)
			}
		}
		return out
	}, FRAMES)
	const seam = await page.evaluate(async (FRAMES) => {
		const { stage, posterT } = window.__engine
		const read = async (i) => {
			await stage.render((posterT + i / FRAMES) % 1)
			return stage.canvas
				.getContext('2d')
				.getImageData(0, 0, stage.canvas.width, stage.canvas.height).data
		}
		const last = await read(FRAMES - 1)
		const first = await read(0)
		let differing = 0
		for (let i = 0; i < first.length; i += 4)
			if (
				Math.abs(first[i] - last[i]) +
					Math.abs(first[i + 1] - last[i + 1]) +
					Math.abs(first[i + 2] - last[i + 2]) >
				6
			)
				differing++
		return differing
	}, FRAMES)

	const penIds = PEN[scene] ?? []
	const drawFrames = frames.map((f, i) => (f.drawing ? i : -1)).filter((i) => i >= 0)
	const penFrom = drawFrames[0] ?? -1
	const penTo = drawFrames[drawFrames.length - 1] ?? -1
	/** @type {Record<'travel' | 'pen', { v: number, id?: string, second?: number }>} */
	const best = { travel: { v: 0 }, pen: { v: 0 } }
	let total = 0
	let moves = 0
	const moving = {}
	for (let i = 1; i <= FRAMES; i++) {
		for (const [id, now] of Object.entries(frames[i].cursors)) {
			const before = frames[i - 1].cursors[id]
			if (!before) continue
			const v = Math.hypot(now.x - before.x, now.y - before.y)
			// The pen draws while a line grows: in this frame, or in the one before it that the line was closed in.
			const kind =
				penIds.includes(id) &&
				i >= penFrom &&
				i <= penTo + 1 &&
				(frames[i].drawing || frames[i - 1].drawing)
					? 'pen'
					: 'travel'
			if (v > best[kind].v) best[kind] = { v, id, second: i / FPS }
			if (id === trace && v > 20)
				console.log(`  ${id} frame ${i} (${(i / FPS).toFixed(2)} s) ${v.toFixed(1)} px ${kind}`)
			total += v
			// A move: a cursor that was at rest sets off. The pen's hops between contours are one stretch of work, not moves.
			const sets =
				v > 1 &&
				!moving[id] &&
				kind === 'travel' &&
				!(penIds.includes(id) && i >= penFrom && i <= penTo + 1)
			if (sets) moves++
			moving[id] = v > 1
		}
	}
	// A closed outline fills at once, as in tldraw, so an "o" is a disc until the pen reaches its counter: fine for as
	// long as a hand needs to get there, not after, and never when the sketch resolves.
	const since = {}
	let longest = 0
	let covered = 0
	frames.slice(0, FRAMES).forEach((f) => {
		for (const i of Object.keys(since)) if (!f.uncut.includes(Number(i))) delete since[i]
		for (const i of f.uncut) since[i] = (since[i] ?? 0) + 1
		const run = Math.max(0, ...Object.values(since))
		longest = Math.max(longest, run)
		if (f.uncut.length && (f.resolving || run > COVER_LIMIT)) covered++
	})
	const poster = frames[0].logo
	const held = frames
		.slice(0, FRAMES)
		.map(
			(f) =>
				!!poster &&
				!!f.logo &&
				Math.abs(f.logo.x - poster.x) < 1 &&
				Math.abs(f.logo.y - poster.y) < 1 &&
				Math.abs(f.logo.w - poster.w) < 1
		)
	const count = held.filter(Boolean).length
	const resetAt = held.indexOf(false)
	const backAt = held.lastIndexOf(false) + 1
	// One run across the seam: held from frame 0 to the reset and from the logo's return to the end.
	const oneRun = held.every((on, i) => on === (i < resetAt || i >= backAt))
	// The finished picture: frames whose page is frame 0's, shapes and camera, whatever the cursors do.
	const finished = frames.slice(0, FRAMES).filter((f) => f.page === frames[0].page).length / FPS
	const hold = {
		seconds: count / FPS,
		share: count / FRAMES,
		resetAt: resetAt / FPS,
		backAt: backAt / FPS,
		oneRun,
		finished,
	}

	// Cursors under tldraw's toolbar: the arrow, about 12 × 16 CSS px (18 × 24 export px) below right of the tip.
	const underToolbar = []
	if (toolbar)
		frames.slice(0, FRAMES).forEach((f, i) => {
			for (const [id, at] of Object.entries(f.cursors))
				if (
					at.x + 18 > toolbar.x &&
					at.x < toolbar.x + toolbar.w &&
					at.y + 24 > toolbar.y &&
					at.y < toolbar.y + toolbar.h
				)
					underToolbar.push({ id, second: i / FPS })
		})

	// Frame 0: who stands in the logo's clear space.
	const air = poster ? poster.h * 0.25 : 0
	const crowding = poster
		? Object.entries(frames[0].cursors)
				.filter(
					([, at]) =>
						at.x > poster.x - air &&
						at.x < poster.x + poster.w + air &&
						at.y > poster.y - air &&
						at.y < poster.y + poster.h + air
				)
				.map(([id]) => id)
		: []

	return {
		poster,
		travel: best.travel,
		pen: best.pen,
		total: Math.round(total),
		moves,
		hold,
		crowding,
		underToolbar,
		covered,
		coveredLongest: longest / FPS,
		unloaded,
		seam,
	}
}

/** One line of motion-check's report: a measurement with its scene, logo, format and speed, and its poster. */
export function formatMotion(row, poster) {
	const {
		scene,
		logo,
		format,
		speed,
		hold,
		crowding,
		underToolbar,
		covered,
		coveredLongest,
		unloaded,
		seam,
	} = row
	const show = (b) =>
		b.v ? `${b.v.toFixed(1).padStart(6)} px/frame (${b.id} at ${b.second.toFixed(2)} s)` : '     –'
	const holdText = poster
		? `hold ${hold.seconds.toFixed(2)} s (${Math.round(hold.share * 100)} %), gone ${hold.resetAt.toFixed(2)}–${hold.backAt.toFixed(2)} s${hold.oneRun ? '' : ' NOT ONE RUN'}, finished ${hold.finished.toFixed(2)} s`
		: 'frame 0 is not the finished logo'
	const crowdText = crowding.length ? `   IN CLEAR SPACE on frame 0: ${crowding.join(', ')}` : ''
	const toolbarText = underToolbar.length
		? `   UNDER THE TOOLBAR in ${underToolbar.length} frame(s), first ${underToolbar[0].id} at ${underToolbar[0].second.toFixed(2)} s`
		: ''
	const coverText = covered
		? `   FILL OVER A COUNTER in ${covered} frame(s), longest ${coveredLongest.toFixed(2)} s`
		: coveredLongest
			? `   counter covered ≤ ${coveredLongest.toFixed(2)} s`
			: ''
	const imageText = unloaded.length
		? `   IMAGE WITHOUT ITS PICTURE in ${unloaded.length} frame(s), first ${unloaded[0]}`
		: ''
	const seamText = seam ? `   SEAM: ${seam} px differ between the last frame and the first` : ''
	return `${scene.padEnd(9)} ${logo.padEnd(14)} ${format.padEnd(10)} ${speed.padEnd(7)} travel ${show(row.travel)}   pen ${show(row.pen)}   total ${String(row.total).padStart(6)} px, ${String(row.moves).padStart(2)} moves   ${holdText}${crowdText}${toolbarText}${coverText}${imageText}${seamText}`
}
