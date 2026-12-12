import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { TldrawUiButton, TldrawUiButtonLabel, TldrawUiDropdownMenuItem } from 'tldraw'

/** How long the item has to be held. Long enough to be a decision, short enough not to be a wait. */
const HOLD_MS = 900
/** How long the item says what it wants after a press that let go too early. */
const HINT_MS = 2000

/**
 * A menu item for a destructive step. A click is not enough: the item fills while it is pressed
 * and acts once it is full, and letting go early empties it again. Pointer and keyboard (hold
 * Space or Enter) both work. It replaces a confirm dialog, which asks the same question with two
 * more clicks and a change of place, and which people learn to click through.
 *
 * To a screen reader the item is called by `hint` ("Hold to delete"), which says what it does and
 * how, and contains the visible label. A press that let go too early is answered with the same
 * words in a live region next to the item: inside a button nothing is announced.
 */
export function HoldMenuItem({ label, hint, onConfirm }: { label: string; hint: string; onConfirm: () => void }) {
  const [holding, setHolding] = useState(false)
  const [showHint, setShowHint] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const done = useRef(false)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      if (hintTimer.current) clearTimeout(hintTimer.current)
    },
    [],
  )

  const start = () => {
    if (timer.current || done.current) return
    setHolding(true)
    setShowHint(false)
    timer.current = setTimeout(() => {
      timer.current = null
      done.current = true
      onConfirm()
    }, HOLD_MS)
  }

  const stop = () => {
    if (!timer.current) return
    clearTimeout(timer.current)
    timer.current = null
    setHolding(false)
    // A press that let go too early says what the item wants.
    setShowHint(true)
    if (hintTimer.current) clearTimeout(hintTimer.current)
    hintTimer.current = setTimeout(() => setShowHint(false), HINT_MS)
  }

  const isHoldKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter'

  return (
    <>
      {/* The menu stays open: a click selects nothing here, the hold does. */}
      <TldrawUiDropdownMenuItem noClose>
        <TldrawUiButton
          type="menu"
          className="ca-menu-danger ca-hold"
          aria-label={hint}
          data-holding={holding}
          style={{ '--ca-hold-ms': `${HOLD_MS}ms` } as React.CSSProperties}
          onPointerDown={(e) => {
            if (e.button === 0) start()
          }}
          onPointerUp={stop}
          onPointerLeave={stop}
          onPointerCancel={stop}
          onBlur={stop}
          onKeyDown={(e) => {
            if (isHoldKey(e) && !e.repeat) start()
          }}
          onKeyUp={(e) => {
            if (isHoldKey(e)) stop()
          }}
        >
          <span className="ca-hold__fill" aria-hidden />
          <TldrawUiButtonLabel>{showHint ? hint : label}</TldrawUiButtonLabel>
        </TldrawUiButton>
      </TldrawUiDropdownMenuItem>
      <span role="status" className="ca-visually-hidden">
        {showHint ? hint : ''}
      </span>
    </>
  )
}
