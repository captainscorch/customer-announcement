import { zipSync } from 'fflate'
import type { Format } from './types'

export function canExportVideo(): boolean {
  return typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window
}

/** The file a video is exported as. */
export type VideoType = 'mp4' | 'webm'

interface VideoTypeSpec {
  label: string
  /** What the type is for, in the words of the people who export. The codec is not their concern. */
  use: string
  /** The codec in the file: H.264 or VP9. The interface does not name it, the README does. */
  codec: 'avc' | 'vp9'
  extension: string
  mime: string
  /** Bits per pixel per frame. Crisp for flat logo artwork without bloated files. */
  bitsPerPixel: number
}

/**
 * MP4 with H.264 is what every platform takes as an upload. WebM with VP9 is for a website: about
 * a third smaller at the same sharpness, and played by every current browser.
 */
export const VIDEO_TYPES: Record<VideoType, VideoTypeSpec> = {
  mp4: { label: 'MP4', use: 'for social', codec: 'avc', extension: 'mp4', mime: 'video/mp4', bitsPerPixel: 0.15 },
  webm: { label: 'WebM', use: 'for websites', codec: 'vp9', extension: 'webm', mime: 'video/webm', bitsPerPixel: 0.1 },
}

export const DEFAULT_VIDEO_TYPE: VideoType = 'mp4'

/** The file a poster or cover is exported as. */
export type ImageType = 'png' | 'webp'

interface ImageTypeSpec {
  label: string
  extension: string
  mime: 'image/png' | 'image/webp'
  /** 0 to 1. PNG has none. */
  quality?: number
}

/**
 * PNG is lossless and opens everywhere. WebP is for a website: at this quality a poster is a
 * fraction of the PNG and shows no difference on flat logo artwork. The canvas writes the PNG; the
 * WebP is encoded from it by `toWebp` in `./webp`, the same in every browser. No AVIF: its encoder
 * is a download of megabytes, where WebP's is about 130 KB.
 */
export const IMAGE_TYPES: Record<ImageType, ImageTypeSpec> = {
  png: { label: 'PNG', extension: 'png', mime: 'image/png' },
  webp: { label: 'WebP', extension: 'webp', mime: 'image/webp', quality: 0.9 },
}

export const DEFAULT_IMAGE_TYPE: ImageType = 'png'

/** What a project is exported as, kept with it so an export from the dashboard writes what the editor shows. */
export interface ExportChoices {
  /** A poster per video, and the 3:4 cover where 4:5 or 9:16 is ticked. */
  poster: boolean
  video: VideoType
  image: ImageType
}

export const DEFAULT_EXPORT_CHOICES: ExportChoices = { poster: true, video: DEFAULT_VIDEO_TYPE, image: DEFAULT_IMAGE_TYPE }

/** Stored choices as they can be used: a project saved before there were any gets the defaults. */
export function normalizeExportChoices(raw: unknown): ExportChoices {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_EXPORT_CHOICES
  return {
    poster: typeof r.poster === 'boolean' ? r.poster : d.poster,
    video: typeof r.video === 'string' && r.video in VIDEO_TYPES ? (r.video as VideoType) : d.video,
    image: typeof r.image === 'string' && r.image in IMAGE_TYPES ? (r.image as ImageType) : d.image,
  }
}

/** The type an encoded image really has, whatever was asked for. */
export function imageTypeOf(blob: Blob): ImageType {
  return blob.type === IMAGE_TYPES.webp.mime ? 'webp' : 'png'
}

/** Whether this browser can encode the type's codec, asked for a full HD frame. */
export async function canEncodeVideoType(type: VideoType, width = 1920, height = 1080): Promise<boolean> {
  if (!canExportVideo()) return false
  // The encoder (Mediabunny) is loaded when it is first asked for, not with the app.
  return (await import('./encode')).canEncodeVideoType(type, width, height)
}

/** Encode one loop as H.264 in MP4 or as VP9 in WebM, see `encode.ts`. Loads the encoder on first use. */
export async function encodeVideo(...args: Parameters<typeof import('./encode').encodeVideo>): Promise<Blob> {
  return (await import('./encode')).encodeVideo(...args)
}

/**
 * What every file of one format is called, before its ending. Accents come off ("Café" gives
 * "cafe"), every other letter stays, in any script: "Größe" gives "große", "東京" stays "東京".
 */
function baseNameFor(projectName: string, format: Format): string {
  return `${projectSlug(projectName)}-${format.ratio.replace(':', 'x')}-${format.width}x${format.height}`
}

/** A project's name as the start of a file name, and as its folder in a zip of several projects. */
function projectSlug(projectName: string): string {
  return (
    projectName
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'logo-loop'
  )
}

/** A day as it goes into an archive's name: `2026-12-15`, in local time. */
function dayOf(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

/** The archive that holds every file of one export, by the day it is made: `acme-2026-12-15.zip`. */
export function zipNameFor(projectName: string, date = new Date()): string {
  return `${projectSlug(projectName)}-${dayOf(date)}.zip`
}

/** The archive of an export of several projects from the dashboard, by the day it is made: `announcements-2026-12-15.zip`. */
export function batchZipNameFor(date = new Date()): string {
  return `announcements-${dayOf(date)}.zip`
}

/** A folder per project in that archive, by its slug. Two projects of the same name get "acme" and "acme-2". */
export function folderNamesFor(projectNames: string[]): string[] {
  const taken = new Set<string>()
  return projectNames.map((name) => {
    const slug = projectSlug(name)
    let folder = slug
    for (let n = 2; taken.has(folder); n++) folder = `${slug}-${n}`
    taken.add(folder)
    return folder
  })
}

export function fileNameFor(projectName: string, format: Format, type: VideoType = DEFAULT_VIDEO_TYPE): string {
  return `${baseNameFor(projectName, format)}.${VIDEO_TYPES[type].extension}`
}

/** The poster frame that goes with a video: same name, as an image. */
export function posterNameFor(projectName: string, format: Format, type: ImageType = DEFAULT_IMAGE_TYPE): string {
  return `${baseNameFor(projectName, format)}-poster.${IMAGE_TYPES[type].extension}`
}

/** The 3:4 cover of a project: one per export, whatever the formats. */
export function coverNameFor(projectName: string, format: Format, type: ImageType = DEFAULT_IMAGE_TYPE): string {
  return `${baseNameFor(projectName, format)}-cover.${IMAGE_TYPES[type].extension}`
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * Several files as one zip, stored without compression: MP4, WebM, PNG and WebP are compressed
 * already, and deflating them again costs time for a percent or two.
 */
export async function zipFiles(files: { fileName: string; blob: Blob }[]): Promise<Blob> {
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {}
  for (const file of files) entries[file.fileName] = [new Uint8Array(await file.blob.arrayBuffer()), { level: 0 }]
  return new Blob([zipSync(entries)], { type: 'application/zip' })
}
