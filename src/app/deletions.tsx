import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { deleteProject, deleteProjectsOnExit, purgeDeletedProjects, restoreProject, softDeleteProject } from '../lib/db'
import { UNTITLED } from '../lib/settings'
import type { ProjectRecord } from '../lib/types'
import { useAppToasts } from './toasts'

/** A soft-deleted video this old belongs to a page that is gone; not zero, since another tab may still offer its undo. */
const STALE_MS = 60_000

type ProjectRef = Pick<ProjectRecord, 'id' | 'name'>

interface Deletions {
  /** Hides the video and offers to bring it back. It is removed for good when the offer ends. */
  remove: (project: ProjectRef) => Promise<void>
  /** Hides the videos and offers to bring them all back with one toast. */
  removeAll: (projects: ProjectRef[]) => Promise<void>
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
 * Deleting with a way back: a video is marked deleted while its toast offers "Undo", and removed
 * when the toast goes. App-wide, since a video deleted in the editor is undone on the dashboard.
 */
export function DeletionsProvider({ children }: { children: ReactNode }) {
  const toasts = useAppToasts()
  const [restored, setRestored] = useState(0)
  /** The deletions that can still be undone, in the order they were made: one toast each, with the videos it brings back. */
  const pending = useRef(new Map<string, string[]>())

  /** The toast went without "Undo". */
  const finalize = useCallback((key: string) => {
    const ids = pending.current.get(key)
    if (!ids) return
    pending.current.delete(key)
    for (const id of ids) void deleteProject(id)
  }, [])

  const undo = useCallback(
    (key: string) => {
      const ids = pending.current.get(key)
      if (!ids) return
      pending.current.delete(key)
      toasts.close(key)
      void Promise.all(ids.map(restoreProject)).then(() => setRestored((count) => count + 1))
    },
    [toasts],
  )

  const removeAll = useCallback<Deletions['removeAll']>(
    async (projects) => {
      if (!projects.length) return
      const ids = projects.map((project) => project.id)
      for (const id of ids) await softDeleteProject(id)
      // One video keeps its id as the toast's, as before; several share one toast.
      const key = ids.join(' ')
      pending.current.set(key, ids)
      toasts.show({
        id: key,
        title: projects.length === 1 ? `Deleted “${projects[0].name.trim() || UNTITLED}”` : `Deleted ${projects.length} videos`,
        action: { label: 'Undo', onClick: () => undo(key) },
        onDismiss: () => finalize(key),
      })
    },
    [toasts, undo, finalize],
  )
  const remove = useCallback<Deletions['remove']>((project) => removeAll([project]), [removeAll])

  // Ctrl or Cmd + Z takes the last deletion back. In a text field the shortcut belongs to the field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return
      const last = [...pending.current.keys()].pop()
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
      const keys = [...pending.current.keys()]
      const ids = [...pending.current.values()].flat()
      pending.current.clear()
      for (const key of keys) toasts.close(key)
      deleteProjectsOnExit(ids)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [toasts])

  const value = useMemo(() => ({ remove, removeAll, restored }), [remove, removeAll, restored])

  return <DeletionsContext.Provider value={value}>{children}</DeletionsContext.Provider>
}
