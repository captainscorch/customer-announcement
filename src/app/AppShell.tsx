import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ContainerProvider, DefaultDialogs, TldrawUiContextProvider, type TLUiAssetUrlOverrides } from 'tldraw'
import pauseIcon from '../assets/icons/pause.svg?no-inline'
import playIcon from '../assets/icons/play.svg?no-inline'
import { DeletionsProvider } from './deletions'

export type AppTheme = 'light' | 'dark'
/** What the user picked: one of the two themes, or whatever the system shows. */
export type ColorScheme = AppTheme | 'system'

const THEME_KEY = 'customer-announcement-app-theme-v1'

const tldrawAssetUrls = getAssetUrlsByImport()

/**
 * tldraw's icons, fonts and translations, served by this app instead of tldraw's CDN, plus the
 * app's own icons. There are two, `play` and `pause`, because tldraw's set has neither. They are
 * drawn the way tldraw's are (30 px grid, 2 px stroke, round ends) and registered beside them, so
 * every tldraw component shows them like any other icon.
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

/** Light unless something else was chosen, as before there was a choice of "System". */
function storedScheme(): ColorScheme {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    return stored === 'dark' || stored === 'system' ? stored : 'light'
  } catch {
    return 'light'
  }
}

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)')

/**
 * Lets tldraw's UI components run without an editor. They need three things a `<Tldraw>` normally
 * gives them: a `.tl-container` element that carries the theme tokens and hosts menus and dialogs,
 * that element in `ContainerProvider`, and `TldrawUiContextProvider` for icons, tooltips, dialogs,
 * toasts and translations.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [colorScheme, setScheme] = useState<ColorScheme>(storedScheme)
  const [systemIsDark, setSystemIsDark] = useState(() => systemDark().matches)
  const [keyboard, setKeyboard] = useState(false)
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

  const themeContext = useMemo(() => ({ theme, colorScheme, setColorScheme }), [theme, colorScheme, setColorScheme])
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
              <DeletionsProvider>{children}</DeletionsProvider>
              <DefaultDialogs />
            </AppThemeContext.Provider>
          </TldrawUiContextProvider>
        </ContainerProvider>
      )}
    </div>
  )
}
