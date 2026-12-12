import { DEFAULT_SETTINGS, MAX_CAPTION_LENGTH, type Settings } from '../lib/settings'
import type { Settings as PrototypeSettings } from '../lib/types'

/**
 * The prototype editor still stores its original settings. This maps them to
 * what the engine reads, until the editor writes `Settings` itself.
 */
export function fromPrototypeSettings(settings: PrototypeSettings): Settings {
  // The prototype's size slider runs from 0.2 to 0.6 with 0.34 as its default; the engine's from 0.6 to 1.4 around 1.
  const size = settings.logoScale
  const logoScale = size <= 0.34 ? 0.6 + ((size - 0.2) / 0.14) * 0.4 : 1 + ((size - 0.34) / 0.26) * 0.4
  return {
    ...DEFAULT_SETTINGS,
    logoScale: Math.min(1.4, Math.max(0.6, logoScale)),
    caption: settings.captionText.trim().slice(0, MAX_CAPTION_LENGTH),
    formats: settings.formats,
  }
}
