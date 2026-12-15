// Frame 0 of an open harness page (`openHarness`), measured for how the people in it stand around the logo: every
// cursor and name tag against the logo's ink and its clear space, and against the caption, the badge, the license
// notice and the toolbar. Used by spacing-check.mjs and the end-to-end tests. Every number is in pixels of the export.

/** A logo's clear space as a share of its height, and never under 14 CSS px (`clearSpace` in src/engine/motion.ts). */
const CLEAR_SHARE = 0.25
const CLEAR_MIN = 14
/** Looks cramped under this many clear spaces, lost beyond this many. */
export const CRAMPED = 1.5
export const LOST = 6

/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/**
 * @typedef {object} Spacing
 * @property {number} scale Export pixels per CSS pixel of the stage.
 * @property {Box | null} logo The logo's ink, or null where frame 0 shows no whole logo.
 * @property {number} clear The clear space around the ink.
 * @property {{ id: string, name: string, box: Box, tag: Box | null, gap: number, ratio: number }[]} cursors
 * @property {Record<'caption' | 'badge' | 'license' | 'toolbar', Box | null>} chrome
 */

/**
 * Show frame 0 and measure it.
 *
 * @param {import('puppeteer-core').Page} page
 * @param {string} scene
 * @returns {Promise<Spacing>}
 */
export async function measureSpacing(page, scene) {
  const raw = await page.evaluate(async (scene, CLEAR_SHARE, CLEAR_MIN) => {
    const { stage, posterT, logo: prepared } = window.__engine
    await stage.render(posterT)
    const { editor } = stage
    const container = editor.getContainer()
    // The stage is the element that holds the badge; the editor sits inside it.
    const frame = document.querySelector('.engine-mark').parentElement
    const f = frame.getBoundingClientRect()
    const scale = stage.canvas.width / f.width
    const rel = (r) => (r && r.width > 0 && r.height > 0 ? { x: (r.left - f.left) * scale, y: (r.top - f.top) * scale, w: r.width * scale, h: r.height * scale } : null)
    const visible = (el) => !!el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden'

    const share = stage.logoBox()
    let logo = null
    let height = 0
    if (share && prepared) {
      const box = { x: share.x * stage.canvas.width, y: share.y * stage.canvas.height, w: share.w * stage.canvas.width, h: share.h * stage.canvas.height }
      height = box.h / scale
      // The image is the trimmed picture; its ink is what the trace found, which may stop short of the picture's edge.
      let x0 = Infinity
      let y0 = Infinity
      let x1 = -Infinity
      let y1 = -Infinity
      for (const contour of prepared.trace.contours) {
        if (contour.parent >= 0) continue
        for (const p of contour.points) {
          x0 = Math.min(x0, p.x)
          y0 = Math.min(y0, p.y)
          x1 = Math.max(x1, p.x)
          y1 = Math.max(y1, p.y)
        }
      }
      const kx = box.w / prepared.trace.width
      const ky = box.h / prepared.trace.height
      logo = Number.isFinite(x0) ? { x: box.x + x0 * kx, y: box.y + y0 * ky, w: (x1 - x0) * kx, h: (y1 - y0) * ky } : box
    }

    const cursors = []
    const c = container.getBoundingClientRect()
    const names = new Map(editor.store.allRecords().filter((r) => r.typeName === 'instance_presence').map((r) => [r.id.replace('instance_presence:', ''), r]))
    for (const item of container.querySelectorAll('.tl-collaborators__item')) {
      const at = item.getBoundingClientRect()
      const tip = { x: (at.left - f.left) * scale, y: (at.top - f.top) * scale }
      if (tip.x < 0 || tip.y < 0 || tip.x > stage.canvas.width || tip.y > stage.canvas.height) continue
      const tag = item.querySelector('.tl-nametag')
      // tldraw's arrow is about 12 × 16 CSS px from its tip; its element is far larger.
      const box = { x: tip.x, y: tip.y, w: 12 * scale, h: 16 * scale }
      let id = '?'
      let best = Infinity
      for (const [key, record] of names) {
        const p = editor.pageToViewport(record.cursor)
        const d = Math.hypot(p.x - (at.left - c.left), p.y - (at.top - c.top))
        if (d < best) [best, id] = [d, key]
      }
      cursors.push({ id, name: names.get(id)?.userName ?? '', box, tag: visible(tag) ? rel(tag.getBoundingClientRect()) : null })
    }
    // Sketch draws the viewer's own pointer: a crosshair or an arrow at the pointer, not an element of tldraw's.
    if (scene === 'sketch' && editor.store.get('pointer:pointer')) {
      const p = editor.pageToViewport(editor.store.get('pointer:pointer'))
      const tip = { x: (c.left - f.left + p.x) * scale, y: (c.top - f.top + p.y) * scale }
      if (tip.x >= 0 && tip.y >= 0 && tip.x <= stage.canvas.width && tip.y <= stage.canvas.height) cursors.push({ id: 'pointer', name: '', box: { x: tip.x - 11 * scale, y: tip.y - 11 * scale, w: 23 * scale, h: 27 * scale }, tag: null })
    }

    const caption = [...container.querySelectorAll('.tl-shape[data-shape-id*="caption"]')].map((el) => rel(el.getBoundingClientRect())).find(Boolean) ?? null
    const mark = document.querySelector('.engine-mark')
    const notice = container.querySelector('.tl-watermark_SEE-LICENSE, [data-testid="tl-watermark-licensed"]')
    const toolbar = container.querySelector('.tlui-main-toolbar__tools')
    return {
      scale,
      logo,
      clear: Math.max(CLEAR_MIN, height * CLEAR_SHARE) * scale,
      cursors,
      chrome: {
        caption,
        badge: visible(mark) ? rel(mark.getBoundingClientRect()) : null,
        license: visible(notice) ? rel(notice.getBoundingClientRect()) : null,
        toolbar: visible(toolbar) ? rel(toolbar.getBoundingClientRect()) : null,
      },
    }
  }, scene, CLEAR_SHARE, CLEAR_MIN)
  for (const cursor of raw.cursors) {
    const parts = [cursor.box, cursor.tag].filter(Boolean)
    cursor.gap = raw.logo ? Math.min(...parts.map((part) => gapBetween(part, raw.logo))) : Infinity
    cursor.ratio = cursor.gap / raw.clear
  }
  return raw
}

/** The empty space between two boxes; 0 where they touch or overlap. */
export function gapBetween(a, b) {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w))
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h))
  return Math.hypot(dx, dy)
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * What is wrong with a frame, worst first: `inside` (a cursor or tag in the clear space), `overlap` (a cursor or tag on
 * the caption, badge, license notice or toolbar), `cramped` (under 1.5 clear spaces), `lost` (over 6).
 *
 * @param {Spacing} spacing
 */
export function spacingFlags(spacing) {
  const flags = []
  for (const cursor of spacing.cursors) {
    const label = cursor.name || cursor.id
    if (cursor.ratio < 1) flags.push({ kind: 'inside', text: `${label} ${cursor.ratio.toFixed(2)}×` })
    else if (cursor.ratio < CRAMPED) flags.push({ kind: 'cramped', text: `${label} ${cursor.ratio.toFixed(2)}×` })
    else if (cursor.ratio > LOST && Number.isFinite(cursor.ratio)) flags.push({ kind: 'lost', text: `${label} ${cursor.ratio.toFixed(1)}×` })
    for (const [what, box] of Object.entries(spacing.chrome)) {
      if (box && [cursor.box, cursor.tag].some((part) => part && overlaps(part, box))) flags.push({ kind: 'overlap', text: `${label} on ${what}` })
    }
  }
  const order = { inside: 0, overlap: 1, cramped: 2, lost: 3 }
  return flags.sort((a, b) => order[a.kind] - order[b.kind])
}

/**
 * Frame 0 as a PNG data URL, `width` pixels wide, with the measurements drawn on it: the ink in blue, its clear space
 * dashed, every cursor and tag in green, orange where cramped or lost, red where inside the clear space.
 *
 * @param {import('puppeteer-core').Page} page
 * @param {Spacing} spacing
 */
export function annotatedStill(page, spacing, width = 640) {
  return page.evaluate(
    (spacing, width, CRAMPED, LOST) => {
      const source = window.__engine.stage.canvas
      const k = width / source.width
      const out = document.createElement('canvas')
      out.width = width
      out.height = Math.round(source.height * k)
      const ctx = out.getContext('2d')
      ctx.drawImage(source, 0, 0, out.width, out.height)
      const rect = (b, colour, dash = []) => {
        ctx.setLineDash(dash)
        ctx.strokeStyle = colour
        ctx.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k)
      }
      ctx.lineWidth = 1.5
      if (spacing.logo) {
        const { logo, clear } = spacing
        rect(logo, '#2f6fed')
        rect({ x: logo.x - clear, y: logo.y - clear, w: logo.w + 2 * clear, h: logo.h + 2 * clear }, '#2f6fed', [4, 3])
      }
      for (const cursor of spacing.cursors) {
        const colour = cursor.ratio < 1 ? '#e5252a' : cursor.ratio < CRAMPED || cursor.ratio > LOST ? '#f08c00' : '#1a9e4b'
        rect(cursor.box, colour)
        if (cursor.tag) rect(cursor.tag, colour)
      }
      for (const box of Object.values(spacing.chrome)) if (box) rect(box, '#999999', [2, 2])
      return out.toDataURL('image/png')
    },
    spacing,
    width,
    CRAMPED,
    LOST,
  )
}
