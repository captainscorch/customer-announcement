/**
 * Menu content built from the items tldraw's own main menu is built from. They take their labels
 * from tldraw's translations and ask the menu context what kind of menu they are in.
 */
import { TldrawUiMenuCheckboxItem, TldrawUiMenuContextProvider, TldrawUiMenuGroup, TldrawUiMenuSubmenu, type TLUiTranslationKey } from 'tldraw'
import { useAppTheme, useMoreOptions, type ColorScheme } from '../app/AppShell'

const COLOR_SCHEMES: { scheme: ColorScheme; label: TLUiTranslationKey }[] = [
  { scheme: 'light', label: 'theme.light' },
  { scheme: 'dark', label: 'theme.dark' },
  { scheme: 'system', label: 'theme.system' },
]

/**
 * tldraw's own theme menu: "Theme" with Light, Dark and System, a check on the one in use. tldraw's
 * `ColorSchemeMenu` reads the choice from an editor, which these pages do not have, so this is the
 * same menu on the app's own preference. One of the three is always ticked, so the check's column is
 * never an empty gap, which a lone "Dark mode" checkbox left while it was off.
 */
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

/**
 * The app's preferences, the same in every menu of the app: "Theme" and "More options".
 *
 * Theme is an entry of the menu itself. tldraw keeps it one level down, under "Preferences", next
 * to a dozen other preferences; this app has two, and a submenu that holds little but another
 * submenu is a level too many.
 *
 * "More options" is tldraw's menu checkbox shown as a switch, as tldraw's own preferences are, so
 * its label lines up with the items around it. See `useMoreOptions` for what it shows.
 */
export function PreferenceItems() {
  const { moreOptions, setMoreOptions } = useMoreOptions()
  return (
    <TldrawUiMenuContextProvider type="menu" sourceId="main-menu">
      <TldrawUiMenuGroup id="preferences">
        <ColorSchemeMenu />
        <TldrawUiMenuCheckboxItem
          id="more-options"
          label="More options"
          toggle
          checked={moreOptions}
          readonlyOk
          onSelect={() => setMoreOptions(!moreOptions)}
        />
      </TldrawUiMenuGroup>
    </TldrawUiMenuContextProvider>
  )
}
