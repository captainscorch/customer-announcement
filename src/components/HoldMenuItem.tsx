import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { TldrawUiButton, TldrawUiButtonLabel, TldrawUiDropdownMenuItem } from 'tldraw'
import { StableText } from './ui'

/** How long the item has to be held. Long enough to be a decision, short enough not to be a wait. */
const HOLD_MS = 900
/** How long the item says what it wants after a press that let go too early. */
const HINT_MS = 2000

/**
 * A press that acts after a hold (pointer, Space or Enter) instead of a confirm dialog people learn
 * to click through. With `again`, the control can be held once more after it acted; without, it
 * stays spent, for a menu closing over the item it deleted.
 */
function useHold(onConfirm: () => void, again = false) {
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
      if (again) setHolding(false)
      else done.current = true
      onConfirm()
    }, HOLD_MS)
  }

  const stop = () => {
    if (!timer.current) return
    clearTimeout(timer.current)
    timer.current = null
    setHolding(false)
    setShowHint(true)
    if (hintTimer.current) clearTimeout(hintTimer.current)
    hintTimer.current = setTimeout(() => setShowHint(false), HINT_MS)
  }

  const isHoldKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter'

  return {
    showHint,
    holdProps: {
      'data-holding': holding,
      style: { '--ca-hold-ms': `${HOLD_MS}ms` } as CSSProperties,
      onPointerDown: (e: PointerEvent) => {
        if (e.button === 0) start()
      },
      onPointerUp: stop,
      onPointerLeave: stop,
      onPointerCancel: stop,
      onBlur: stop,
      onKeyDown: (e: KeyboardEvent) => {
        if (isHoldKey(e) && !e.repeat) start()
      },
      onKeyUp: (e: KeyboardEvent) => {
        if (isHoldKey(e)) stop()
      },
    },
  }
}

/** An early release is announced in a live region beside the button, since nothing inside a button is. */
function HoldStatus({ hint, show }: { hint: string; show: boolean }) {
  return (
    <span role="status" className="ca-visually-hidden">
      {show ? hint : ''}
    </span>
  )
}

/** A destructive menu item that acts after a hold. Its name is `hint` ("Hold to delete"). */
export function HoldMenuItem({ label, hint, onConfirm }: { label: string; hint: string; onConfirm: () => void }) {
  const { showHint, holdProps } = useHold(onConfirm)
  return (
    <>
      {/* The menu stays open: a click selects nothing here, the hold does. */}
      <TldrawUiDropdownMenuItem noClose>
        <TldrawUiButton type="menu" className="ca-menu-danger ca-hold" aria-label={hint} {...holdProps}>
          <span className="ca-hold__fill" aria-hidden />
          <TldrawUiButtonLabel>{showHint ? hint : label}</TldrawUiButtonLabel>
        </TldrawUiButton>
      </TldrawUiDropdownMenuItem>
      <HoldStatus hint={hint} show={showHint} />
    </>
  )
}

/**
 * The same hold on a toolbar button, which stays and can be held again. Its name is `name`, the hint
 * its short form. The button keeps the width of the widest of label, hint and `reserve`.
 */
export function HoldButton({
  label,
  hint,
  name,
  reserve = [],
  disabled,
  onConfirm,
}: {
  label: string
  hint: string
  name: string
  reserve?: readonly string[]
  disabled?: boolean
  onConfirm: () => void
}) {
  const { showHint, holdProps } = useHold(onConfirm, true)
  return (
    <>
      <TldrawUiButton type="normal" className="ca-menu-danger ca-hold ca-hold--button" aria-label={name} disabled={disabled} {...holdProps}>
        <span className="ca-hold__fill" aria-hidden />
        <TldrawUiButtonLabel>
          <StableText text={showHint ? hint : label} reserve={[...new Set([label, hint, ...reserve])]} />
        </TldrawUiButtonLabel>
      </TldrawUiButton>
      <HoldStatus hint={name} show={showHint} />
    </>
  )
}
