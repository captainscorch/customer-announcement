/**
 * Development harness, served by `npm run dev` at /harness.html and not part of
 * the build. It mounts one stage at export size and exposes it on
 * `window.__engine`, so scripts can render stills and check determinism
 * through exactly the path the export uses.
 *
 * /harness.html?logo=google&format=landscape&t=0.25&capture=hybrid&settings={"fill":"none"}
 */
import { prepareLogo, type PreparedLogo } from '../lib/logo'
import { withBreaks } from '../lib/wordBreaks'
import { cutLogo } from './scenes/together/parts'
import { halves, hasCleanCut } from './scenes/canvas'
import type { LogoTrace } from './trace'
import { loadSampleLogo, SAMPLE_LOGOS } from '../lib/samples'
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings'
import { getFormat } from '../lib/types'
import { getScene } from './scenes'
import { mountStage, type CaptureMode, type Stage } from './stage'

interface Harness {
  stage: Stage
  /** The logo on the stage, for checks that need its contours. */
  logo: PreparedLogo | null
  posterT: number
  /** Render scene position `t` and return the captured frame as a PNG data URL. */
  png(t: number): Promise<string>
  /** Order-independent digest of everything a scene writes to the store. */
  digest(t: number): Promise<string>
  /** Frames that did not settle since the page loaded. */
  unsettled: number
}

declare global {
  interface Window {
    __engine?: Harness
  }
}

const params = new URLSearchParams(location.search)
const settings: Settings = { ...DEFAULT_SETTINGS, ...JSON.parse(params.get('settings') ?? '{}') }
const format = getFormat(params.get('format') ?? 'landscape')
const scene = getScene(params.get('scene') ?? settings.sceneId)
const logoName = params.get('logo') ?? 'google'
const sample = SAMPLE_LOGOS.find((s) => s.fileName.replace(/\.\w+$/, '') === logoName)

const host = document.getElementById('host')!
host.style.width = `${format.width}px`
host.style.height = `${format.height}px`

/** A logo that is no sample: one of the edge cases in test/fixtures/logos, by its file name without the ending. */
async function loadFixture(name: string): Promise<Blob | null> {
  for (const ending of ['svg', 'png']) {
    const response = await fetch(`/test/fixtures/logos/${name}.${ending}`)
    // Vite answers a missing file with its index page.
    if (response.ok && response.headers.get('content-type')?.startsWith('image/')) return response.blob()
  }
  return null
}

const file = sample ? await loadSampleLogo(sample) : await loadFixture(logoName)
const plain = file ? await prepareLogo(file) : null
// `ocr=1`: read the logo's words first, as the app does before an export, so the cuts follow them (src/lib/wordBreaks.ts),
// and report what was read. Nothing is stored: the harness has no project.
const ocr = params.get('ocr') === '1' && plain ? await readWords(plain) : null
const logo = ocr?.logo ?? plain
const stage = await mountStage(host, { format, scene, logo, settings, capture: (params.get('capture') as CaptureMode | null) ?? undefined })

const harness: Harness = {
  stage,
  logo,
  posterT: scene.posterT,
  unsettled: 0,
  async png(t) {
    if (!(await stage.render(t))) harness.unsettled++
    return stage.canvas.toDataURL('image/png')
  },
  async digest(t) {
    if (!(await stage.render(t))) harness.unsettled++
    const records = stage.editor.store
      .allRecords()
      .filter((r) => ['shape', 'asset', 'instance_presence', 'pointer', 'instance', 'instance_page_state'].includes(r.typeName))
      .sort((a, b) => a.id.localeCompare(b.id))
    const json = JSON.stringify(records)
    let hash = 2166136261
    for (let i = 0; i < json.length; i++) {
      hash ^= json.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
    return `${records.length}:${(hash >>> 0).toString(16)}`
  },
}

await harness.png(Number(params.get('t') ?? scene.posterT))
window.__engine = harness
if (ocr && plain && logo) (window as { __ocr?: unknown }).__ocr = { ...ocr.report, before: cutsOf(plain.trace), after: cutsOf(logo.trace) }
document.documentElement.dataset.ready = '1'

async function readWords(prepared: PreparedLogo) {
  const started = performance.now()
  const { canRead, readLogo } = await import('../lib/ocr')
  const reading = canRead() ? await readLogo(prepared.image, prepared.trace).catch((e: unknown) => ({ error: String(e) })) : null
  const total = performance.now() - started
  const logo = reading && 'breaks' in reading ? withBreaks(prepared, reading.breaks) : prepared
  return { logo, report: { reading, total, width: prepared.trace.width, height: prepared.trace.height } }
}

/** Where `halves` and `cutLogo` cut, as x ranges of each part in trace pixels. */
function cutsOf(trace: LogoTrace) {
  const span = (contours: number[]) => {
    let min = Infinity
    let max = -Infinity
    for (const i of contours) for (const p of trace.contours[i].points) {
      min = Math.min(min, p.x)
      max = Math.max(max, p.x)
    }
    return [Math.round(min), Math.round(max)]
  }
  return { clean: hasCleanCut(trace), halves: halves(trace).map((h) => span(h.contours)), parts: cutLogo(trace).map((p) => span(p.contours)) }
}
