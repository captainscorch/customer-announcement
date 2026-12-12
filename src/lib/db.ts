import { openDB, type DBSchema } from 'idb'
import { DEFAULT_SETTINGS, UNTITLED, isLegacySettings, normalizeSettings, type Settings } from './settings'
import type { ProjectRecord } from './types'

/** A project as it sits in the database: its settings may still have the prototype's shape. */
type StoredProject = Omit<ProjectRecord, 'settings'> & { settings: unknown }

interface Schema extends DBSchema {
  projects: { key: string; value: StoredProject }
  logos: { key: string; value: Blob }
}

const dbPromise = openDB<Schema>('logo-loops', 1, {
  upgrade(db) {
    db.createObjectStore('projects', { keyPath: 'id' })
    db.createObjectStore('logos')
  },
})

function fromStore(stored: StoredProject): ProjectRecord {
  return { ...stored, settings: normalizeSettings(stored.settings) }
}

/**
 * Rewrites projects saved by the prototype with today's settings. Runs when projects are read, so
 * it needs no database version bump and an older build can still open the same database.
 */
async function migrateLegacy(stored: StoredProject[]): Promise<void> {
  const legacy = stored.filter((p) => isLegacySettings(p.settings))
  if (!legacy.length) return
  const db = await dbPromise
  const tx = db.transaction('projects', 'readwrite')
  for (const p of legacy) tx.store.put(fromStore(p))
  await tx.done
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const db = await dbPromise
  const all = await db.getAll('projects')
  await migrateLegacy(all)
  return all.map(fromStore).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getProject(id: string): Promise<ProjectRecord | undefined> {
  const db = await dbPromise
  const p = await db.get('projects', id)
  if (!p) return undefined
  await migrateLegacy([p])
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
    logoName: null,
    thumbnail: null,
  }
  const db = await dbPromise
  await db.put('projects', project)
  return project
}

export async function updateProject(
  id: string,
  patch: Partial<Omit<ProjectRecord, 'id' | 'settings'>> & { settings?: Settings },
): Promise<void> {
  const db = await dbPromise
  const tx = db.transaction('projects', 'readwrite')
  const existing = await tx.store.get(id)
  if (!existing) return
  await tx.store.put({ ...existing, ...patch, updatedAt: Date.now() })
  await tx.done
}

export async function renameProject(id: string, name: string): Promise<void> {
  await updateProject(id, { name: name.trim() || UNTITLED })
}

export async function deleteProject(id: string): Promise<void> {
  const db = await dbPromise
  const tx = db.transaction(['projects', 'logos'], 'readwrite')
  await tx.objectStore('projects').delete(id)
  await tx.objectStore('logos').delete(id)
  await tx.done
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
    name: `${source.name} copy`,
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
