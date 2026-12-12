import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Toast } from 'radix-ui'
import { DefaultToasts, TldrawUiButton, TldrawUiButtonIcon, TldrawUiButtonLabel } from 'tldraw'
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

/** A deleted video that can still be brought back. */
interface Offer {
  id: string
  name: string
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
 * Deleting with a way back. A deleted video is only marked as deleted at first, and a toast offers
 * "Undo" for eight seconds. When the toast goes, by its timer, by its close button or with the
 * page, the video is removed for good.
 *
 * The toast stands in tldraw's toast viewport and is built from the same parts as tldraw's own
 * (Radix Toast, tldraw's buttons and its panel): it is announced through a live region, F8 moves
 * the focus to it, and Ctrl or Cmd + Z takes the last deletion back from anywhere outside a text
 * field. It is one row, where tldraw's toast with an action has two and a "Close" button as large
 * as the action, see `.ca-toast` in styles.css. It lives here and not on a page, because a video
 * deleted in the editor is undone on the dashboard.
 */
export function DeletionsProvider({ children }: { children: ReactNode }) {
  const [restored, setRestored] = useState(0)
  const [offers, setOffers] = useState<Offer[]>([])
  /** The timer of every open offer. What is in here can still be undone. */
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const region = useRef<HTMLDivElement>(null)

  /** Ends an offer. False if it had ended already. */
  const close = useCallback((id: string) => {
    if (!pending.current.has(id)) return false
    clearTimeout(pending.current.get(id))
    pending.current.delete(id)
    setOffers((all) => all.filter((offer) => offer.id !== id))
    return true
  }, [])

  const finalize = useCallback(
    (id: string) => {
      if (close(id)) void deleteProject(id)
    },
    [close],
  )

  const undo = useCallback(
    (id: string) => {
      if (close(id)) void restoreProject(id).then(() => setRestored((count) => count + 1))
    },
    [close],
  )

  /** The timer ran out. A toast somebody points at or has the focus in waits (WCAG 2.2.1). */
  const expire = useCallback(
    (id: string) => {
      if (!pending.current.has(id)) return
      if (region.current?.matches(':hover, :focus-within')) pending.current.set(id, setTimeout(() => expire(id), GRACE_MS))
      else finalize(id)
    },
    [finalize],
  )

  const remove = useCallback<Deletions['remove']>(
    async (project) => {
      await softDeleteProject(project.id)
      pending.current.set(project.id, setTimeout(() => expire(project.id), UNDO_MS))
      setOffers((all) => [...all.filter((offer) => offer.id !== project.id), { id: project.id, name: project.name.trim() || UNTITLED }])
    },
    [expire],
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
      for (const [, timer] of entries) clearTimeout(timer)
      setOffers([])
      deleteProjectsOnExit(entries.map(([id]) => id))
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])

  const value = useMemo(() => ({ remove, restored }), [remove, restored])

  return (
    <DeletionsContext.Provider value={value}>
      {children}
      <div ref={region} className="ca-toasts">
        {offers.map((offer) => (
          <Toast.Root
            key={offer.id}
            className="tlui-toast__container ca-toast"
            // Closed by the timer above, which waits while the toast is pointed at or focused.
            duration={Infinity}
            // The close button, Escape or a swipe. After "Undo" the offer is gone already.
            onOpenChange={(open) => !open && finalize(offer.id)}
          >
            <Toast.Title className="tlui-toast__title ca-toast__title">Deleted “{offer.name}”</Toast.Title>
            <Toast.Action altText="Undo" asChild onClick={() => undo(offer.id)}>
              <TldrawUiButton type="primary" className="ca-toast__undo">
                <TldrawUiButtonLabel>Undo</TldrawUiButtonLabel>
              </TldrawUiButton>
            </Toast.Action>
            <Toast.Close asChild>
              <TldrawUiButton type="icon" className="ca-toast__close" title="Close">
                <TldrawUiButtonIcon icon="cross-2" small />
              </TldrawUiButton>
            </Toast.Close>
          </Toast.Root>
        ))}
        {/* tldraw's toast viewport, which the toasts above are shown in. */}
        <DefaultToasts />
      </div>
    </DeletionsContext.Provider>
  )
}
