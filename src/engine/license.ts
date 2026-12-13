import { atom, useValue, type Editor } from 'tldraw'

/**
 * The part of the SDK's license manager read here. `<Tldraw>` sets it on the
 * editor as `editor.licenseManager`, which the SDK marks internal and leaves
 * out of its types; its `state` is the atom tldraw's own watermark reads.
 */
interface LicenseManager {
  state: { get(): string }
}
const licenseOf = (editor: Editor) => (editor as unknown as { licenseManager?: LicenseManager }).licenseManager

/**
 * What the SDK says about the license key, as seen by the editors the stages
 * mount. Every stage has its own editor and license provider with the same
 * key, so the first one that reports is the answer for all of them.
 */
const manager = atom<LicenseManager | null>('license manager', null)

/** Called by a stage once its editor is mounted. */
export function watchLicense(editor: Editor): void {
  const found = licenseOf(editor)
  if (!manager.get() && found) manager.set(found)
}

/**
 * Whether the SDK runs without a valid license: no key, an invalid one, or a
 * key for another domain. In those states tldraw shows its "Get a license for
 * production" notice in every editor, and so in every frame a stage paints.
 * The stages' editors are out of sight and inert, so the app shows the same
 * notice once more, live and clickable, over the preview.
 */
export function useUnlicensed(): boolean {
  return useValue(
    'unlicensed',
    () => {
      const state = manager.get()?.state.get()
      return state === 'unlicensed' || state === 'unlicensed-production'
    },
    [],
  )
}
