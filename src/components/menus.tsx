/** Menu content from tldraw's own main-menu items, with tldraw's translations. */
import { TldrawUiMenuCheckboxItem, TldrawUiMenuContextProvider, TldrawUiMenuGroup, TldrawUiMenuSubmenu, type TLUiTranslationKey } from 'tldraw'
import { useAppTheme, type ColorScheme } from '../app/AppShell'

const COLOR_SCHEMES: { scheme: ColorScheme; label: TLUiTranslationKey }[] = [
  { scheme: 'light', label: 'theme.light' },
  { scheme: 'dark', label: 'theme.dark' },
  { scheme: 'system', label: 'theme.system' },
]

/** tldraw's theme menu on the app's own preference: `ColorSchemeMenu` reads an editor, which these pages lack. */
function ColorSchemeMenu() {
  const { colorScheme, setColorScheme } = useAppTheme()
  return (
    <TldrawUiMenuSubmenu id="color-scheme" label="menu.theme">
      <TldrawUiMenuGroup id="color-schemes">
        {COLOR_SCHEMES.map(({ scheme, label }) => (
          <TldrawUiMenuCheckboxItem
            key={scheme}
            id={`color-scheme-${scheme}`}
            label={label}
            checked={scheme === colorScheme}
            readonlyOk
            onSelect={() => setColorScheme(scheme)}
          />
        ))}
      </TldrawUiMenuGroup>
    </TldrawUiMenuSubmenu>
  )
}

/** The app's one preference, "Theme", at the menu's top level: a "Preferences" submenu around one item is a level too many. */
export function PreferenceItems() {
  return (
    <TldrawUiMenuContextProvider type="menu" sourceId="main-menu">
      <TldrawUiMenuGroup id="preferences">
        <ColorSchemeMenu />
      </TldrawUiMenuGroup>
    </TldrawUiMenuContextProvider>
  )
}
