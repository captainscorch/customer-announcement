/**
 * Menu content built from the items tldraw's own main menu is built from. They take their labels
 * from tldraw's translations and ask the menu context what kind of menu they are in.
 */
import { TldrawUiMenuCheckboxItem, TldrawUiMenuContextProvider, TldrawUiMenuGroup, TldrawUiMenuSubmenu } from 'tldraw'
import { useAppTheme } from '../app/AppShell'

/** "Dark mode" as tldraw's preferences show a toggle: a checkbox item with a check while it is on. */
function DarkModeItem() {
  const { theme, setTheme } = useAppTheme()
  return (
    <TldrawUiMenuCheckboxItem
      id="toggle-dark-mode"
      label="action.toggle-dark-mode.menu"
      checked={theme === 'dark'}
      readonlyOk
      onSelect={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
    />
  )
}

/** The app's preferences, for a menu that holds nothing else. */
export function PreferencesItems() {
  return (
    <TldrawUiMenuContextProvider type="menu" sourceId="main-menu">
      <TldrawUiMenuGroup id="preferences-actions">
        <DarkModeItem />
      </TldrawUiMenuGroup>
    </TldrawUiMenuContextProvider>
  )
}

/**
 * The same preferences behind tldraw's "Preferences" submenu, for a menu with other items. In its
 * own list the check has its own column; among plain items an unticked one would read as a gap.
 */
export function PreferencesSubmenu() {
  return (
    <TldrawUiMenuContextProvider type="menu" sourceId="main-menu">
      <TldrawUiMenuGroup id="preferences">
        <TldrawUiMenuSubmenu id="preferences" label="menu.preferences">
          <TldrawUiMenuGroup id="preferences-actions">
            <DarkModeItem />
          </TldrawUiMenuGroup>
        </TldrawUiMenuSubmenu>
      </TldrawUiMenuGroup>
    </TldrawUiMenuContextProvider>
  )
}
