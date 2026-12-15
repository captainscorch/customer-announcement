import type { WordBreak } from '../engine/trace'
import { getReading, putReading } from './db'
import type { PreparedLogo } from './logo'

/**
 * Where a logo's words meet (`ocr.ts`), read once and stored in IndexedDB by a hash of the picture,
 * so a reopened video or a copy never reads again. No `breaks` means unread, `[]` read and none
 * found. A failed reading stores nothing, so a later visit tries again.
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

/** The logo with its word breaks, for what must not change its cuts later (an export). `onReading` fires when it has to wait. */
export async function withWords(logo: PreparedLogo, onReading?: () => void): Promise<PreparedLogo> {
  if (isRead(logo)) return logo
  let breaks: WordBreak[] | null | undefined = await storedBreaks(logo)
  if (breaks === undefined) {
    onReading?.()
    breaks = await readBreaks(logo)
  }
  return breaks ? withBreaks(logo, breaks) : logo
}
