import type { WordBreak } from '../engine/trace'
import { getReading, putReading } from './db'
import type { PreparedLogo } from './logo'

/**
 * Where a logo's words meet, read once per logo and stored with it.
 *
 * Text recognition (`ocr.ts`, Tesseract) finds word spaces and lower-to-upper case changes, and the scenes cut a
 * wordmark there (`trace.breaks`, see `halves` and `cutLogo`). Reading takes a 4 MB download the first time and a
 * fraction of a second after that, so it runs when a logo comes in, and the result is kept in IndexedDB under a
 * hash of the logo's picture: opening a video again, or a copy of it, never reads it again. A logo stored before
 * there was a reading is read once when its video opens.
 *
 * A trace without `breaks` has not been read; `breaks: []` has, and nothing was found. Where the recognizer cannot
 * run (no WebAssembly SIMD, the download fails, it takes too long), the logo stays as it is, cut by its gaps, and
 * nothing is stored, so a later visit tries again.
 */

/** A reading that takes longer than this is given up: an export waits for it. */
const READ_TIMEOUT_MS = 30_000

/** Readings under way, by logo, so the dashboard and the editor share one. */
const pending = new Map<string, Promise<WordBreak[] | null>>()
/** Logos the recognizer failed on in this session: not tried again until the page reloads. */
const failed = new Set<string>()
const keys = new WeakMap<PreparedLogo, Promise<string>>()

/** The logo with what was read: a new trace, so plans and cuts made for the old one do not apply. */
export function withBreaks(logo: PreparedLogo, breaks: WordBreak[]): PreparedLogo {
  return { ...logo, trace: { ...logo.trace, breaks } }
}

/** Whether the logo's words have been read (with or without a break found). */
export const isRead = (logo: PreparedLogo) => logo.trace.breaks !== undefined

/** The key a reading is stored under: a hash of the trimmed picture the trace and the breaks are measured on. */
function keyOf(logo: PreparedLogo): Promise<string> {
  let key = keys.get(logo)
  if (!key) {
    key = crypto.subtle.digest('SHA-256', new TextEncoder().encode(logo.src)).then((hash) =>
      Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join(''),
    )
    keys.set(logo, key)
  }
  return key
}

/** The stored reading of this logo, or undefined if it has none yet. */
export async function storedBreaks(logo: PreparedLogo): Promise<WordBreak[] | undefined> {
  return getReading(await keyOf(logo)).catch(() => undefined)
}

/** Read the logo's words and store them; null where the recognizer could not run. One reading per logo at a time. */
export async function readBreaks(logo: PreparedLogo): Promise<WordBreak[] | null> {
  const key = await keyOf(logo)
  if (failed.has(key)) return null
  let reading = pending.get(key)
  if (!reading) {
    reading = recognize(logo).then(
      async (breaks) => {
        await putReading(key, breaks).catch(() => {})
        return breaks
      },
      () => {
        failed.add(key)
        return null
      },
    )
    pending.set(key, reading)
    void reading.finally(() => pending.delete(key))
  }
  return reading
}

async function recognize(logo: PreparedLogo): Promise<WordBreak[]> {
  const ocr = await import('./ocr')
  if (!ocr.canRead()) throw new Error('No WebAssembly SIMD')
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('Text recognition timed out')), READ_TIMEOUT_MS)))
  try {
    return (await Promise.race([ocr.readLogo(logo.image, logo.trace), late])).breaks
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The logo with its word breaks: as it is if it has been read, else from storage, else read now. For what must not
 * change its cuts afterwards, an export. Where nothing can be read, the logo as it is. `onReading` is called when
 * there is nothing stored and the logo has to be read (or a reading under way waited for), so a caller can say so.
 */
export async function withWords(logo: PreparedLogo, onReading?: () => void): Promise<PreparedLogo> {
  if (isRead(logo)) return logo
  let breaks: WordBreak[] | null | undefined = await storedBreaks(logo)
  if (breaks === undefined) {
    onReading?.()
    breaks = await readBreaks(logo)
  }
  return breaks ? withBreaks(logo, breaks) : logo
}
