import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DefaultToasts, react, useToasts } from 'tldraw'
import { deleteProject, deleteProjectsOnExit, purgeDeletedProjects, restoreProject, softDeleteProject } from '../lib/db'
import { UNTITLED } from '../lib/settings'
import type { ProjectRecord } from '../lib/types'

/** How long a deleted video can be brought back. */
const UNDO_MS = 8000
/** How long the toast stays once it is no longer pointed at or focused. */
const GRACE_MS = 2000
/**
 * A soft-deleted video this old belongs to a page that is gone. Not zero: another tab may still
 * show the undo for a younger one.
 */
const STALE_MS = 60_000

interface Pending {
  toastId: string
  timer: ReturnType<typeof setTimeout>
}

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
 * Deleting with a way back. A deleted video is only marked as deleted at first, and one of
 * tldraw's toasts offers "Undo" for eight seconds. When the toast goes, by its timer, by "Close"
 * or with the page, the video is removed for good. The toast is tldraw's own (Radix Toast): it is
 * announced through a live region, F8 moves the focus to it, and Ctrl or Cmd + Z takes the last
 * deletion back from anywhere outside a text field. It lives here and not on a page, because a
 * video deleted in the editor is undone on the dashboard.
 */
export function DeletionsProvider({ children }: { children: ReactNode }) {
  const { addToast, removeToast, toasts } = useToasts()
  const [restored, setRestored] = useState(0)
  const pending = useRef(new Map<string, Pending>())
  const region = useRef<HTMLDivElement>(null)

  const finalize = useCallback(
    (id: string) => {
      const entry = pending.current.get(id)
      if (!entry) return
      pending.current.delete(id)
      clearTimeout(entry.timer)
      removeToast(entry.toastId)
      void deleteProject(id)
    },
    [removeToast],
  )

  const undo = useCallback(
    (id: string) => {
      const entry = pending.current.get(id)
      if (!entry) return
      pending.current.delete(id)
      clearTimeout(entry.timer)
      removeToast(entry.toastId)
      void restoreProject(id).then(() => setRestored((count) => count + 1))
    },
    [removeToast],
  )

  /** The timer ran out. A toast somebody points at or has the focus in waits (WCAG 2.2.1). */
  const expire = useCallback(
    (id: string) => {
      const entry = pending.current.get(id)
      if (!entry) return
      if (region.current?.matches(':hover, :focus-within')) entry.timer = setTimeout(() => expire(id), GRACE_MS)
      else finalize(id)
    },
    [finalize],
  )

  const remove = useCallback<Deletions['remove']>(
    async (project) => {
      await softDeleteProject(project.id)
      const toastId = `deleted-${project.id}`
      pending.current.set(project.id, { toastId, timer: setTimeout(() => expire(project.id), UNDO_MS) })
      addToast({
        id: toastId,
        title: `Deleted “${project.name.trim() || UNTITLED}”`,
        // tldraw's toasts close after four seconds or never. This one is closed by the timer above.
        keepOpen: true,
        actions: [{ type: 'primary', label: 'Undo', onClick: () => undo(project.id) }],
      })
    },
    [addToast, expire, undo],
  )

  // A toast that was closed by hand, with "Close", Escape or a swipe, ends the offer too.
  useEffect(
    () =>
      react('deleted videos', () => {
        const open = new Set(toasts.get().map((toast) => toast.id))
        for (const [id, entry] of pending.current) if (!open.has(entry.toastId)) finalize(id)
      }),
    [toasts, finalize],
  )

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
      const entries = [...pending.current]
      pending.current.clear()
      for (const [, entry] of entries) {
        clearTimeout(entry.timer)
        removeToast(entry.toastId)
      }
      deleteProjectsOnExit(entries.map(([id]) => id))
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [removeToast])

  const value = useMemo(() => ({ remove, restored }), [remove, restored])

  return (
    <DeletionsContext.Provider value={value}>
      {children}
      <div ref={region} className="ca-toasts">
        <DefaultToasts />
      </div>
    </DeletionsContext.Provider>
  )
}
