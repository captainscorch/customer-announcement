import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { deleteProject, deleteProjectsOnExit, purgeDeletedProjects, restoreProject, softDeleteProject } from '../lib/db'
import { UNTITLED } from '../lib/settings'
import type { ProjectRecord } from '../lib/types'
import { useAppToasts } from './toasts'

/**
 * A soft-deleted video this old belongs to a page that is gone. Not zero: another tab may still
 * show the undo for a younger one.
 */
const STALE_MS = 60_000

interface Deletions {
  /** Hides the video and offers to bring it back. It is removed for good when the offer ends. */
  remove: (project: Pick<ProjectRecord, 'id' | 'name'>) => Promise<void>
  /** Counts the videos brought back, for lists that have to read them again. */
  restored: number
}

const DeletionsContext = createContext<Deletions | null>(null)

export function useDeletions() {
  const ctx = useContext(DeletionsContext)
  if (!ctx) throw new Error('useDeletions must be used inside <DeletionsProvider>')
  return ctx
}

/**
 * Deleting with a way back. A deleted video is only marked as deleted at first, and a toast offers
 * "Undo" for as long as it stays, eight seconds. When the toast goes, by its timer, by its close
 * button or with the page, the video is removed for good. Every deletion has a toast and an "Undo"
 * of its own, see `AppToastsProvider`; Ctrl or Cmd + Z takes the last deletion back from anywhere
 * outside a text field.
 *
 * This lives here and not on a page, because a video deleted in the editor is undone on the
 * dashboard.
 */
export function DeletionsProvider({ children }: { children: ReactNode }) {
  const toasts = useAppToasts()
  const [restored, setRestored] = useState(0)
  /** The deletions that can still be undone, in the order they were made. */
  const pending = useRef(new Set<string>())

  /** The toast went without "Undo". */
  const finalize = useCallback((id: string) => {
    if (pending.current.delete(id)) void deleteProject(id)
  }, [])

  const undo = useCallback(
    (id: string) => {
      if (!pending.current.delete(id)) return
      toasts.close(id)
      void restoreProject(id).then(() => setRestored((count) => count + 1))
    },
    [toasts],
  )

  const remove = useCallback<Deletions['remove']>(
    async (project) => {
      const { id } = project
      await softDeleteProject(id)
      pending.current.add(id)
      toasts.show({
        id,
        title: `Deleted “${project.name.trim() || UNTITLED}”`,
        action: { label: 'Undo', onClick: () => undo(id) },
        onDismiss: () => finalize(id),
      })
    },
    [toasts, undo, finalize],
  )

  // Ctrl or Cmd + Z takes the last deletion back. In a text field the shortcut belongs to the field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return
      const last = [...pending.current].pop()
      if (!last || (e.target as Element | null)?.closest?.('input, textarea, [contenteditable]')) return
      e.preventDefault()
      undo(last)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo])

  // Leaving the page ends every offer. What a closed or crashed tab left behind goes at the next start.
  useEffect(() => {
    void purgeDeletedProjects(Date.now() - STALE_MS)
    const flush = () => {
      const ids = [...pending.current]
      pending.current.clear()
      for (const id of ids) toasts.close(id)
      deleteProjectsOnExit(ids)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [toasts])

  const value = useMemo(() => ({ remove, restored }), [remove, restored])

  return <DeletionsContext.Provider value={value}>{children}</DeletionsContext.Provider>
}
