import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { DEFAULT_SETTINGS, UNTITLED, normalizeSettings, type Settings } from './settings'
import type { WordBreak } from '../engine/trace'
import { DEFAULT_EXPORT_CHOICES, normalizeExportChoices, type ExportChoices } from './export'
import type { ProjectRecord } from './types'

/** A project as it sits in the database: its settings are read through `normalizeSettings`, its export choices likewise. */
type StoredProject = Omit<ProjectRecord, 'settings' | 'exportChoices'> & { settings: unknown; exportChoices?: unknown }

interface Schema extends DBSchema {
  projects: { key: string; value: StoredProject }
  logos: { key: string; value: Blob }
  /** Where a logo's words meet, by a hash of the logo's picture (see `wordBreaks.ts`). Shared by every video with that logo. */
  readings: { key: string; value: WordBreak[] }
}

/**
 * What stands between this page and its database. `blocked`: the upgrade to this version waits for
 * another tab that still has an older version open; it goes on by itself once that tab closes.
 * `outdated`: a tab with a newer version asked this one to let go, and this page closed its
 * connection; it has to be reloaded.
 */
export type DatabaseState = 'open' | 'blocked' | 'outdated'

let state: DatabaseState = 'open'
const stateListeners = new Set<(state: DatabaseState) => void>()

function setState(next: DatabaseState) {
  if (state === next || state === 'outdated') return
  state = next
  for (const listener of stateListeners) listener(state)
}

export const databaseState = () => state

/** Calls back on every change of `databaseState`. Returns the unsubscribe. */
export function onDatabaseState(listener: (state: DatabaseState) => void): () => void {
  stateListeners.add(listener)
  return () => stateListeners.delete(listener)
}

const dbPromise = openDB<Schema>('logo-loops', 2, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) {
      db.createObjectStore('projects', { keyPath: 'id' })
      db.createObjectStore('logos')
    }
    if (oldVersion < 2) db.createObjectStore('readings')
  },
  // Another tab holds an older version open and did not let go. The open waits, and resolves
  // once that tab closes its connection.
  blocked: () => setState('blocked'),
  // A newer version wants to upgrade: let go at once, so that tab is not held up by this one.
  blocking: (_current, _next, event) => {
    ;(event.target as IDBDatabase).close()
    opened = null
    setState('outdated')
  },
})

/** The open database, for the one write that cannot wait for a promise: see `deleteProjectsOnExit`. */
let opened: IDBPDatabase<Schema> | null = null
void dbPromise.then(
  (db) => {
    if (state === 'outdated') return
    opened = db
    setState('open')
  },
  () => {},
)

function fromStore(stored: StoredProject): ProjectRecord {
  return { ...stored, settings: normalizeSettings(stored.settings), exportChoices: normalizeExportChoices(stored.exportChoices) }
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const db = await dbPromise
  const all = (await db.getAll('projects')).filter((p) => !p.deletedAt)
  return all.map(fromStore).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getProject(id: string): Promise<ProjectRecord | undefined> {
  const db = await dbPromise
  const p = await db.get('projects', id)
  if (!p || p.deletedAt) return undefined
  return fromStore(p)
}

export async function createProject(name: string): Promise<ProjectRecord> {
  const now = Date.now()
  const project: ProjectRecord = {
    id: crypto.randomUUID(),
    name: name.trim() || UNTITLED,
    createdAt: now,
    updatedAt: now,
    settings: structuredClone(DEFAULT_SETTINGS),
    exportChoices: { ...DEFAULT_EXPORT_CHOICES },
    logoName: null,
    thumbnail: null,
  }
  const db = await dbPromise
  await db.put('projects', project)
  return project
}

/** Fired on `window` with the project's id whenever a project is written, so a list on show can read it again. */
export const PROJECT_CHANGED = 'ca:project-changed'

export async function updateProject(
  id: string,
  patch: Partial<Omit<ProjectRecord, 'id' | 'settings' | 'exportChoices'>> & { settings?: Settings; exportChoices?: ExportChoices },
): Promise<void> {
  const db = await dbPromise
  const tx = db.transaction('projects', 'readwrite')
  const existing = await tx.store.get(id)
  if (!existing) return
  await tx.store.put({ ...existing, ...patch, updatedAt: Date.now() })
  await tx.done
  window.dispatchEvent(new CustomEvent(PROJECT_CHANGED, { detail: id }))
}

export async function renameProject(id: string, name: string): Promise<void> {
  await updateProject(id, { name: name.trim() || UNTITLED })
}

/** Sets or clears the deleted mark without touching the "edited" time. False if the video is gone. */
async function markDeleted(id: string, deletedAt: number | undefined): Promise<boolean> {
  const db = await dbPromise
  const tx = db.transaction('projects', 'readwrite')
  const existing = await tx.store.get(id)
  if (existing) await tx.store.put({ ...existing, deletedAt })
  await tx.done
  return !!existing
}

/** Hides a video everywhere. It stays in the database until `deleteProject` or `purgeDeletedProjects`. */
export async function softDeleteProject(id: string): Promise<void> {
  await markDeleted(id, Date.now())
}

/** Brings a soft-deleted video back as it was. False if it has been removed for good meanwhile. */
export async function restoreProject(id: string): Promise<boolean> {
  return markDeleted(id, undefined)
}

/**
 * Removes for good what was soft-deleted before `before`. For the videos whose undo ran out
 * without this page seeing it: the tab was closed, or it crashed.
 */
export async function purgeDeletedProjects(before: number): Promise<void> {
  const db = await dbPromise
  const tx = db.transaction(['projects', 'logos'], 'readwrite')
  const projects = tx.objectStore('projects')
  for (const p of await projects.getAll()) {
    if (!p.deletedAt || p.deletedAt >= before) continue
    await projects.delete(p.id)
    await tx.objectStore('logos').delete(p.id)
  }
  await tx.done
}

/** Removes a video and its logo for good. */
export async function deleteProject(id: string): Promise<void> {
  const db = await dbPromise
  const tx = db.transaction(['projects', 'logos'], 'readwrite')
  await tx.objectStore('projects').delete(id)
  await tx.objectStore('logos').delete(id)
  await tx.done
}

/**
 * The same for a page that is going away. Nothing here waits: the deletes are queued and the
 * commit is asked for in the same turn, because a page that unloads runs no later one. The browser
 * may still drop it; `purgeDeletedProjects` picks up what is left at the next start.
 */
export function deleteProjectsOnExit(ids: string[]): void {
  if (!opened || !ids.length) return
  const tx = opened.transaction(['projects', 'logos'], 'readwrite')
  tx.done.catch(() => {})
  for (const id of ids) {
    void tx.objectStore('projects').delete(id)
    void tx.objectStore('logos').delete(id)
  }
  tx.commit()
}

/**
 * The name of a copy: "Acme copy", then "Acme copy 2", "Acme copy 3". A copy of a copy counts on
 * from the original's name instead of growing into "Acme copy copy".
 */
export function copyName(name: string, taken: Iterable<string>): string {
  const base = name.replace(/ copy(?: \d+)?$/, '')
  const names = new Set(taken)
  if (!names.has(`${base} copy`)) return `${base} copy`
  let n = 2
  while (names.has(`${base} copy ${n}`)) n++
  return `${base} copy ${n}`
}

export async function duplicateProject(id: string): Promise<ProjectRecord | undefined> {
  const db = await dbPromise
  const source = await db.get('projects', id)
  if (!source) return undefined
  const logo = await db.get('logos', id)
  const now = Date.now()
  const copy: ProjectRecord = {
    ...fromStore(source),
    id: crypto.randomUUID(),
    name: copyName(source.name, (await db.getAll('projects')).map((project) => project.name)),
    createdAt: now,
    updatedAt: now,
  }
  const tx = db.transaction(['projects', 'logos'], 'readwrite')
  await tx.objectStore('projects').put(copy)
  if (logo) await tx.objectStore('logos').put(logo, copy.id)
  await tx.done
  return copy
}

export async function getLogo(id: string): Promise<Blob | undefined> {
  const db = await dbPromise
  return db.get('logos', id)
}

export async function putLogo(id: string, blob: Blob): Promise<void> {
  const db = await dbPromise
  await db.put('logos', blob, id)
}

export async function getReading(key: string): Promise<WordBreak[] | undefined> {
  const db = await dbPromise
  return db.get('readings', key)
}

export async function putReading(key: string, breaks: WordBreak[]): Promise<void> {
  const db = await dbPromise
  await db.put('readings', breaks, key)
}
