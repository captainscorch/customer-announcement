import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ContainerProvider, DefaultDialogs, TldrawUiContextProvider, type TLUiAssetUrlOverrides } from 'tldraw'
import pauseIcon from '../assets/icons/pause.svg?no-inline'
import playIcon from '../assets/icons/play.svg?no-inline'
import { DeletionsProvider } from './deletions'
import { DatabaseNotice } from './databaseNotice'
import { AppToastsProvider } from './toasts'

type AppTheme = 'light' | 'dark'
/** What the user picked: one of the two themes, or whatever the system shows. */
export type ColorScheme = AppTheme | 'system'

const THEME_KEY = 'customer-announcement-app-theme-v1'
const MORE_OPTIONS_KEY = 'customer-announcement-more-options-v1'

const tldrawAssetUrls = getAssetUrlsByImport()

/**
 * tldraw's assets served by the app instead of tldraw's CDN, plus `play` and `pause`, which tldraw's
 * set lacks, drawn like its icons (30 px grid, 2 px stroke, round ends).
 */
const assetUrls: TLUiAssetUrlOverrides = {
  ...tldrawAssetUrls,
  icons: { ...tldrawAssetUrls.icons, play: playIcon, pause: pauseIcon },
}

interface AppThemeValue {
  /** The theme on screen. */
  theme: AppTheme
  /** The choice behind it. */
  colorScheme: ColorScheme
  setColorScheme: (scheme: ColorScheme) => void
}

const AppThemeContext = createContext<AppThemeValue | null>(null)

/** The interface theme. The video's own theme is a project setting and independent of this. */
export function useAppTheme() {
  const ctx = useContext(AppThemeContext)
  if (!ctx) throw new Error('useAppTheme must be used inside <AppShell>')
  return ctx
}

interface MoreOptionsValue {
  moreOptions: boolean
  setMoreOptions: (on: boolean) => void
}

const MoreOptionsContext = createContext<MoreOptionsValue | null>(null)

/** Whether the editor shows every control. Off by default, so the options that most easily take a video off brand stay away. */
export function useMoreOptions() {
  const ctx = useContext(MoreOptionsContext)
  if (!ctx) throw new Error('useMoreOptions must be used inside <AppShell>')
  return ctx
}

function storedMoreOptions(): boolean {
  try {
    return localStorage.getItem(MORE_OPTIONS_KEY) === 'on'
  } catch {
    return false
  }
}

/** Light unless dark or "System" was chosen: a first visit opens in tldraw's default. */
function storedScheme(): ColorScheme {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    return stored === 'dark' || stored === 'system' ? stored : 'light'
  } catch {
    return 'light'
  }
}

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)')

/** Lets tldraw's UI run without an editor: a `.tl-container` in `ContainerProvider`, and `TldrawUiContextProvider`. */
export function AppShell({ children }: { children: ReactNode }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [colorScheme, setScheme] = useState<ColorScheme>(storedScheme)
  const [systemIsDark, setSystemIsDark] = useState(() => systemDark().matches)
  const [keyboard, setKeyboard] = useState(false)
  const [moreOptions, setMore] = useState(storedMoreOptions)
  const theme: AppTheme = colorScheme === 'system' ? (systemIsDark ? 'dark' : 'light') : colorScheme

  useEffect(() => {
    const query = systemDark()
    const onChange = () => setSystemIsDark(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  const setColorScheme = useCallback((next: ColorScheme) => {
    setScheme(next)
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      // Private mode: the theme lasts for this visit only.
    }
  }, [])

  const setMoreOptions = useCallback((on: boolean) => {
    setMore(on)
    try {
      localStorage.setItem(MORE_OPTIONS_KEY, on ? 'on' : 'off')
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
  }, [])

  // tldraw shows focus rings only while the keyboard is in use, as its FocusManager does.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || e.key.startsWith('Arrow')) setKeyboard(true)
    }
    const onPointer = () => setKeyboard(false)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [])

  // A stray drop would be opened by the browser in place of the app; drop zones preventDefault, the rest ends here.
  useEffect(() => {
    const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const onDragOver = (e: DragEvent) => {
      if (e.defaultPrevented || !carriesFiles(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = 'none'
    }
    const onDrop = (e: DragEvent) => {
      if (!e.defaultPrevented && carriesFiles(e)) e.preventDefault()
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  const themeContext = useMemo(() => ({ theme, colorScheme, setColorScheme }), [theme, colorScheme, setColorScheme])
  const moreContext = useMemo(() => ({ moreOptions, setMoreOptions }), [moreOptions, setMoreOptions])
  const className = [
    'tl-container',
    `tl-theme__${theme}`,
    'tl-container__focused',
    keyboard ? '' : 'tl-container__no-focus-ring',
    'ca-app',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div ref={setContainer} className={className} data-color-mode={theme}>
      {container && (
        <ContainerProvider container={container}>
          <TldrawUiContextProvider assetUrls={assetUrls} locale="en">
            <AppThemeContext.Provider value={themeContext}>
              <MoreOptionsContext.Provider value={moreContext}>
                <AppToastsProvider>
                  <DatabaseNotice />
                  <DeletionsProvider>{children}</DeletionsProvider>
                </AppToastsProvider>
                <DefaultDialogs />
              </MoreOptionsContext.Provider>
            </AppThemeContext.Provider>
          </TldrawUiContextProvider>
        </ContainerProvider>
      )}
    </div>
  )
}
