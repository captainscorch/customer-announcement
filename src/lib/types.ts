import type { Settings as ProjectSettings } from './settings'

export const LOOP_SECONDS = 8
export const FPS = 30
export const FRAME_COUNT = LOOP_SECONDS * FPS

export interface Format {
  id: string
  label: string
  ratio: string
  width: number
  height: number
  use: string
}

/**
 * Every export format, in the order the editor lists them. The first three are the ones the brief
 * names (16:9, 1:1, 4:3) and the ones a new video has ticked; the first ticked format is the one
 * the editor opens on.
 */
export const FORMATS: Format[] = [
  { id: 'landscape', label: 'Landscape', ratio: '16:9', width: 1920, height: 1080, use: 'YouTube, X, LinkedIn' },
  { id: 'square', label: 'Square', ratio: '1:1', width: 1080, height: 1080, use: 'Instagram, LinkedIn, X feed' },
  { id: 'classic', label: 'Classic', ratio: '4:3', width: 1440, height: 1080, use: 'Slides, web embeds' },
  { id: 'portrait', label: 'Portrait', ratio: '4:5', width: 1080, height: 1350, use: 'Instagram & LinkedIn feed' },
  { id: 'vertical', label: 'Vertical', ratio: '9:16', width: 1080, height: 1920, use: 'Stories, Reels, TikTok, Shorts' },
  { id: 'landscape-hd', label: 'Landscape (small)', ratio: '16:9', width: 1280, height: 720, use: 'Smaller file for quick sharing' },
  { id: 'link', label: 'Link post', ratio: '1.91:1', width: 1200, height: 628, use: 'LinkedIn & Facebook link posts' },
]

export function getFormat(id: string): Format {
  return FORMATS.find((f) => f.id === id) ?? FORMATS[0]
}

export interface ProjectRecord {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  settings: ProjectSettings
  logoName: string | null
  /** The sample the logo is, by file name. Null or missing for an uploaded logo. */
  logoSample?: string | null
  thumbnail: Blob | null
}
