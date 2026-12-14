import { createWorker, OEM } from 'tesseract.js'
import type { LogoTrace, WordBreak } from '../engine/trace'

/**
 * Text recognition on a logo, to cut a wordmark where its words meet: BlackRock is Black · Rock, not
 * BlackRo · ck. Tesseract (WebAssembly, the English LSTM model) reads the logo's ink; where it is sure of
 * what it reads, the places between two words and between a lower case and an upper case letter become
 * `WordBreak`s on the trace. The cuts (`halves`, `cutLogo`) prefer a gap at such a place and fall back to
 * their own rules where there is none.
 *
 * Only ever loaded through `wordBreaks.ts`, with a dynamic import: this module and tesseract.js make a chunk
 * of their own, and the worker, the WebAssembly and the model (about 4 MB) are fetched from `/ocr/` (see
 * vite.config.ts) the first time a logo is read.
 */

/** A word read with less confidence than this (Tesseract's 0 – 100) gives no break. */
const MIN_WORD_CONFIDENCE = 60
/** A letter read with less confidence than this is no side of a case break. */
const MIN_SYMBOL_CONFIDENCE = 60
/**
 * A case break is a guess inside a word, so its word must be read with at least this confidence. The English model
 * reads other scripts as Latin letters with high letter confidences: "МоскваБанк" comes back as "MockBabaHk" (66),
 * whose "case breaks" lie inside the words. BlackRock reads at 95, UberAll at 88.
 */
const MIN_CASE_WORD_CONFIDENCE = 80
/** Height of the picture the text is read from. Tesseract reads best with letters 20 – 40 pixels high. */
const READ_HEIGHT = 96
const READ_MAX_WIDTH = 2400
const PAD = 24

/**
 * The WebAssembly SIMD test of wasm-feature-detect: a module with one `i8x16.splat`. The app serves only the SIMD
 * build of Tesseract's core; a browser without SIMD (Safari before 16.4) keeps the cuts by gaps.
 */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])

export function canRead(): boolean {
  return typeof Worker === 'function' && typeof WebAssembly === 'object' && WebAssembly.validate(SIMD_PROBE)
}

type TesseractWorker = Awaited<ReturnType<typeof createWorker>>
let worker: Promise<TesseractWorker> | null = null
/** Readings under way. The worker is let go when the last one is done: a logo is read once and its reading stored. */
let busy = 0

function getWorker(): Promise<TesseractWorker> {
  worker ??= createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/tesseract-core-simd-lstm.js',
    langPath: '/ocr',
    // The worker loads from its own URL, so the core finds its .wasm beside it.
    workerBlobURL: false,
    // The reading is stored with the logo (`wordBreaks.ts`); the model stays in the browser's HTTP cache.
    cacheMethod: 'none',
  })
  worker.catch(() => (worker = null))
  return worker
}

function release(): void {
  if (--busy > 0 || !worker) return
  const done = worker
  worker = null
  void done.then((w) => w.terminate()).catch(() => {})
}

/** The logo's ink as black on white, the line of text about READ_HEIGHT high, with a margin. */
function inkPicture(image: HTMLCanvasElement): { canvas: HTMLCanvasElement; scale: number } {
  const scale = Math.min(READ_HEIGHT / image.height, (READ_MAX_WIDTH - 2 * PAD) / image.width)
  const w = Math.max(1, Math.round(image.width * scale))
  const h = Math.max(1, Math.round(image.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w + 2 * PAD
  canvas.height = h + 2 * PAD
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, PAD, PAD, w, h)
  const picture = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const { data } = picture
  // Ink is ink whatever its colour: a light letter would vanish on white. White inside a badge does too.
  for (let i = 0; i < data.length; i += 4) {
    const v = 255 - data[i + 3]
    data[i] = data[i + 1] = data[i + 2] = v
    data[i + 3] = 255
  }
  ctx.putImageData(picture, 0, 0)
  return { canvas, scale }
}

const isLower = (s: string) => /^\p{Ll}$/u.test(s)
const isUpper = (s: string) => /^\p{Lu}$/u.test(s)

/** What text recognition read, for the harness's report. */
export interface Reading {
  /** Every word with its confidence, 0 – 100. */
  words: { text: string; confidence: number }[]
  breaks: WordBreak[]
}

/** Read the logo and say where its words meet, in trace pixels. Throws where the recognizer cannot load or run. */
export async function readLogo(image: HTMLCanvasElement, trace: LogoTrace): Promise<Reading> {
  busy++
  try {
    const ocr = await getWorker()
    const { canvas, scale } = inkPicture(image)
    const { data } = await ocr.recognize(canvas, {}, { blocks: true, text: false })
    // Picture pixels → trace pixels.
    const toTrace = (x: number) => ((x - PAD) / scale) * (trace.width / image.width)

    const words: Reading['words'] = []
    const breaks: WordBreak[] = []
    for (const block of data.blocks ?? []) {
      for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          const lettered = line.words.filter((w) => /\p{L}/u.test(w.text))
          for (const word of line.words) words.push({ text: word.text, confidence: Math.round(word.confidence) })
          // A line with a word the model could not read (another script, a mark read as letters) gives no breaks at
          // all: its words and spaces are guesses, and a guess may lie inside a real word. The cut then goes by gaps.
          if (lettered.some((w) => w.confidence < MIN_WORD_CONFIDENCE)) continue
          const sure = lettered
          // Between two words of a line.
          const ordered = [...sure].sort((a, b) => a.bbox.x0 - b.bbox.x0)
          for (let i = 1; i < ordered.length; i++) {
            const before = ordered[i - 1].bbox
            const after = ordered[i].bbox
            if (after.x0 <= before.x1) continue
            breaks.push({ x: toTrace((before.x1 + after.x0) / 2), from: toTrace(before.x1), to: toTrace(after.x0), kind: 'space' })
          }
          // Inside a word: a lower case letter followed by an upper case one.
          for (const word of sure) {
            if (word.confidence < MIN_CASE_WORD_CONFIDENCE) continue
            const symbols = word.symbols
            for (let i = 1; i < symbols.length; i++) {
              const a = symbols[i - 1]
              const b = symbols[i]
              if (!isLower(a.text) || !isUpper(b.text)) continue
              if (Math.min(a.confidence, b.confidence) < MIN_SYMBOL_CONFIDENCE) continue
              breaks.push({ x: toTrace((a.bbox.x1 + b.bbox.x0) / 2), from: toTrace(a.bbox.x1), to: toTrace(b.bbox.x0), kind: 'case' })
            }
          }
        }
      }
    }
    return { words, breaks }
  } finally {
    release()
  }
}
