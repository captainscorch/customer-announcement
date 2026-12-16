import {
	AssetRecordType,
	toRichText,
	createShapeId,
	type Editor,
	type TLArrowBinding,
	type TLAssetId,
	type TLShapePartial,
} from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import tldrawLogoSvg from '../assets/tldraw-logo.svg?raw'
import { type CaptionBox } from '../caption'
import { logoSize, type Frame } from '../frame'
import { distance } from '../motion'
import { orderKey } from '../store'
import type { Pt } from '../trace'
import { captionRoom, type Box } from './placing'

/**
 * Connect's lockup: where the customer's logo, the arrow, "builds with" and tldraw's logo stand, and the shapes they
 * are made of (the scene itself is `connect.ts`).
 *
 * The arrow's start is not bound: it is drawn from the canvas just off the logo, as the arrow tool does for a drag
 * that starts outside a shape, so its gap is measured to the logo's outline, not its box, and is the same for every
 * logo. The end is bound, and the pointer binds it at the very point tldraw then draws it to, so the end never
 * jumps. tldraw's logo moves only while the arrow is gone, so no bound arrow ever bends.
 */

/**
 * Seconds by speed setting. Second 0 is the finished lockup; `reset` is when the first cursor sets off and `holdFrom`
 * when the label is written, so it stands 2.6, 2.3 and 2.0 s across the seam; a logo that needs the time takes some
 * of that (`extra` in `planOf`). The label is typed as the arrow lands and the arrow sets off as the logo resolves:
 * what that saves is the pens'.
 */
export const BEATS: Record<Settings['speed'], { reset: number; holdFrom: number }> = {
	calm: { reset: 1.2, holdFrom: 6.6 },
	normal: { reset: 1, holdFrom: 6.7 },
	lively: { reset: 0.85, holdFrom: 6.85 },
}
export const LABEL = 'builds with'
/** Keys per second on the arrow's label. */
export const RATE = 11
/** tldraw's logo is this many times as wide as it is high (6530 by 1601). */
const MARK_RATIO = 6530 / 1601
/** Its height, in CSS px of the stage: about a third of the customer's logo's area, within these bounds. */
const MARK_HEIGHT = { share: 0.3, min: 30, max: 44 }
/**
 * The lane between the logos, top to bottom: `GAP`, a short arrow, "builds with" below its tip, tldraw's logo. The
 * font's box has air above its letters, so the smaller gap above the label reads as even.
 */
const DOWN = { arrow: 56, toLabel: 8, label: 34, toMark: 14 }
/** The label's width: wide enough for "builds with" in tldraw's hand-drawn font at size m, centred in it. */
const LABEL_W = 200
/** Where tldraw ends a bound arrow: 10 px off the shape (`BOUND_ARROW_OFFSET`) plus half the stroke (size m, 3.5 × 2 px). The start keeps the same gap to the logo's outline. */
const GAP = 10 + 3.5
const LANE = { down: GAP + DOWN.arrow + DOWN.toLabel + DOWN.label + DOWN.toMark }
/** tldraw snaps a dragged shape within this many screen px of a line (`SnapManager.getSnapThreshold`, 8 / zoom). */
export const SNAP = 8
/** The arrow tool makes an arrow once the pointer has moved this far from where it went down. */
export const MIN_DRAG = 12

export const MARK_ID = createShapeId('connect-mark')
export const ARROW_ID = createShapeId('connect-arrow')
export const LABEL_ID = createShapeId('connect-label')
export const CAPTION_ID = createShapeId('caption')
export const TEAM = ['connect-1', 'connect-2', 'connect-3']

/** tldraw's logo in ink, and in white for the dark canvas. */
const markSvg = tldrawLogoSvg.slice(tldrawLogoSvg.indexOf('<svg'))
const MARK_SRC = {
	light: `data:image/svg+xml;base64,${btoa(markSvg)}`,
	dark: `data:image/svg+xml;base64,${btoa(markSvg.replaceAll('fill="black"', 'fill="white"'))}`,
}
const MARK_ASSET = {
	light: 'asset:tldraw-logo' as TLAssetId,
	dark: 'asset:tldraw-logo-dark' as TLAssetId,
}

// ─────────────────────────── Layout ───────────────────────────

export interface Layout {
	logo: Box
	/** tldraw's logo, centred below the customer's. */
	mark: Box
	/** "builds with", centred between the arrow's tip and tldraw's logo. */
	label: Box
	/** Where the arrow ends: above the label, on the lockup's middle. */
	arrowEnd: Pt
	caption: CaptionBox | null
	/** Always true: tldraw's logo sits below the customer's, for every logo and format. */
	upright: boolean
	/** Lower edge of everything. */
	bottom: number
}

/** The stack, centred in the safe zone for every logo and format: the customer's logo as large as in the other scenes where the frame has room, smaller where the stack needs it. */
export function layoutOf(frame: Frame, logo: PreparedLogo, settings: Settings): Layout {
	const { safe } = frame
	const room = captionRoom(frame, settings)
	const below = room.gap + room.height
	const wish = logoSize(frame, logo, settings.logoScale, below)
	// tldraw's logo is sized to the customer's as it would be shown at full size, so the two keep their balance.
	const markH = Math.round(
		Math.min(
			MARK_HEIGHT.max,
			Math.max(MARK_HEIGHT.min, Math.sqrt((MARK_HEIGHT.share * wish.w * wish.h) / MARK_RATIO))
		)
	)
	const markW = Math.round(markH * MARK_RATIO)
	const k = Math.max(
		0.1,
		Math.min(1, safe.w / wish.w, (safe.h - below - LANE.down - markH) / wish.h)
	)
	const w = Math.round(wish.w * k)
	const h = Math.round(wish.h * k)
	const middle = Math.round(frame.width / 2)
	const captionWidth = Math.min(frame.width - 48, 560)

	const top = Math.round(safe.y + (safe.h - below - h - LANE.down - markH) / 2)
	const labelY = Math.round(top + h + GAP + DOWN.arrow + DOWN.toLabel)
	const mark = {
		x: Math.round(middle - markW / 2),
		y: top + h + Math.round(LANE.down),
		w: markW,
		h: markH,
	}
	return {
		logo: { x: Math.round(middle - w / 2), y: top, w, h },
		mark,
		label: { x: Math.round(middle - LABEL_W / 2), y: labelY, w: LABEL_W, h: DOWN.label },
		arrowEnd: { x: middle, y: labelY - DOWN.toLabel },
		caption: room.height
			? {
					x: Math.round(middle - captionWidth / 2),
					y: Math.round(mark.y + mark.h + room.gap),
					w: captionWidth,
					size: room.size,
				}
			: null,
		upright: true,
		bottom: mark.y + mark.h + below,
	}
}

/** "builds with" as text, as tldraw's text tool writes it: hand-drawn font, size m, centred in its box. */
export function labelShape(box: Box, text: string): TLShapePartial {
	return {
		id: LABEL_ID,
		type: 'text',
		x: box.x,
		y: box.y,
		index: orderKey(3),
		props: {
			color: 'black',
			size: 'm',
			font: 'draw',
			textAlign: 'middle',
			w: box.w,
			richText: toRichText(text),
			scale: 1,
			autoSize: false,
		},
	} as TLShapePartial
}

export const middleOf = (box: Box): Pt => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
export const between = (a: Pt, b: Pt): Box => ({
	x: Math.min(a.x, b.x),
	y: Math.min(a.y, b.y),
	w: Math.abs(b.x - a.x),
	h: Math.abs(b.y - a.y),
})
export const toward = (a: Pt, b: Pt, d: number): Pt => {
	const l = distance(a, b) || 1
	return { x: a.x + ((b.x - a.x) * d) / l, y: a.y + ((b.y - a.y) * d) / l }
}

/** Where the arrow starts: on the way from the customer's logo to tldraw's, `GAP` off the traced outline, so a mark with empty corners gets the arrow as close as a word that fills its box. */
export function startOf(logo: PreparedLogo, box: Box, target: Pt): Pt {
	const { trace } = logo
	const k = box.w / trace.width
	const points: Pt[] = []
	for (const contour of trace.contours) {
		if (contour.depth !== 0) continue
		const step = Math.max(1, Math.floor(contour.points.length / 400))
		for (let i = 0; i < contour.points.length; i += step)
			points.push({ x: box.x + contour.points[i].x * k, y: box.y + contour.points[i].y * k })
	}
	const from = middleOf(box)
	const far = Math.hypot(box.w, box.h) / 2 + GAP + 2
	// Only the outline near the way can be too close to a point on it; a logo of thousands of shapes has a lot elsewhere.
	const end = toward(from, target, far)
	const near = points.filter((q) => segmentDistance(q, from, end) < GAP + 1)
	const clear = (p: Pt) => near.every((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 >= GAP * GAP)
	// From outside the box inwards, a pixel at a time, to the last point that is still clear of the outline.
	let d = far
	while (d > 0 && clear(toward(from, target, d - 1))) d -= 1
	return toward(from, target, Math.min(d, distance(from, target) - 40))
}

function segmentDistance(p: Pt, a: Pt, b: Pt): number {
	const dx = b.x - a.x
	const dy = b.y - a.y
	const k =
		dx || dy
			? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)))
			: 0
	return Math.hypot(p.x - a.x - dx * k, p.y - a.y - dy * k)
}

// ─────────────────────────── Shapes ───────────────────────────

export function markShape(editor: Editor, box: Box, theme: 'light' | 'dark'): TLShapePartial {
	const id = MARK_ASSET[theme]
	if (!editor.getAsset(id)) {
		editor.createAssets([
			AssetRecordType.create({
				id,
				type: 'image',
				props: {
					name: 'tldraw',
					src: MARK_SRC[theme],
					w: 6530,
					h: 1601,
					mimeType: 'image/svg+xml',
					isAnimated: false,
				},
			}),
		])
	}
	return {
		id: MARK_ID,
		type: 'image',
		x: box.x,
		y: box.y,
		index: orderKey(1),
		opacity: 1,
		props: {
			w: box.w,
			h: box.h,
			assetId: id,
			playing: true,
			url: '',
			crop: null,
			flipX: false,
			flipY: false,
			altText: 'tldraw',
		},
	} as TLShapePartial
}

/** The arrow from `start` to `tip`, above both logos as tldraw puts a bound arrow. It ends free, where tldraw would end one bound to the logo, and `tip` is that point. */
export function arrowShape(start: Pt, tip: Pt, label: string): TLShapePartial {
	const x = Math.round(start.x * 10) / 10
	const y = Math.round(start.y * 10) / 10
	return {
		id: ARROW_ID,
		type: 'arrow',
		x,
		y,
		index: orderKey(3),
		props: {
			kind: 'arc',
			color: 'black',
			labelColor: 'black',
			fill: 'none',
			dash: 'draw',
			size: 'm',
			arrowheadStart: 'none',
			arrowheadEnd: 'arrow',
			font: 'draw',
			start: { x: 0, y: 0 },
			end: { x: Math.round((tip.x - x) * 10) / 10, y: Math.round((tip.y - y) * 10) / 10 },
			bend: 0,
			richText: toRichText(label),
			labelPosition: 0.5,
			scale: 1,
			elbowMidPoint: 0.5,
		},
	} as TLShapePartial
}

/** The arrow's end binding as the arrow tool makes it: to the middle of tldraw's logo, so the arrow ends at its edge. `create` adds or removes it. */
export function setBindings(editor: Editor, bound: boolean, create: boolean) {
	if (!editor.getShape(ARROW_ID)) return
	const have = editor.getBindingsFromShape(ARROW_ID, 'arrow') as TLArrowBinding[]
	if (!create) {
		for (const binding of have)
			if (!bound || binding.props.terminal !== 'end' || binding.toId !== MARK_ID)
				editor.deleteBinding(binding)
		return
	}
	if (
		bound &&
		!have.some((binding) => binding.props.terminal === 'end' && binding.toId === MARK_ID)
	) {
		editor.createBinding({
			type: 'arrow',
			fromId: ARROW_ID,
			toId: MARK_ID,
			props: {
				terminal: 'end',
				normalizedAnchor: { x: 0.5, y: 0.5 },
				isExact: false,
				isPrecise: false,
				snap: 'none',
			},
		})
	}
}
