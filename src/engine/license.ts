import { atom, useValue, type Editor } from 'tldraw'

/** `editor.licenseManager`, internal and untyped in the SDK; its `state` is what tldraw's watermark reads. */
interface LicenseManager {
  state: { get(): string }
}
const licenseOf = (editor: Editor) => (editor as unknown as { licenseManager?: LicenseManager }).licenseManager

/** The license state as the stages' editors see it; all share one key, so the first report answers for all. */
const manager = atom<LicenseManager | null>('license manager', null)

/** Called by a stage once its editor is mounted. */
export function watchLicense(editor: Editor): void {
  const found = licenseOf(editor)
  if (!manager.get() && found) manager.set(found)
}

/** Whether the SDK runs unlicensed: its notice is then in every frame, inert, so the app lays a live copy over the preview. */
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
