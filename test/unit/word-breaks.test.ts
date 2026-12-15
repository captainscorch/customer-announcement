import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { LogoTrace } from '../../src/engine/trace'

// Tesseract itself is replaced by a reading made up per test: what is under test is how `readLogo` turns words,
// letters and their confidences into word breaks, not how well Tesseract reads.
const reading = vi.hoisted(() => ({ lines: [] as unknown[] }))
vi.mock('tesseract.js', () => ({
  OEM: { LSTM_ONLY: 1 },
  createWorker: async () => ({
    recognize: async () => ({ data: { blocks: [{ paragraphs: [{ lines: reading.lines }] }] } }),
    terminate: async () => {},
  }),
}))

const { readLogo } = await import('../../src/lib/ocr')

// The logo is 96 px high, so `readLogo` reads it at scale 1 with its 24 px margin: x in the reading is x + 24 in trace
// pixels. The fixtures below give the trace's numbers and add the margin themselves.
const PAD = 24
const image = { width: 960, height: 96 } as HTMLCanvasElement
const trace = { width: 960, height: 96, contours: [], colors: [] } as LogoTrace

interface Letter {
  text: string
  confidence: number
  bbox: { x0: number; x1: number }
}

/** A word from x0 to x1 in trace pixels, its letters spread evenly over it, each read with `letters` confidence. */
function word(text: string, confidence: number, x0: number, x1: number, letters = 95) {
  const step = (x1 - x0) / text.length
  const symbols: Letter[] = [...text].map((ch, i) => ({ text: ch, confidence: letters, bbox: { x0: PAD + x0 + i * step, x1: PAD + x0 + (i + 1) * step - 2 } }))
  return { text, confidence, bbox: { x0: PAD + x0, x1: PAD + x1 }, symbols }
}
const line = (...words: ReturnType<typeof word>[]) => ({ words })

beforeEach(() => {
  // `readLogo` draws the logo on a canvas before it hands it over; Node has none, and the fake Tesseract ignores it.
  vi.stubGlobal('document', {
    createElement: () => ({
      getContext: () => ({
        drawImage() {},
        getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      }),
    }),
  })
})
afterEach(() => vi.unstubAllGlobals())

const breaksOf = async (...lines: ReturnType<typeof line>[]) => {
  reading.lines = lines
  return (await readLogo(image, trace)).breaks
}

describe('word spaces', () => {
  test('a space between two words read with confidence becomes a break, in trace pixels', async () => {
    expect(await breaksOf(line(word('Walter', 90, 0, 300), word('Moore', 90, 340, 600)))).toEqual([{ x: 320, from: 300, to: 340, kind: 'space' }])
  })

  test('a line with any word under confidence 60 gives no breaks at all', async () => {
    expect(await breaksOf(line(word('Mock', 90, 0, 200), word('BabaHk', 59, 240, 500)))).toEqual([])
  })

  test('a word read at exactly 60 still counts', async () => {
    expect(await breaksOf(line(word('Walter', 60, 0, 300), word('Moore', 60, 340, 600)))).toHaveLength(1)
  })

  test('only the uncertain line is dropped, not the others', async () => {
    const breaks = await breaksOf(line(word('Mock', 90, 0, 200), word('Baba', 30, 240, 500)), line(word('Walter', 90, 0, 300), word('Moore', 90, 340, 600)))
    expect(breaks.map((b) => b.x)).toEqual([320])
  })

  test('a word without letters neither vetoes the line nor makes a break of its own', async () => {
    const breaks = await breaksOf(line(word('Black', 90, 0, 200), word('&', 10, 220, 240), word('Decker', 90, 260, 500)))
    expect(breaks).toEqual([{ x: 230, from: 200, to: 260, kind: 'space' }])
  })

  test('overlapping words give no space', async () => {
    expect(await breaksOf(line(word('Luma', 90, 0, 200), word('AI', 90, 190, 300)))).toEqual([])
  })
})

describe('case changes', () => {
  test('a lower case letter followed by an upper case one is a break (Black · Rock)', async () => {
    const [cut] = await breaksOf(line(word('BlackRock', 95, 0, 900)))
    // Letters are 100 px apart with a 2 px gap: "k" ends at 498, "R" starts at 500.
    expect(cut).toEqual({ x: 499, from: 498, to: 500, kind: 'case' })
  })

  test('needs the word read with confidence 80 or more', async () => {
    expect(await breaksOf(line(word('BlackRock', 79, 0, 900)))).toEqual([])
    expect(await breaksOf(line(word('BlackRock', 80, 0, 900)))).toHaveLength(1)
  })

  test('needs both letters read with confidence 60 or more', async () => {
    expect(await breaksOf(line(word('BlackRock', 95, 0, 900, 59)))).toEqual([])
  })

  test('an upper case letter followed by a lower case one is no break', async () => {
    expect(await breaksOf(line(word('Google', 95, 0, 600)))).toEqual([])
  })

  test('reads case in any Latin script, not only ASCII', async () => {
    expect(await breaksOf(line(word('éÉ', 95, 0, 200)))).toHaveLength(1)
  })
})

test('reports every word with its confidence rounded', async () => {
  reading.lines = [line(word('Walter', 89.6, 0, 300), word('Moore', 90.2, 340, 600))]
  expect((await readLogo(image, trace)).words).toEqual([
    { text: 'Walter', confidence: 90 },
    { text: 'Moore', confidence: 90 },
  ])
})
