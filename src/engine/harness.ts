/**
 * Development harness, served by `npm run dev` at /harness.html and not part of
 * the build. It mounts one stage at export size and exposes it on
 * `window.__engine`, so scripts can render stills and check determinism
 * through exactly the path the export uses.
 *
 * /harness.html?logo=google&format=landscape&t=0.25&capture=hybrid&settings={"fill":"none"}
 */
import { prepareLogo, type PreparedLogo } from '../lib/logo'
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
const logo = file ? await prepareLogo(file) : null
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
document.documentElement.dataset.ready = '1'
