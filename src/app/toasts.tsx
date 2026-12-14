import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Toast } from 'radix-ui'
import { DefaultToasts, TldrawUiButton, TldrawUiButtonIcon, TldrawUiButtonLabel, TldrawUiIcon } from 'tldraw'

/** How long a toast stays. */
const TOAST_MS = 8000
/** How long it stays once it is no longer pointed at or focused. */
const GRACE_MS = 2000
/** How long a toast that is closed stays mounted, to fade out. tldraw's fade takes 100 ms. */
const LEAVE_MS = 150
/** How many toasts of the stack show while it is closed. The others are behind them. */
const STACKED = 3
/** tldraw's distance between a toast and the edge of the window, and between two toasts. */
const EDGE = 8

export interface AppToast {
  /** Showing a toast again under the same id replaces it. */
  id: string
  title: string
  /** Something went wrong. */
  tone?: 'danger'
  action?: { label: string; onClick: () => void }
  /** Stays until it is closed or taken away (`close`), for a state that lasts rather than an event. */
  sticky?: boolean
  /** Called when the toast goes without its action: by its timer, its close button, Escape or a swipe. */
  onDismiss?: () => void
}

interface AppToasts {
  show: (toast: AppToast) => void
  /** Takes a toast away without its action and without `onDismiss`. False if it had gone already. */
  close: (id: string) => boolean
  /**
   * For the row of panels at the bottom of a page, as a ref: toasts stand beside it, on its
   * baseline, while there is room after its last panel, and above it otherwise.
   */
  dock: (row: HTMLElement | null) => void
}

const AppToastsContext = createContext<AppToasts | null>(null)

/** The app's own toasts. tldraw's `useToasts` shows tldraw's, which this app has none of. */
export function useAppToasts() {
  const ctx = useContext(AppToastsContext)
  if (!ctx) throw new Error('useAppToasts must be used inside <AppToastsProvider>')
  return ctx
}

/**
 * The app's toasts, as a stack in the bottom right corner. Each is one row: a title, at most one
 * action as a text button, and a close button with tldraw's cross, where tldraw's toast with an
 * action has two rows, 16 px around them and a "Close" button as large as the action. They are
 * built from the same parts as tldraw's (Radix Toast, tldraw's buttons and its panel) and stand in
 * tldraw's toast viewport: a toast is announced through a live region, F8 moves the focus to the
 * stack, Escape closes the toast that has the focus.
 *
 * Several toasts lie on one another, the newest in front and two more showing behind it; pointing
 * at the stack or focusing it spreads it out, so every toast and its action can be reached. That
 * is the stack of the owner's other projects (Sonner's), in tldraw's look. Where nothing can
 * point, the stack is always spread out. See `.ca-toast` in styles.css.
 *
 * A toast stays for eight seconds and waits while the stack is pointed at or focused (WCAG 2.2.1).
 * A sticky one stays until it is closed or the state it tells of is over.
 */
export function AppToastsProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<(AppToast & { closing?: boolean })[]>([])
  /** Every toast that is open, with its timer. What is in here can still be acted on. */
  const open = useRef(new Map<string, { toast: AppToast; timer: ReturnType<typeof setTimeout> | undefined }>())
  const region = useRef<HTMLDivElement>(null)

  /** Ends a toast and hands it out, or nothing if it had ended already. It fades, then leaves the list. */
  const take = useCallback((id: string) => {
    const entry = open.current.get(id)
    if (!entry) return undefined
    clearTimeout(entry.timer)
    open.current.delete(id)
    setToasts((all) => all.map((toast) => (toast.id === id ? { ...toast, closing: true } : toast)))
    setTimeout(() => setToasts((all) => all.filter((toast) => toast.id !== id || !toast.closing)), LEAVE_MS)
    return entry.toast
  }, [])

  const close = useCallback((id: string) => !!take(id), [take])
  const dismiss = useCallback((id: string) => take(id)?.onDismiss?.(), [take])
  const act = useCallback((id: string) => take(id)?.action?.onClick(), [take])

  /** The timer ran out. A stack somebody points at or has the focus in waits. */
  const expire = useCallback(
    (id: string) => {
      const entry = open.current.get(id)
      if (!entry) return
      if (region.current?.matches(':hover, :focus-within')) entry.timer = setTimeout(() => expire(id), GRACE_MS)
      else dismiss(id)
    },
    [dismiss],
  )

  const show = useCallback(
    (toast: AppToast) => {
      clearTimeout(open.current.get(toast.id)?.timer)
      // Deleted and set again, so the map keeps the order the toasts came in.
      open.current.delete(toast.id)
      open.current.set(toast.id, { toast, timer: toast.sticky ? undefined : setTimeout(() => expire(toast.id), TOAST_MS) })
      setToasts((all) => [...all.filter((other) => other.id !== toast.id), toast])
    },
    [expire],
  )

  useEffect(
    () => () => {
      for (const { timer } of open.current.values()) clearTimeout(timer)
    },
    [],
  )

  // ── Place ──
  // In the corner, tldraw's 8 px from both edges. Where a page has a row of panels at the bottom,
  // the editor's transport, that is the row's own baseline, after its last panel. Without room
  // there, the toasts stand above the row, by as much as it is high.
  const [row, dock] = useState<HTMLElement | null>(null)
  const [lift, setLift] = useState(0)
  useLayoutEffect(() => {
    const viewport = region.current?.querySelector<HTMLElement>('.tlui-toast__viewport')
    if (!row || !viewport || toasts.length === 0) {
      setLift(0)
      return
    }
    const resized = new ResizeObserver(() => measure())
    const measure = () => {
      const toast = viewport.querySelector<HTMLElement>('.ca-toast')
      const panels = [...row.children] as HTMLElement[]
      for (const panel of panels) resized.observe(panel)
      const last = panels.reverse().find((panel) => panel.offsetWidth > 0)
      if (!toast || !last) return setLift(0)
      const free = viewport.getBoundingClientRect().right - last.getBoundingClientRect().right
      setLift(free >= toast.offsetWidth + 2 * EDGE ? 0 : Math.round(viewport.getBoundingClientRect().bottom - row.getBoundingClientRect().top))
    }
    measure()
    resized.observe(row)
    // The row shows other panels for the overview of all formats.
    const changed = new MutationObserver(measure)
    changed.observe(row, { childList: true })
    return () => {
      resized.disconnect()
      changed.disconnect()
    }
  }, [row, toasts])

  const value = useMemo(() => ({ show, close, dock }), [show, close, dock])
  const stack = toasts.filter((toast) => !toast.closing)

  return (
    <AppToastsContext.Provider value={value}>
      {children}
      {/* The element the app asks whether the stack is pointed at or focused. It takes no room of its own. */}
      <div ref={region} className="ca-toasts" style={{ '--ca-toasts-lift': `${lift}px` } as CSSProperties}>
        {toasts.map((toast) => {
          // Counted from the front: the newest toast is 0.
          const behind = toast.closing ? 0 : stack.length - 1 - stack.indexOf(toast)
          return (
            <Toast.Root
              key={toast.id}
              className="tlui-toast__container ca-toast"
              style={{ '--ca-toast-behind': behind } as CSSProperties}
              data-behind={behind > 0 || undefined}
              data-buried={behind >= STACKED || undefined}
              data-tone={toast.tone}
              open={!toast.closing}
              // Closed by the timer above, which waits while the stack is pointed at or focused.
              duration={Infinity}
              // The close button, Escape or a swipe. After its action the toast is gone already.
              onOpenChange={(isOpen) => !isOpen && dismiss(toast.id)}
            >
              {toast.tone === 'danger' && <TldrawUiIcon className="ca-toast__icon" icon="warning-triangle" label="Error" small />}
              <Toast.Title className="tlui-toast__title ca-toast__title">{toast.title}</Toast.Title>
              {toast.action && (
                <Toast.Action altText={toast.action.label} asChild onClick={() => act(toast.id)}>
                  <TldrawUiButton type="primary" className="ca-toast__action">
                    <TldrawUiButtonLabel>{toast.action.label}</TldrawUiButtonLabel>
                  </TldrawUiButton>
                </Toast.Action>
              )}
              <Toast.Close asChild>
                <TldrawUiButton type="icon" className="ca-toast__close" title="Close">
                  <TldrawUiButtonIcon icon="cross-2" small />
                </TldrawUiButton>
              </Toast.Close>
            </Toast.Root>
          )
        })}
        {/* tldraw's toast viewport, which the toasts above are shown in. */}
        <DefaultToasts />
      </div>
    </AppToastsContext.Provider>
  )
}
