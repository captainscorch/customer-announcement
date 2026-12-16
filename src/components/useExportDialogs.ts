import { useCallback, useRef } from 'react'
import { useAppToasts } from '../app/toasts'

type ExportDialogs = typeof import('./ExportDialog')

/**
 * Opens an export dialog once its code is loaded. The dialogs load when an export starts, not with
 * the page, and they load before the dialog opens rather than suspending inside it: the editor's
 * preview sets state on every animation frame, React does not get to retry a suspended boundary
 * under that stream of updates on a busy machine, and the dialog stayed an empty box under its
 * overlay until the editor unmounted.
 */
export function useExportDialogs() {
  const toasts = useAppToasts()
  const loading = useRef(false)
  return useCallback(
    async (open: (dialogs: ExportDialogs) => void) => {
      // A second click while the code loads would open a second dialog.
      if (loading.current) return
      loading.current = true
      let dialogs: ExportDialogs
      try {
        dialogs = await import('./ExportDialog')
      } catch {
        // Usually a deploy since the page loaded: the old chunk is gone.
        toasts.show({ id: 'export-unavailable', title: 'The export could not load. Reload the page and try again.', tone: 'danger' })
        return
      } finally {
        loading.current = false
      }
      open(dialogs)
    },
    [toasts],
  )
}
