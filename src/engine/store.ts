import {
  AssetRecordType,
  b64Vecs,
  createShapeId,
  createUserId,
  DefaultColorStyle,
  DefaultDashStyle,
  DefaultFillStyle,
  DefaultSizeStyle,
  InstancePresenceRecordType,
  TLPOINTER_ID,
  toRichText,
  type Editor,
  type IndexKey,
  type TLAssetId,
  type TLDefaultColorStyle,
  type TLDefaultDashStyle,
  type TLDefaultFillStyle,
  type TLDefaultSizeStyle,
  type TLScribble,
  type TLShapeId,
  type TLShapePartial,
} from 'tldraw'
import type { PreparedLogo } from '../lib/logo'
import { round1 } from './motion'
import { fitNameTag } from './nametag'
import type { Pt } from './trace'

/**
 * The vocabulary scenes write frames with. Every helper makes one part of the
 * store equal to what it is given, so calling it twice changes nothing and no
 * frame depends on the one before it.
 */

export const LOGO_ASSET_ID = 'asset:logo' as TLAssetId
export const LOGO_SHAPE_ID = createShapeId('logo')

/** Run a frame's writes as one change that never reaches the undo stack. */
export function writeFrame(editor: Editor, write: () => void) {
  editor.run(write, { history: 'ignore' })
}

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/**
 * A z-order key for layer `i`. tldraw's own `getIndices()` adds jitter, which
 * would make the stacking depend on history.
 */
export function orderKey(i: number): IndexKey {
  const a = Math.floor(i / 3844) % 62
  const b = Math.floor(i / 62) % 62
  return `c${DIGITS[a]}${DIGITS[b]}${DIGITS[i % 62]}` as IndexKey
}

/** Make the page hold exactly these shapes. Unchanged shapes are not touched. */
export function setShapes(editor: Editor, shapes: TLShapePartial[]) {
  // Shapes written past the history leave a recorded round behind: its entries no longer fit the page.
  dropRound(editor)
  const wanted = new Set<TLShapeId>(shapes.map((shape) => shape.id))
  const stale = [...editor.getCurrentPageShapeIds()].filter((id) => !wanted.has(id))
  if (stale.length) editor.deleteShapes(stale)

  const create: TLShapePartial[] = []
  const update: TLShapePartial[] = []
  for (const shape of shapes) {
    const current = editor.getShape(shape.id)
    if (!current) create.push(shape)
    else if (differs(current, shape)) update.push(shape)
  }
  if (create.length) editor.createShapes(create)
  if (update.length) editor.updateShapes(update)
}

function differs(current: object, next: object): boolean {
  for (const [key, value] of Object.entries(next)) {
    const before = (current as Record<string, unknown>)[key]
    if (before === value) continue
    if (typeof value !== 'object' || value === null || typeof before !== 'object' || before === null) return true
    if (Array.isArray(value) ? JSON.stringify(before) !== JSON.stringify(value) : differs(before, value)) return true
  }
  return false
}

export interface StrokeStyle {
  color: TLDefaultColorStyle
  fill: TLDefaultFillStyle
  dash: TLDefaultDashStyle
  size: TLDefaultSizeStyle
}

const closedPaths = new WeakMap<Pt[], string>()

/**
 * Props of a real draw shape, as the draw tool writes them for mouse input.
 * `points` may be a whole loop (pass `closed`) or the part drawn so far. A
 * finished line that does not close is `complete` without being `closed`.
 */
export function drawProps(points: Pt[], style: StrokeStyle, closed: boolean, complete = closed) {
  let path = closed ? closedPaths.get(points) : undefined
  if (!path) {
    // Mouse input: x and y only, tldraw fills in the pressure.
    path = b64Vecs.encodePoints(closed ? [...points, points[0]] : points, 2)
    if (closed) closedPaths.set(points, path)
  }
  return {
    ...style,
    segments: [{ type: 'free' as const, path, dim: 2 as const }],
    isComplete: complete,
    isClosed: closed,
    isPen: false,
    scale: 1,
    scaleX: 1,
    scaleY: 1,
  }
}

/** The crisp logo as a real image shape, backed by a real asset. */
export function logoImageShape(
  editor: Editor,
  logo: PreparedLogo,
  box: { x: number; y: number; w: number; h: number },
  opacity: number,
  index: IndexKey,
): TLShapePartial {
  const asset = editor.getAsset(LOGO_ASSET_ID)
  if (!asset || asset.props.src !== logo.src) {
    const record = AssetRecordType.create({
      id: LOGO_ASSET_ID,
      type: 'image',
      props: { name: 'logo', src: logo.src, w: logo.width, h: logo.height, mimeType: 'image/png', isAnimated: false },
    })
    if (asset) editor.updateAssets([record])
    else editor.createAssets([record])
  }
  return {
    id: LOGO_SHAPE_ID,
    type: 'image',
    x: box.x,
    y: box.y,
    index,
    opacity,
    props: { w: box.w, h: box.h, assetId: LOGO_ASSET_ID, playing: true, url: '', crop: null, flipX: false, flipY: false, altText: '' },
  }
}

/** One centred line of text in tldraw's hand-drawn font. */
export function captionShape(
  id: TLShapeId,
  text: string,
  box: { x: number; y: number; w: number },
  style: { color: TLDefaultColorStyle; size: TLDefaultSizeStyle },
  opacity: number,
  index: IndexKey,
  scale = 1,
): TLShapePartial {
  // tldraw's `scale` sets the text smaller in the same box: the box is wider by as much, and shown at its width.
  return {
    id,
    type: 'text',
    x: box.x,
    y: box.y,
    index,
    opacity,
    props: { ...style, font: 'draw', textAlign: 'middle', w: box.w / scale, autoSize: false, scale, richText: toRichText(text) },
  }
}

/**
 * A round of work as tldraw's history holds it, and how much of it has been undone.
 * `key` says what was recorded: the same parts, compared by identity.
 */
interface Round {
  key: readonly unknown[]
  undone: number
}

const rounds = new WeakMap<Editor, Round>()

function dropRound(editor: Editor) {
  if (rounds.delete(editor)) editor.clearHistory()
}

/**
 * Show a round of work with its last `undos` steps undone, by tldraw's own
 * undo: `editor.undo()`, once per step, on a history that holds the round.
 *
 * Frames are written past the history (`writeFrame`), because a frame is a
 * function of its time and must not depend on what was shown before. So the
 * history does not hold the round when the scene wants to take it back. It is
 * recorded then, the way tldraw would have recorded it while the work was
 * done: every entry is a stopping point followed by one step's changes to the
 * store, which is what the draw tool leaves behind for a stroke
 * (`markHistoryStoppingPoint('draw start')`, then the shape). From there every
 * frame of the rewind is the editor's answer to Cmd+Z, not a state the scene
 * made up: undo applies an entry's reverse in one go, without any animation,
 * and that is what the video shows.
 *
 * In a video that plays through, the round is recorded once and every step
 * back is one call of `editor.undo()`. A frame asked for out of order (a
 * scrubbed timeline) records the round anew and undoes up to its step, so the
 * same time still gives the same store.
 *
 * @param key What the entries were built from. A round recorded for another key is recorded anew.
 * @param entries One function per step, oldest first. Each makes its changes through the editor, with the page as the entries before it left it; the first one finds it empty.
 * @param undos How many steps are taken back, newest first.
 */
export function showUndone(editor: Editor, key: readonly unknown[], entries: (() => void)[], undos: number) {
  let round = rounds.get(editor)
  const same = round && round.key.length === key.length && round.key.every((part, i) => part === key[i])
  if (!round || !same || round.undone > undos) {
    writeFrame(editor, () => setShapes(editor, []))
    editor.clearHistory()
    for (const entry of entries) {
      editor.markHistoryStoppingPoint('round')
      editor.run(entry, { history: 'record' })
    }
    round = { key, undone: 0 }
    rounds.set(editor, round)
  }
  for (const steps = Math.min(undos, entries.length); round.undone < steps; round.undone++) editor.undo()
}

/** Select a tool, as a click on the toolbar does. */
export function setTool(editor: Editor, id: 'select' | 'draw' | 'eraser' | 'hand' | 'text') {
  if (editor.getCurrentToolId() !== id) editor.setCurrentTool(id)
}

/**
 * Where the camera stands: the page point in the editor's top left corner, at
 * 100 %. Every scene sets it with every frame, so a stage that changes its
 * scene never keeps the last one's view. The stage locks the camera against
 * input; a scene moves it the way a user's pan would, through the camera record.
 */
export function setCamera(editor: Editor, origin: Pt) {
  const x = -round1(origin.x)
  const y = -round1(origin.y)
  const camera = editor.getCamera()
  if (camera.x === x && camera.y === y && camera.z === 1) return
  editor.setCamera({ x, y, z: 1 }, { force: true, immediate: true })
}

/** The cursor a tool asks for, where a scene shows more than the tool's idle state: the hand that has grabbed the canvas. */
export function setCursor(editor: Editor, type: 'cross' | 'grab' | 'grabbing') {
  if (editor.getInstanceState().cursor.type !== type) editor.setCursor({ type, rotation: 0 })
}

/** What the style panel shows as active. */
export function setNextStyles(editor: Editor, style: StrokeStyle) {
  if (editor.getStyleForNextShape(DefaultColorStyle) !== style.color) editor.setStyleForNextShapes(DefaultColorStyle, style.color)
  if (editor.getStyleForNextShape(DefaultFillStyle) !== style.fill) editor.setStyleForNextShapes(DefaultFillStyle, style.fill)
  if (editor.getStyleForNextShape(DefaultDashStyle) !== style.dash) editor.setStyleForNextShapes(DefaultDashStyle, style.dash)
  if (editor.getStyleForNextShape(DefaultSizeStyle) !== style.size) editor.setStyleForNextShapes(DefaultSizeStyle, style.size)
}

/**
 * Where the local user's pointer is. tldraw keeps this in its pointer record;
 * the stage shows tldraw's own cursor image there, because the real one is the
 * operating system's and is in no capture.
 */
export function setPointer(editor: Editor, point: Pt) {
  const x = round1(point.x)
  const y = round1(point.y)
  const current = editor.store.get(TLPOINTER_ID)
  if (current && current.x === x && current.y === y) return
  // A fixed timestamp: the wall clock must never reach the store.
  editor.store.put([{ id: TLPOINTER_ID, typeName: 'pointer', x, y, lastActivityTimestamp: 0, meta: {} }])
}

/**
 * The scribbles on screen, for example an eraser's grey trail. tldraw's
 * scribble manager republishes its own sessions on every tick, so the scribbles
 * are handed to it as a session that it keeps as it is (nothing self-consumes,
 * nothing fades on the wall clock) instead of being written past it.
 */
export function setScribbles(editor: Editor, scribbles: TLScribble[]) {
  const current = editor.getInstanceState().scribbles
  if (!current.length && !scribbles.length) return
  if (JSON.stringify(current) === JSON.stringify(scribbles)) return
  editor.scribbles.reset()
  if (!scribbles.length) return
  const session = editor.scribbles.startSession({ selfConsume: false })
  for (const scribble of scribbles) {
    const item = editor.scribbles.addScribbleToSession(session, scribble, scribble.id)
    item.scribble.state = scribble.state
  }
  editor.updateInstanceState({ scribbles })
}

/**
 * The trail tldraw's eraser leaves behind the pointer, with the values its eraser
 * tool gives its scribble. Always `active`: a `stopping` scribble would be
 * shortened by the manager in real time.
 */
export function eraserScribble(id: string, points: Pt[]): TLScribble {
  return {
    id,
    points: points.map((p) => ({ x: round1(p.x), y: round1(p.y), z: 0.5 })),
    size: 12,
    color: 'muted-1',
    opacity: 0.8,
    state: 'active',
    delay: 0,
    shrink: 0.1,
    taper: true,
  }
}

/** What one collaborator is doing in a frame, in the terms of tldraw's presence record. */
export interface Collaborator {
  id: string
  name: string
  /** Any hex colour; tldraw's own user colours look most at home. */
  color: string
  /** Null hides the arrow and the name tag; selection and brush stay. */
  cursor: Pt | null
  chatMessage?: string
  selectedShapeIds?: TLShapeId[]
  /** The selection box the collaborator is dragging. */
  brush?: { x: number; y: number; w: number; h: number } | null
  scribbles?: TLScribble[]
}

/** The name tldraw gives a user who has not picked one. Its cursor carries no name tag. */
export const UNNAMED = 'New User'

/**
 * Make the store hold exactly these collaborators. They arrive the way a sync
 * client delivers them, as presence records, and tldraw renders arrow, name
 * tag, chat bubble, selection outline and brush itself. Its
 * hint at the edge for somebody outside the picture is switched off, see
 * `chrome.ts`. The one writer of presence for every scene.
 */
export function setCollaborators(editor: Editor, collaborators: Collaborator[]) {
  const { w, h } = editor.getViewportScreenBounds()
  const records = collaborators.map((person) =>
    InstancePresenceRecordType.create({
      id: InstancePresenceRecordType.createId(person.id),
      userId: createUserId(person.id),
      // Cut at a word where tldraw would cut it mid-word with an ellipsis.
      userName: person.name === UNNAMED ? person.name : fitNameTag(person.name),
      color: person.color,
      currentPageId: editor.getCurrentPageId(),
      cursor: person.cursor ? { x: round1(person.cursor.x), y: round1(person.cursor.y), type: 'default', rotation: 0 } : null,
      // 0 reads as "active right now", so visibility never depends on the wall clock.
      lastActivityTimestamp: 0,
      selectedShapeIds: person.selectedShapeIds ?? [],
      chatMessage: person.chatMessage ?? '',
      brush: person.brush ? { x: round1(person.brush.x), y: round1(person.brush.y), w: round1(person.brush.w), h: round1(person.brush.h) } : null,
      scribbles: person.scribbles ?? [],
      camera: { x: 0, y: 0, z: 1 },
      screenBounds: { x: 0, y: 0, w, h },
      followingUserId: null,
      meta: {},
    }),
  )
  const wanted = new Set<string>(records.map((record) => record.id))
  const stale = [...editor.store.query.ids('instance_presence').get()].filter((id) => !wanted.has(id))
  const changed = records.filter((record) => JSON.stringify(editor.store.get(record.id)) !== JSON.stringify(record))
  if (!stale.length && !changed.length) return
  editor.store.mergeRemoteChanges(() => {
    if (stale.length) editor.store.remove(stale)
    if (changed.length) editor.store.put(changed)
  })
}

/** An empty canvas with the select tool: the state before a logo is loaded. */
export function clearScene(editor: Editor) {
  writeFrame(editor, () => {
    setCamera(editor, { x: 0, y: 0 })
    setShapes(editor, [])
    setScribbles(editor, [])
    editor.setErasingShapes([])
    setTool(editor, 'select')
  })
  setCollaborators(editor, [])
}
