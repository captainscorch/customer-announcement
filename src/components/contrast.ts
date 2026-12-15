import { canInk, logoNotice } from '../app/engineAdapter'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'

export interface ContrastProblem {
  message: string
  /** The ways out, the suggested one first. Each is a change to the video's settings. */
  fixes: { label: string; patch: Partial<Settings> }[]
}

/**
 * A logo that is light on the light canvas, or dark on the dark one, and what can be done about it: the preview's
 * notice and the export dialog say the same. Drawing it in one color keeps the canvas that was chosen, so it is the
 * one suggested; it is offered only for a logo of one color (`canInk`). Null when the logo can be seen.
 */
export function contrastProblem(logo: PreparedLogo | null, settings: Settings): ContrastProblem | null {
  const about = logoNotice(logo, settings)
  if (about !== 'light' && about !== 'dark') return null
  const light = about === 'light'
  const ink = { label: light ? 'Draw it in black' : 'Draw it in white', patch: { logoInk: 'ink' } as Partial<Settings> }
  const canvas = { label: light ? 'Use dark canvas' : 'Use light canvas', patch: { theme: light ? 'dark' : 'light' } as Partial<Settings> }
  return {
    message: light ? 'This logo is light and hard to see on the light canvas.' : 'This logo is dark and hard to see on the dark canvas.',
    fixes: canInk(logo) ? [ink, canvas] : [canvas],
  }
}
