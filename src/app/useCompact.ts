import { useSyncExternalStore } from 'react'

/**
 * Below this width there is no room for the settings beside the preview. The app is then for
 * looking at what is there: the dashboard lists the videos, a video plays and can be downloaded,
 * and nothing can be made or changed. The same number is in styles.css.
 */
export const COMPACT_BELOW = 760

const query = () => window.matchMedia(`(max-width: ${COMPACT_BELOW - 1}px)`)

function subscribe(onChange: () => void) {
  const media = query()
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

/** Whether the window is too narrow to edit in, see `COMPACT_BELOW`. Follows the window's size. */
export function useCompact(): boolean {
  return useSyncExternalStore(subscribe, () => query().matches)
}

/** What a narrow window says where the tools to make and change videos would be. */
export const COMPACT_NOTE = 'Editing works best on a larger screen'
