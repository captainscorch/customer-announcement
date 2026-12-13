// Writes the edge-case logos next to this file: node test/fixtures/logos/make.mjs
//
// Every mark here is made up for the test: plain geometry, no company's logo. Each file is one way
// an upload can be awkward; what the engine does with each is written down in docs/decisions-motion.md.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
const write = (name, content) => fs.writeFileSync(path.join(dir, name), content)
const svg = (w, h, body, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"${attrs}>\n${body}\n</svg>\n`

// ── PNG: an RGBA picture from a function of the pixel, 3 × 3 samples each ──
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (buffer) => {
  let c = 0xffffffff
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const head = Buffer.alloc(4)
  head.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc(body))
  return Buffer.concat([head, body, tail])
}
/** `paint(x, y)` returns [r, g, b, a] with a from 0 to 1, or null for nothing. `background` is null for transparent. */
function png(width, height, paint, background) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < 3; sy++) {
        for (let sx = 0; sx < 3; sx++) {
          const colour = paint(x + (sx + 0.5) / 3, y + (sy + 0.5) / 3) ?? (background ? [...background, 1] : null)
          if (!colour) continue
          r += colour[0] * colour[3]
          g += colour[1] * colour[3]
          b += colour[2] * colour[3]
          a += colour[3]
        }
      }
      const at = y * (width * 4 + 1) + 1 + x * 4
      if (a > 0) {
        raw[at] = Math.round(r / a)
        raw[at + 1] = Math.round(g / a)
        raw[at + 2] = Math.round(b / a)
        raw[at + 3] = Math.round((a / 9) * 255)
      }
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
/** A ring and three bars, in a box of `w` × `h` with `pad` around it. */
const mark = (w, h, pad, colour) => (x, y) => {
  const size = h - pad * 2
  const cx = pad + size / 2
  const cy = h / 2
  const d = Math.hypot(x - cx, y - cy)
  if (d <= size / 2 && d >= size * 0.28) return [...colour, 1]
  const left = pad + size * 1.25
  const bar = size / 5
  for (let i = 0; i < 3; i++) {
    const top = pad + i * bar * 2
    const right = left + (w - pad - left) * [1, 0.72, 0.45][i]
    if (x >= left && x <= right && y >= top && y <= top + bar) return [...colour, 1]
  }
  return null
}

// 1 Very wide wordmark, 16 : 1.
const glyphs = []
for (let i = 0; i < 14; i++) {
  const x = 10 + i * 114
  const kind = i % 4
  if (kind === 0) glyphs.push(`<path fill-rule="evenodd" d="M${x} 10h90v100h-90z M${x + 24} 34h42v52h-42z"/>`)
  else if (kind === 1) glyphs.push(`<path d="M${x} 110 L${x + 45} 10 L${x + 90} 110 h-26 L${x + 45} 62 L${x + 26} 110z"/>`)
  else if (kind === 2) glyphs.push(`<path fill-rule="evenodd" d="M${x + 45} 10a50 50 0 1 0 0.01 0z M${x + 45} 36a24 24 0 1 1 -0.01 0z"/>`)
  else glyphs.push(`<path d="M${x} 10h26v74h64v26h-90z"/>`)
}
write('wide-wordmark.svg', svg(1600, 120, `<g fill="#14213D">\n${glyphs.join('\n')}\n</g>`))

// 2 Very tall mark, 1 : 7.5.
write(
  'tall-mark.svg',
  svg(
    120,
    900,
    `<g fill="#0B6E4F">
<path fill-rule="evenodd" d="M60 10a50 50 0 1 0 0.01 0z M60 34a26 26 0 1 1 -0.01 0z"/>
<path d="M10 140h100v100h-100z"/>
<path d="M60 270 L110 370 H10z"/>
<path fill-rule="evenodd" d="M10 400h100v140h-100z M36 426h48v88h-48z"/>
<path d="M10 570h100v30h-100z M10 620h100v30h-100z M10 670h100v30h-100z"/>
<path d="M60 730 L110 810 L60 890 L10 810z"/>
</g>`,
  ),
)

// 3 Tiny square icon, 16 px.
write('tiny-icon.svg', svg(16, 16, `<path fill="#E4572E" fill-rule="evenodd" d="M3 0h10a3 3 0 0 1 3 3v10a3 3 0 0 1 -3 3h-10a3 3 0 0 1 -3 -3v-10a3 3 0 0 1 3 -3z M8 4a4 4 0 1 0 0.01 0z"/>`))

// 4 White logo on transparency.
write(
  'white-on-transparent.svg',
  svg(
    520,
    160,
    `<g fill="#FFFFFF">
<path fill-rule="evenodd" d="M80 10a70 70 0 1 0 0.01 0z M80 44a36 36 0 1 1 -0.01 0z"/>
<path d="M190 20h320v32h-320z M190 64h230v32h-230z M190 108h140v32h-140z"/>
</g>`,
  ),
)

// 5 Opaque white background, 6 opaque coloured background, 14 low resolution.
write('white-background.png', png(800, 400, mark(800, 400, 90, [20, 33, 61]), [255, 255, 255]))
write('coloured-background.png', png(800, 400, mark(800, 400, 90, [255, 255, 255]), [47, 91, 234]))
write('low-res.png', png(200, 80, mark(200, 80, 8, [20, 33, 61]), null))

// 7 Gradient fills.
write(
  'gradient-fill.svg',
  svg(
    480,
    200,
    `<defs>
<linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF7A18"/><stop offset="1" stop-color="#AF002D"/></linearGradient>
<radialGradient id="b" cx="0.35" cy="0.35" r="0.8"><stop offset="0" stop-color="#7CE0F9"/><stop offset="1" stop-color="#2540D9"/></radialGradient>
<linearGradient id="c" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2540D9"/><stop offset="1" stop-color="#FF7A18"/></linearGradient>
</defs>
<path fill="url(#a)" d="M20 180 L100 20 L180 180z"/>
<circle fill="url(#b)" cx="270" cy="100" r="80"/>
<path fill="url(#c)" d="M370 20h90v160h-90z"/>`,
  ),
)

// 8 Hairline strokes, no fill.
const rings = Array.from({ length: 6 }, (_, i) => `<circle cx="100" cy="100" r="${90 - i * 15}"/>`).join('\n')
const rays = Array.from({ length: 9 }, (_, i) => `<path d="M220 ${20 + i * 20} L${380 - i * 12} ${20 + i * 20}"/>`).join('\n')
write('hairline-strokes.svg', svg(400, 200, `<g fill="none" stroke="#14213D" stroke-width="0.5">\n${rings}\n${rays}\n</g>`))

// 9 Many colours: ten.
const colours = ['#E4572E', '#F3A712', '#A8C686', '#29335C', '#669BBC', '#9D4EDD', '#2A9D8F', '#D62828', '#6C584C', '#FF70A6']
write('many-colours.svg', svg(560, 200, colours.map((colour, i) => `<path fill="${colour}" d="M${10 + i * 55} ${180 - (i % 5) * 12} v${-(70 + ((i * 37) % 80))} a20 20 0 0 1 40 0 v${70 + ((i * 37) % 80)}z"/>`).join('\n')))

// 10 Nested holes: B, 8, O, and a ring in a ring with a dot.
write(
  'nested-holes.svg',
  svg(
    640,
    200,
    `<g fill="#14213D" fill-rule="evenodd">
<path d="M10 10h70a45 45 0 0 1 30 80a50 50 0 0 1 -30 100h-70z M40 36v40h36a20 20 0 0 0 0 -40z M40 104v58h40a29 29 0 0 0 0 -58z"/>
<path d="M210 10a48 48 0 0 1 28 87a54 54 0 1 1 -56 0a48 48 0 0 1 28 -87z M210 34a24 24 0 1 0 0.01 0z M210 112a28 28 0 1 0 0.01 0z"/>
<path d="M350 10a70 90 0 1 0 0.01 0z M350 40a40 60 0 1 1 -0.01 0z"/>
<path d="M540 10a90 90 0 1 0 0.01 0z M540 34a66 66 0 1 1 -0.01 0z"/>
<path d="M540 54a46 46 0 1 0 0.01 0z M540 76a24 24 0 1 1 -0.01 0z"/>
<circle cx="540" cy="100" r="12"/>
</g>`,
  ),
)

// 11 Live text, not outlined: what it looks like depends on the fonts of the machine that opens it.
write('live-text.svg', svg(560, 160, `<circle cx="70" cy="80" r="56" fill="#2540D9"/>\n<text x="150" y="112" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="92" fill="#14213D">Nordlicht</text>`))

// 12 An SVG that only wraps a raster image, plus one vector shape.
const inner = png(240, 240, (x, y) => {
  const d = Math.hypot(x - 120, y - 120)
  return d <= 110 && d >= 60 ? [228, 87, 46, 1] : d <= 34 ? [20, 33, 61, 1] : null
}, null)
write('embedded-raster.svg', svg(520, 240, `<image width="240" height="240" href="data:image/png;base64,${inner.toString('base64')}"/>\n<path fill="#14213D" d="M280 40h220v40h-220z M280 100h160v40h-160z M280 160h100v40h-100z"/>`))

// 13 Huge: over two thousand paths, as an exported illustration or a traced texture has.
const dots = []
for (let row = 0; row < 48; row++) {
  for (let col = 0; col < 64; col++) {
    const x = 10 + col * 15
    const y = 10 + row * 15
    if (((x - 485) / 470) ** 2 + ((y - 365) / 350) ** 2 > 1) continue
    dots.push(`<path fill="${colours[(row + col) % 3 === 0 ? 3 : 4]}" d="M${x} ${y + 5} l5 -5 l5 5 l-5 5z"/>`)
  }
}
write('huge-paths.svg', svg(980, 740, dots.join('\n')))
console.log(`wrote 14 fixtures, huge-paths.svg has ${dots.length} paths`)
