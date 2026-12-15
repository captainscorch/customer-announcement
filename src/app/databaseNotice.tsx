import { useEffect } from 'react'
import { databaseState, onDatabaseState, type DatabaseState } from '../lib/db'
import { useAppToasts } from './toasts'

const ID = 'database'

/** A sticky toast while another tab stands in the way of the database (see `DatabaseState`). */
export function DatabaseNotice() {
  const toasts = useAppToasts()

  useEffect(() => {
    const show = (state: DatabaseState) => {
      if (state === 'open') return void toasts.close(ID)
      if (state === 'blocked') return toasts.show({ id: ID, sticky: true, title: 'Close other tabs of this app to finish updating' })
      toasts.show({
        id: ID,
        sticky: true,
        // One row, as every toast here: the Reload button says the rest.
        title: 'Newer version open in another tab',
        action: { label: 'Reload', onClick: () => location.reload() },
      })
    }
    show(databaseState())
    return onDatabaseState(show)
  }, [toasts])

  return null
}
