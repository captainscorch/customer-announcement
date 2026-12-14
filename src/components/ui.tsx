/**
 * The sidebar's controls, composed from tldraw's own UI components. The pickers follow the
 * structure of tldraw's style panel (toolbar, toggle group, icon toggle items), which itself needs
 * an editor and so cannot be mounted here.
 */
import { DropdownMenu } from 'radix-ui'
import { Children, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiButtonLabel,
  TldrawUiDropdownMenuContent,
  TldrawUiDropdownMenuRoot,
  TldrawUiDropdownMenuTrigger,
  TldrawUiGrid,
  TldrawUiIcon,
  TldrawUiRow,
  TldrawUiShowTooltipsProvider,
  TldrawUiSlider,
  TldrawUiToolbar,
  TldrawUiToolbarToggleGroup,
  TldrawUiToolbarToggleItem,
  type TLUiButtonProps,
  type TLUiSliderProps,
  type TLUiIconType,
} from 'tldraw'
import { paletteColorValue } from '../app/engineAdapter'
import { PALETTE_COLORS, type PaletteColor, type Settings } from '../lib/settings'

export function Section({
  title,
  children,
  onReset,
  aside,
}: {
  title: string
  children: ReactNode
  /** Given only while the section differs from its defaults. */
  onReset?: () => void
  aside?: ReactNode
}) {
  // A section whose every control is hidden for the current style is left out, header and all:
  // a title over nothing says that something failed to load.
  if (Children.toArray(children).length === 0) return null
  return (
    <section className="ca-section">
      <header className="ca-section__header">
        <h3 className="ca-section__title">{title}</h3>
        {aside && <span className="ca-section__aside">{aside}</span>}
        {onReset && (
          <TldrawUiButton
            type="icon"
            className="ca-section__reset"
            title={`Reset ${title.toLowerCase()} to default`}
            tooltip={`Reset ${title.toLowerCase()} to default`}
            onClick={onReset}
          >
            <TldrawUiButtonIcon icon="undo" small />
          </TldrawUiButton>
        )}
      </header>
      <div className="ca-section__body">{children}</div>
    </section>
  )
}

/** A label on the left, its control on the right. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ca-row">
      <span className="ca-row__label">{label}</span>
      <div className="ca-row__control">{children}</div>
    </div>
  )
}

export interface PickerItem<T extends string> {
  value: T
  label: string
  /** Shown after the label inside the option, e.g. the colours an option uses. */
  extra?: ReactNode
  /** The option's tooltip, where it says more than its label. */
  hint?: string
  disabled?: boolean
}

/** One of a few options, each a tldraw icon. */
export function IconPicker<T extends string>({
  title,
  value,
  items,
  onChange,
}: {
  title: string
  value: T
  items: (PickerItem<T> & { icon: TLUiIconType })[]
  onChange: (value: T) => void
}) {
  return (
    <TldrawUiToolbar label={title}>
      <TldrawUiToolbarToggleGroup type="single" value={value} asChild>
        <TldrawUiRow>
          {items.map((item) => {
            const active = item.value === value
            return (
              <TldrawUiToolbarToggleItem
                key={item.value}
                type="icon"
                value={item.value}
                title={`${title} — ${item.label}`}
                aria-label={`${title} — ${item.label}`}
                data-state={active ? 'on' : 'off'}
                data-isactive={active}
                onClick={() => onChange(item.value)}
              >
                <TldrawUiButtonIcon icon={item.icon} />
              </TldrawUiToolbarToggleItem>
            )
          })}
        </TldrawUiRow>
      </TldrawUiToolbarToggleGroup>
    </TldrawUiToolbar>
  )
}

/** One of a few options, each a word. */
export function TextPicker<T extends string>({
  title,
  value,
  items,
  onChange,
  stretch,
  className,
}: {
  title: string
  value: T
  items: PickerItem<T>[]
  onChange: (value: T) => void
  /** Spread the options over the full width. */
  stretch?: boolean
  className?: string
}) {
  const classes = ['ca-text-picker', stretch && 'ca-text-picker--stretch', className].filter(Boolean).join(' ')
  return (
    <TldrawUiToolbar label={title} className={classes}>
      <TldrawUiToolbarToggleGroup type="single" value={value} asChild>
        <TldrawUiRow>
          {items.map((item) => {
            const active = item.value === value
            return (
              <TldrawUiToolbarToggleItem
                key={item.value}
                type="icon"
                value={item.value}
                aria-label={`${title} — ${item.label}${item.hint ? `, ${item.hint}` : ''}`}
                tooltip={item.hint}
                // Radix's toggle item takes `disabled`; tldraw's props type does not list it.
                {...(item.disabled ? { disabled: true, 'data-disabled': '' } : {})}
                data-state={active ? 'on' : 'off'}
                data-isactive={active}
                onClick={() => !item.disabled && onChange(item.value)}
              >
                <TldrawUiButtonLabel>{item.label}</TldrawUiButtonLabel>
                {item.extra}
              </TldrawUiToolbarToggleItem>
            )
          })}
        </TldrawUiRow>
      </TldrawUiToolbarToggleGroup>
    </TldrawUiToolbar>
  )
}

export interface MenuPickerItem<T extends string> extends PickerItem<T> {
  /** What the option is, in a word or two, after its label. */
  detail?: string
  disabled?: boolean
}

/**
 * One of a few options as a menu: a compact button that states the current value and opens
 * tldraw's dropdown with every option and a check on the one in use. For a choice that is made
 * rarely, where a row of buttons would spell out every option all the time. The options are a
 * radio group; picking one closes the menu, like a select.
 */
export function MenuPicker<T extends string>({
  id,
  title,
  value,
  items,
  onChange,
  side = 'bottom',
  align = 'end',
  className,
}: {
  /** Names the menu among tldraw's open menus. */
  id: string
  title: string
  value: T
  items: MenuPickerItem<T>[]
  onChange: (value: T) => void
  side?: 'top' | 'bottom'
  align?: 'start' | 'center' | 'end'
  className?: string
}) {
  const current = items.find((item) => item.value === value) ?? items[0]
  return (
    <TldrawUiDropdownMenuRoot id={id}>
      <TldrawUiDropdownMenuTrigger>
        <TldrawUiButton
          type="normal"
          className={className ? `ca-menu-picker ${className}` : 'ca-menu-picker'}
          title={`${title} — ${current.label}`}
        >
          <TldrawUiButtonLabel>{current.label}</TldrawUiButtonLabel>
          {/* What says "this opens a list". */}
          <TldrawUiButtonIcon icon="chevron-down" small />
        </TldrawUiButton>
      </TldrawUiDropdownMenuTrigger>
      <TldrawUiDropdownMenuContent className="ca-menu ca-menu--picker" side={side} align={align} alignOffset={4} sideOffset={side === 'top' ? 8 : 0}>
        <DropdownMenu.RadioGroup className="tlui-menu__group" aria-label={title} value={value} onValueChange={(next) => onChange(next as T)}>
          {items.map((item) => (
            <DropdownMenu.RadioItem
              key={item.value}
              value={item.value}
              disabled={item.disabled}
              className="tlui-button tlui-button__menu tlui-button__checkbox"
            >
              <TldrawUiIcon small icon={item.value === value ? 'check' : 'none'} label="" aria-hidden />
              <span className="tlui-button__label">
                {item.label}
                {item.detail && <span className="ca-menu-picker__detail"> · {item.detail}</span>}
              </span>
            </DropdownMenu.RadioItem>
          ))}
        </DropdownMenu.RadioGroup>
      </TldrawUiDropdownMenuContent>
    </TldrawUiDropdownMenuRoot>
  )
}

const COLOR_LABELS: Record<PaletteColor, string> = {
  black: 'Black',
  grey: 'Grey',
  'light-violet': 'Light violet',
  violet: 'Violet',
  blue: 'Blue',
  'light-blue': 'Light blue',
  yellow: 'Yellow',
  orange: 'Orange',
  green: 'Green',
  'light-green': 'Light green',
  'light-red': 'Light red',
  red: 'Red',
}

/** tldraw's twelve colors, drawn the way its style panel draws them. */
export function PalettePicker({
  value,
  theme,
  onChange,
}: {
  value: PaletteColor
  theme: Settings['theme']
  onChange: (value: PaletteColor) => void
}) {
  return (
    <TldrawUiToolbar label="Color" orientation="grid" className="ca-palette">
      <TldrawUiToolbarToggleGroup type="single" value={value} asChild>
        <TldrawUiGrid>
          {PALETTE_COLORS.map((color) => {
            const active = color === value
            return (
              <TldrawUiToolbarToggleItem
                key={color}
                type="icon"
                value={color}
                title={`Color — ${COLOR_LABELS[color]}`}
                aria-label={`Color — ${COLOR_LABELS[color]}`}
                data-state={active ? 'on' : 'off'}
                data-isactive={active}
                style={{ color: paletteColorValue(color, theme) }}
                onClick={() => onChange(color)}
              >
                <TldrawUiButtonIcon icon="color" />
              </TldrawUiToolbarToggleItem>
            )
          })}
        </TldrawUiGrid>
      </TldrawUiToolbarToggleGroup>
    </TldrawUiToolbar>
  )
}

/** An on/off row with tldraw's switch at the trailing edge. */
export function Toggle({
  label,
  detail,
  leading,
  checked,
  onChange,
}: {
  label: ReactNode
  /** A second, quieter line. */
  detail?: ReactNode
  /** Something in front of the label, such as an icon. */
  leading?: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <TldrawUiButton
      type="menu"
      className={detail ? 'ca-toggle ca-toggle--detail' : 'ca-toggle'}
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
    >
      {leading}
      <span className="ca-toggle__text">
        <span className="tlui-button__label">{label}</span>
        {detail && <span className="ca-toggle__detail">{detail}</span>}
      </span>
      {/* The state is in aria-checked, so the switch itself stays out of the button's name. */}
      <TldrawUiIcon icon={checked ? 'toggle-on' : 'toggle-off'} label="" aria-hidden />
    </TldrawUiButton>
  )
}

/**
 * tldraw's slider without its tooltip. The tooltip repeats title and value ("Timeline — 5.5 s"), and
 * every slider here shows its value right beside it; it also hangs on the whole track, away from the
 * thumb. The thumb keeps the same text as its accessible name.
 *
 * tldraw's slider counts in steps, so a screen reader would read "40" for a size of 100 %. The
 * label, which is the value as it is shown, becomes the thumb's `aria-valuetext`.
 */
export function QuietSlider(props: TLUiSliderProps) {
  const thumb = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (props.label) thumb.current?.setAttribute('aria-valuetext', props.label)
  })
  return (
    <TldrawUiShowTooltipsProvider showTooltips={false}>
      <TldrawUiSlider ref={thumb} {...props} />
    </TldrawUiShowTooltipsProvider>
  )
}

export interface SliderMark {
  value: number
  /** One or two letters under the tick. */
  label: string
  /** The mark in words, for its tooltip and for screen readers. */
  name: string
}

/** Two presses closer together than this are a double click. */
const DOUBLE_CLICK_MS = 400

/** Width of tldraw's slider thumb and the padding of its container, which the marks are placed by. */
const THUMB = 18
const SLIDER_PADDING = 12

/**
 * A stepped slider with its value next to it, and optionally marks: ticks with a label under the
 * track. A thumb dragged within `snap` of a mark lands on it, and a click on a label goes there.
 * The arrow keys do not snap, so every step stays within reach: one step, ten with Shift (Radix's
 * own larger step). A double click goes back to `resetTo`, where one is given.
 */
export function ValueSlider({
  title,
  value,
  min,
  max,
  step,
  format,
  onChange,
  marks,
  snap = 0,
  valueText = format,
  resetTo,
}: {
  title: string
  value: number
  min: number
  max: number
  step: number
  format: (value: number) => string
  onChange: (value: number) => void
  marks?: readonly SliderMark[]
  snap?: number
  /** The value as a screen reader says it, where that is more than `format` shows ("Medium, 100%"). */
  valueText?: (value: number) => string
  /** A double click on the slider goes back to this value. */
  resetTo?: number
}) {
  const steps = Math.round((max - min) / step)
  const index = Math.round((value - min) / step)
  // Set while a pointer is down on the slider: only a drag or a click on the track snaps.
  const dragging = useRef(false)
  const isAt = (mark: SliderMark) => Math.abs(mark.value - value) < step / 2
  // A double click, counted from the presses: Radix takes the pointer's default, and with it the
  // browser's own click and double click events.
  const lastPress = useRef({ at: 0, x: 0, y: 0 })
  const onPress = (e: ReactPointerEvent) => {
    const last = lastPress.current
    const twice = e.timeStamp - last.at < DOUBLE_CLICK_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 6
    lastPress.current = twice ? { at: 0, x: 0, y: 0 } : { at: e.timeStamp, x: e.clientX, y: e.clientY }
    if (!twice || resetTo === undefined || Math.abs(value - resetTo) < step / 2) return
    // The second press would move the thumb to where it is: the reset comes after it.
    requestAnimationFrame(() => onChange(resetTo))
  }

  const slider = (
    <QuietSlider
      title={title}
      label={valueText(value)}
      steps={steps}
      value={index}
      onValueChange={(i) => {
        const next = Number((min + i * step).toFixed(4))
        const near = dragging.current ? marks?.find((mark) => Math.abs(mark.value - next) <= snap + 1e-6) : undefined
        onChange(near ? near.value : next)
      }}
    />
  )

  return (
    <div className="ca-slider" onPointerDownCapture={resetTo === undefined ? undefined : onPress}>
      {marks ? (
        <div
          className="ca-slider__marked"
          onPointerDownCapture={() => (dragging.current = true)}
          onPointerUpCapture={() => (dragging.current = false)}
          onPointerCancelCapture={() => (dragging.current = false)}
          onKeyDownCapture={() => (dragging.current = false)}
        >
          {slider}
          <div className="ca-slider__marks">
            {marks.map((mark) => {
              const share = (mark.value - min) / (max - min)
              // Where the thumb's center is at this value: the thumb stays inside the track.
              const left = `calc(${SLIDER_PADDING + THUMB / 2}px + ${share} * (100% - ${SLIDER_PADDING * 2 + THUMB}px))`
              return (
                <button
                  key={mark.label}
                  type="button"
                  className="ca-slider__mark"
                  style={{ left }}
                  aria-label={`${title} — ${mark.name}, ${format(mark.value)}`}
                  aria-pressed={isAt(mark)}
                  onPointerDownCapture={(e) => e.stopPropagation()}
                  onClick={() => onChange(mark.value)}
                >
                  {mark.label}
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        slider
      )}
      <span className="ca-slider__value">{format(value)}</span>
    </div>
  )
}

/** tldraw's active-tool look, for the one main action on a screen. */
export function SolidButton({ className, children, ...props }: Omit<TLUiButtonProps, 'type'>) {
  return (
    <TldrawUiButton type="normal" className={className ? `ca-solid ${className}` : 'ca-solid'} {...props}>
      {children}
    </TldrawUiButton>
  )
}

/** A short message inside a section, with at most two ways out: the first is the one suggested, in tldraw's primary color. */
export function Notice({
  tone = 'info',
  children,
  actions,
}: {
  tone?: 'info' | 'warning' | 'danger'
  children: ReactNode
  actions?: { label: string; onClick: () => void }[]
}) {
  const icon: TLUiIconType = tone === 'info' ? 'info-circle' : 'warning-triangle'
  return (
    <div className={`ca-notice ca-notice--${tone}`} role={tone === 'info' ? 'note' : 'alert'}>
      <TldrawUiIcon icon={icon} label="" small />
      <div className="ca-notice__body">
        <p>{children}</p>
        {actions && actions.length > 0 && (
          <div className="ca-notice__actions">
            {actions.map((action, i) => (
              <TldrawUiButton key={action.label} type={i === 0 ? 'primary' : 'normal'} className="ca-notice__action" onClick={action.onClick}>
                <TldrawUiButtonLabel>{action.label}</TldrawUiButtonLabel>
              </TldrawUiButton>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** A rectangle in the format's own proportions. */
export function FormatIcon({ width, height }: { width: number; height: number }) {
  const max = 16
  const scale = max / Math.max(width, height)
  return (
    <span className="ca-format-icon" aria-hidden>
      <span style={{ width: Math.round(width * scale), height: Math.round(height * scale) }} />
    </span>
  )
}
