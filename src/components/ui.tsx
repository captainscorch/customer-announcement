/**
 * The sidebar's controls, composed from tldraw's own UI components. The pickers follow the
 * structure of tldraw's style panel (toolbar, toggle group, icon toggle items), which itself needs
 * an editor and so cannot be mounted here.
 */
import type { ReactNode } from 'react'
import {
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiButtonLabel,
  TldrawUiGrid,
  TldrawUiIcon,
  TldrawUiRow,
  TldrawUiSlider,
  TldrawUiToolbar,
  TldrawUiToolbarToggleGroup,
  TldrawUiToolbarToggleItem,
  type TLUiButtonProps,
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
                aria-label={`${title} — ${item.label}`}
                data-state={active ? 'on' : 'off'}
                data-isactive={active}
                onClick={() => onChange(item.value)}
              >
                <TldrawUiButtonLabel>{item.label}</TldrawUiButtonLabel>
              </TldrawUiToolbarToggleItem>
            )
          })}
        </TldrawUiRow>
      </TldrawUiToolbarToggleGroup>
    </TldrawUiToolbar>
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

/** tldraw's twelve colours, drawn the way its style panel draws them. */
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

/** A stepped slider with its value next to it. */
export function ValueSlider({
  title,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  title: string
  value: number
  min: number
  max: number
  step: number
  format: (value: number) => string
  onChange: (value: number) => void
}) {
  const steps = Math.round((max - min) / step)
  const index = Math.round((value - min) / step)
  return (
    <div className="ca-slider">
      <TldrawUiSlider
        title={title}
        label={format(value)}
        steps={steps}
        value={index}
        onValueChange={(i) => onChange(Number((min + i * step).toFixed(4)))}
      />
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

/** A short message inside a section, with an optional way out. */
export function Notice({
  tone = 'info',
  children,
  action,
}: {
  tone?: 'info' | 'warning' | 'danger'
  children: ReactNode
  action?: { label: string; onClick: () => void }
}) {
  const icon: TLUiIconType = tone === 'info' ? 'info-circle' : 'warning-triangle'
  return (
    <div className={`ca-notice ca-notice--${tone}`} role={tone === 'info' ? 'note' : 'alert'}>
      <TldrawUiIcon icon={icon} label="" small />
      <div className="ca-notice__body">
        <p>{children}</p>
        {action && (
          <TldrawUiButton type="primary" className="ca-notice__action" onClick={action.onClick}>
            <TldrawUiButtonLabel>{action.label}</TldrawUiButtonLabel>
          </TldrawUiButton>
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
