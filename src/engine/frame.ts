import type { Editor } from 'tldraw'
import type { Margins } from './layout'
import { CLEAR_SHARE } from './motion'
import { NAME_TAG } from './nametag'

/** What a scene needs to know about the picture it composes into, in CSS pixels. */
export interface Frame {
	width: number
	height: number
	/** Export pixels per CSS pixel, for a scene that paints a bitmap of its own. */
	pixelRatio: number
	/** Where what must be seen goes: what the safe zone and tldraw's UI leave free. */
	safe: { x: number; y: number; w: number; h: number }
	/** The safe zone as margins: equal on every side, more at the top and bottom of 9:16. */
	inset: Margins
	/** The badge and the license notice, which lie over the canvas: scenes keep content out from under them. */
	reserved: { x: number; y: number; w: number; h: number }[]
	/** tldraw's toolbar, or null; interface, so it stays put whatever the canvas does. */
	toolbar: { x: number; y: number; w: number; h: number } | null
}

const NO_INSET: Margins = { top: 0, right: 0, bottom: 0, left: 0 }

const frames = new WeakMap<Editor, Frame>()

/** Set by the stage once tldraw's UI is laid out. */
export function setFrame(editor: Editor, frame: Frame) {
	frames.set(editor, frame)
}

export function getFrame(editor: Editor): Frame {
	const known = frames.get(editor)
	if (known) return known
	const { w, h } = editor.getViewportScreenBounds()
	return {
		width: w,
		height: h,
		pixelRatio: 1,
		safe: { x: 0, y: 0, w, h },
		inset: NO_INSET,
		reserved: [],
		toolbar: null,
	}
}

/** Whether a box, `pad` CSS pixels around it included, stays off the badge and the license notice. */
export function offReserved(
	frame: Pick<Frame, 'reserved'>,
	box: { x: number; y: number; w: number; h: number },
	pad = 6
): boolean {
	return frame.reserved.every(
		(r) =>
			box.x + box.w < r.x - pad ||
			box.x > r.x + r.w + pad ||
			box.y + box.h < r.y - pad ||
			box.y > r.y + r.h + pad
	)
}

/**
 * Measure where tldraw put its UI, with the draw tool active so a style panel shows.
 *
 * @param pixelRatio Export pixels per CSS pixel of the stage.
 * @param inset The safe zone's margins in CSS pixels.
 * @param reserved Where the stage's badge stands, if it shows one. The license notice is measured here.
 */
export function measureFrame(
	editor: Editor,
	pixelRatio: number,
	inset: Margins = NO_INSET,
	reserved: Frame['reserved'] = []
): Frame {
	const container = editor.getContainer()
	const box = container.getBoundingClientRect()
	const width = container.offsetWidth
	const height = container.offsetHeight
	const k = box.width ? width / box.width : 1
	// Canvas may have the interface tilted (`canvas-plane.ts`); it is measured flat.
	const tilted = container.style.getPropertyValue('--canvas-ui')
	if (tilted) container.style.setProperty('--canvas-ui', 'none')
	const rectOf = (selector: string) => {
		const el = container.querySelector(selector)
		if (!el) return null
		const r = el.getBoundingClientRect()
		if (!r.width || !r.height) return null
		return {
			left: (r.left - box.left) * k,
			top: (r.top - box.top) * k,
			right: (r.right - box.left) * k,
			bottom: (r.bottom - box.top) * k,
		}
	}

	const margin = 16
	let top = Math.max(margin, inset.top)
	let bottom = Math.min(height - margin, height - inset.bottom)
	let right = width - Math.max(margin, inset.left, inset.right)

	const menu = rectOf('.tlui-menu-zone')
	if (menu) top = Math.max(top, menu.bottom + margin)
	const toolbar = rectOf('.tlui-main-toolbar')
	if (toolbar) bottom = Math.min(bottom, toolbar.top - margin)
	const panel = rectOf('.tlui-style-panel__wrapper')
	// Only a panel docked to the right edge takes width; on small layouts it is a popover.
	if (panel && panel.right > width - 24 && panel.bottom - panel.top > 80)
		right = Math.min(right, panel.left - margin)

	// tldraw's small layouts keep an empty sliver of the license notice at the edge.
	const notices = ['.tl-watermark_SEE-LICENSE', '[data-testid="tl-watermark-licensed"]']
		.map(rectOf)
		.flatMap((r) =>
			r && r.right - r.left > 16 && r.bottom - r.top > 16
				? [{ x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top }]
				: []
		)

	// The row of tools itself, without the room tldraw's layout keeps around it.
	const tools = rectOf('.tlui-main-toolbar__tools')

	if (tilted) container.style.setProperty('--canvas-ui', tilted)

	// Keep the logo centered: what the panel takes on the right stays free on the left.
	const side = width - right
	return {
		width,
		height,
		pixelRatio,
		inset,
		reserved: [...reserved, ...notices],
		toolbar: tools && {
			x: tools.left,
			y: tools.top,
			w: tools.right - tools.left,
			h: tools.bottom - tools.top,
		},
		safe: { x: side, y: top, w: Math.max(1, width - side * 2), h: Math.max(1, bottom - top) },
	}
}

/** At scale 1 the logo covers the area of a square with this share of the frame's short side. */
const LOGO_SIDE = 0.45

/** A full-screen vertical picture: 9:16. */
export const isTall = (frame: Pick<Frame, 'width' | 'height'>) => frame.height / frame.width > 1.6
/** The most of the free width and height a logo takes, however far it is scaled up. */
const LOGO_MAX = { w: 0.9, h: 0.7 }
/** The same for 9:16, whose free width is the safe zone itself: wider would touch the crop lines. */
const LOGO_MAX_TALL = { w: 0.85, h: 0.7 }
/** What a resting cursor needs outside the clear space: the longest tag's width beside, arrow and tag's height above or below. */
const REST = {
	beside: NAME_TAG.left + NAME_TAG.maxWidth + 4,
	below: NAME_TAG.top + NAME_TAG.height + 8,
}

/**
 * How large the logo stands in a frame. Sized by area, so a wordmark and a square mark weigh the same (a 3:1 to 4:1
 * wordmark takes 44 to 50 % of a 16:9 width, a square mark 45 % of its height), within what tldraw's UI leaves free.
 * 9:16 has 1.78 times the area its short side stands for, so there the logo is a third larger per side, up to 85 % of
 * the safe width.
 *
 * It grows only while its clear space and a resting cursor with tag still fit above and below (or beside, for a
 * tall mark). A square mark hits that at 45 % of the width in 9:16, 43.5 % in 1:1 (the setting stops at 97 %) and
 * 60 % in 4:5 (134 %); 16:9 and 4:3 hit the height share first.
 *
 * @param scale The user's size setting, 0.6 to 1.4.
 * @param reserve Height kept free under the logo, for a caption.
 */
export function logoSize(
	frame: Frame,
	logo: { width: number; height: number },
	scale: number,
	reserve = 0
): { w: number; h: number } {
	const aspect = logo.width / logo.height
	const tall = isTall(frame)
	const side =
		LOGO_SIDE *
		Math.min(frame.width, frame.height) *
		(tall ? Math.sqrt(frame.height / frame.width) : 1) *
		scale
	const h = side / Math.sqrt(aspect)
	const w = h * aspect
	const max = tall ? LOGO_MAX_TALL : LOGO_MAX
	const fit = Math.min(1, (frame.safe.w * max.w) / w, (frame.safe.h * max.h - reserve) / h)
	// The height at which the clear space, a quarter of it, and a resting cursor fit above and below, or left and right.
	const stacked = (frame.safe.h - reserve - 2 * REST.below) / (1 + 2 * CLEAR_SHARE)
	const flanked = (frame.safe.w / 2 - REST.beside) / (aspect / 2 + CLEAR_SHARE)
	const roomy = Math.min(h * fit, Math.max(1, stacked, flanked))
	// The setting where the caps take over, for the size control: only the uncapped height grows with the setting.
	const capped = Math.min(
		(frame.safe.w * max.w) / aspect,
		frame.safe.h * max.h - reserve,
		Math.max(1, stacked, flanked)
	)
	scaleLimits.set(frame, (capped / h) * scale)
	return { w: roomy * aspect, h: roomy }
}

const scaleLimits = new WeakMap<Frame, number>()

/** The largest size setting that still grows the logo here, from the scene's last layout; undefined before one. */
export function logoScaleLimit(frame: Frame): number | undefined {
	return scaleLimits.get(frame)
}
