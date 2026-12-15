import { useCallback, useEffect, useRef, useState } from 'react'
import {
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiButtonLabel,
  TldrawUiDialogBody,
  TldrawUiDialogCloseButton,
  TldrawUiDialogFooter,
  TldrawUiDialogHeader,
  TldrawUiDialogTitle,
  TldrawUiIcon,
} from 'tldraw'
import {
  DEFAULT_VIDEO_TYPE,
  exportableVideoTypes,
  exportsCover,
  exportVideos,
  IMAGE_TYPES,
  VIDEO_TYPES,
  type ExportedFile,
  type ExportProgress,
  type ExportProject,
  type ImageType,
  type VideoType,
} from '../app/engineAdapter'
import { getLogo } from '../lib/db'
import { batchZipNameFor, downloadBlob, folderNamesFor, zipFiles, zipNameFor, type ExportChoices } from '../lib/export'
import { prepareLogo, type PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'
import { COVER_FORMAT, FORMATS, FPS, LOOP_SECONDS, type Format, type ProjectRecord } from '../lib/types'
import { withWords } from '../lib/wordBreaks'
import { contrastProblem } from './contrast'
import { FormatIcon, Notice } from './ui'

type Job =
  | { status: 'queued' }
  | { status: 'preparing' }
  | { status: 'rendering'; fraction: number }
  | { status: 'done'; files: ExportedFile[] }
  | { status: 'error'; message: string }
  | { status: 'canceled' }

/** Renders every chosen format and hands out the files. Starts as soon as it opens. */
export function ExportDialog({
  project,
  formats,
  poster,
  video,
  image,
  onClose,
  onChange,
}: {
  project: ExportProject
  formats: Format[]
  poster: boolean
  video: VideoType
  image: ImageType
  onClose: () => void
  /** Changes the video's settings in the editor: for the ways out of a logo that is hard to see. */
  onChange?: (patch: Partial<Settings>) => void
}) {
  // One row per video, and one for the 3:4 cover if the export comes with it.
  const [rows] = useState(() => (exportsCover(formats, poster) ? [...formats, COVER_FORMAT] : formats))
  const [jobs, setJobs] = useState<Record<string, Job>>(() =>
    Object.fromEntries(rows.map((f) => [f.id, { status: 'queued' } as Job])),
  )

  // The logo's words are still being read, the first time with a download of about 4 MB: the export waits for it.
  const [reading, setReading] = useState(false)

  // The project as it was when the dialog opened, or when a way out of a logo that is hard to see changed it.
  const source = useRef({ project, formats, poster, video, image })
  const abort = useRef<AbortController | null>(null)
  const [run, setRun] = useState(0)
  const contrast = contrastProblem(source.current.project.logo, source.current.project.settings)

  // The export goes on with the logo as it is; a way out changes the video and starts the export over with it.
  const fix = (patch: Partial<Settings>) => {
    const current = source.current
    source.current = { ...current, project: { ...current.project, settings: { ...current.project.settings, ...patch } } }
    onChange?.(patch)
    setJobs(Object.fromEntries(rows.map((f) => [f.id, { status: 'queued' } as Job])))
    setRun((n) => n + 1)
  }

  useEffect(() => {
    const controller = new AbortController()
    abort.current = controller
    const { project, formats, poster, video, image } = source.current
    if (!project.logo) return
    void exportProject({ ...project, logo: project.logo }, formats, { poster, video, image }, {
      signal: controller.signal,
      onReading: setReading,
      onProgress: (progress) => {
        const { formatId, ...job } = progress
        setJobs((all) => ({ ...all, [formatId]: job }))
      },
    })
    return () => controller.abort()
  }, [run])

  const states = Object.values(jobs)
  const finished = states.every((job) => job.status === 'done' || job.status === 'error' || job.status === 'canceled')
  const canceled = states.some((job) => job.status === 'canceled')
  const files = states.flatMap((job) => (job.status === 'done' ? job.files : []))

  // Canceling stops what is not done yet. Files that are done stay to download; with none, the dialog closes.
  const latest = useRef(jobs)
  latest.current = jobs
  const cancel = useCallback(() => {
    abort.current?.abort()
    const all = latest.current
    if (!Object.values(all).some((job) => job.status === 'done')) return onClose()
    setJobs(
      Object.fromEntries(
        Object.entries(all).map(([id, job]) => [id, job.status === 'done' || job.status === 'error' ? job : ({ status: 'canceled' } as Job)]),
      ),
    )
  }, [onClose])

  const { confirming, hidden, wasPaused } = useExportGuards(finished, cancel)
  // The title counts videos; the cover is a still that comes with them.
  const done = formats.filter((format) => jobs[format.id].status === 'done').length

  // Several files go out as one zip: browsers ask about, or drop, a burst of downloads.
  const [zipping, setZipping] = useState(false)
  const downloadAll = async () => {
    if (files.length === 1) return downloadBlob(files[0].blob, files[0].fileName)
    setZipping(true)
    try {
      downloadBlob(await zipFiles(files), zipNameFor(source.current.project.name))
    } finally {
      setZipping(false)
    }
  }

  return (
    <>
      <ExportHeader
        finished={finished}
        cancel={cancel}
        title={
          finished
            ? canceled
              ? `Canceled, ${done} of ${formats.length} done`
              : `Exported ${done} of ${formats.length}`
            : `Exporting ${Math.min(done + 1, formats.length)} of ${formats.length}`
        }
      />
      <TldrawUiDialogBody className="ca-dialog-body ca-export">
        {contrast && (
          <div className="ca-export__notice">
            <Notice
              tone="warning"
              actions={onChange ? contrast.fixes.map(({ label, patch }) => ({ label, onClick: () => fix(patch) })) : undefined}
            >
              {contrast.message} {onChange ? 'The export goes on; a change below starts it over.' : 'It exports as it is.'}
            </Notice>
          </div>
        )}
        <ul className="ca-export__list">
          {rows.map((format, i) => {
            const job = jobs[format.id]
            return (
              <li key={format.id} className="ca-export__item">
                <FormatIcon width={format.width} height={format.height} />
                <div className="ca-export__info">
                  <span>
                    {format.label} <span className="ca-muted">{format.ratio}</span>
                    {format === COVER_FORMAT && <span className="ca-muted"> · still for {format.use}</span>}
                  </span>
                  <span className="ca-muted">
                    {format.width} × {format.height}
                    {job.status === 'done' && ` · ${formatBytes(job.files[0].blob.size)}`}
                  </span>
                </div>
                <div className="ca-export__status">
                  <JobStatus job={job} label={format.label} reading={reading && i === 0} hidden={hidden} />
                  {job.status === 'done' &&
                    job.files.map((file) => (
                      <TldrawUiButton
                        key={file.kind}
                        type="normal"
                        title={`Download ${file.fileName}`}
                        onClick={() => downloadBlob(file.blob, file.fileName)}
                      >
                        <TldrawUiButtonIcon icon="download" small />
                        <TldrawUiButtonLabel>{file.label}</TldrawUiButtonLabel>
                      </TldrawUiButton>
                    ))}
                </div>
              </li>
            )
          })}
        </ul>
        {!finished && <RunningNote confirming={confirming} wasPaused={wasPaused} keeps={done > 0} />}
        <p className="ca-muted ca-export__note">
          {LOOP_SECONDS} s loop · {FPS} fps · {VIDEO_TYPES[video].label}
          {poster ? ` · ${IMAGE_TYPES[image].label} poster of the finished logo per format` : ''}
        </p>
      </TldrawUiDialogBody>
      <TldrawUiDialogFooter className="tlui-dialog__footer__actions">
        <TldrawUiButton type="normal" onClick={finished ? onClose : cancel}>
          <TldrawUiButtonLabel>{finished ? 'Close' : 'Cancel'}</TldrawUiButtonLabel>
        </TldrawUiButton>
        <TldrawUiButton type="primary" disabled={!finished || files.length === 0 || zipping} onClick={() => void downloadAll()}>
          <TldrawUiButtonLabel>{files.length > 1 ? 'Download all as zip' : 'Download all'}</TldrawUiButtonLabel>
        </TldrawUiButton>
      </TldrawUiDialogFooter>
    </>
  )
}

// ── Shared by both dialogs ──

/**
 * One project's export, as the editor's dialog and the dashboard's run it: the video is cut where the logo's words
 * meet, so it waits for a reading still under way (`onReading(true)` while it does), then renders every format.
 */
async function exportProject(
  project: ExportProject & { logo: PreparedLogo },
  formats: Format[],
  choices: ExportChoices,
  { signal, onReading, onProgress }: { signal: AbortSignal; onReading: (reading: boolean) => void; onProgress: (progress: ExportProgress) => void },
): Promise<ExportedFile[]> {
  const logo = await withWords(project.logo, () => !signal.aborted && onReading(true))
  onReading(false)
  if (signal.aborted) return []
  return exportVideos({ ...project, logo }, formats, (progress) => !signal.aborted && onProgress(progress), { ...choices, signal })
}

/** The dialog's title, and tldraw's close button; while frames render it cancels like the Cancel button and keeps finished files. */
function ExportHeader({ title, finished, cancel }: { title: string; finished: boolean; cancel: () => void }) {
  return (
    <TldrawUiDialogHeader>
      <TldrawUiDialogTitle>{title}</TldrawUiDialogTitle>
      {finished ? (
        <TldrawUiDialogCloseButton />
      ) : (
        <div className="tlui-dialog__header__close">
          <TldrawUiButton type="icon" aria-label="Cancel export" title="Cancel export" onClick={cancel}>
            <TldrawUiButtonIcon small icon="cross-2" />
          </TldrawUiButton>
        </div>
      )}
    </TldrawUiDialogHeader>
  )
}

/**
 * What guards a running export. Escape asks once instead of throwing the work away: the first press says what a
 * second does. And a browser stops animation frames in a tab in the background, while every frame of the export
 * waits for one: the dialog says so, and so does the tab's title, which is what can be seen from another tab.
 */
function useExportGuards(finished: boolean, cancel: () => void) {
  const [confirming, setConfirming] = useState(false)
  const asked = useRef(false)
  const running = useRef(!finished)
  running.current = !finished
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !running.current) return
      // Before tldraw's dialog (Radix listens on the document) closes on it.
      e.preventDefault()
      e.stopImmediatePropagation()
      if (asked.current) return cancel()
      asked.current = true
      setConfirming(true)
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [cancel])

  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  const [wasPaused, setWasPaused] = useState(false)
  useEffect(() => {
    if (finished) return
    const title = document.title
    const onVisibility = () => {
      const isHidden = document.visibilityState === 'hidden'
      setHidden(isHidden)
      if (isHidden) setWasPaused(true)
      document.title = isHidden ? `Paused · ${title}` : title
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      document.title = title
    }
  }, [finished])
  return { confirming, hidden, wasPaused }
}

/** A row's state until it is done; the done state is each dialog's own. */
function JobStatus({ job, label, reading, hidden }: { job: Job; label: string; reading: boolean; hidden: boolean }) {
  switch (job.status) {
    case 'queued':
      return reading ? (
        <span className="ca-muted" role="status">
          Reading the logo…
        </span>
      ) : (
        <span className="ca-muted">Waiting</span>
      )
    case 'canceled':
      return <span className="ca-muted">Canceled</span>
    // Honest about the second before the first frame: there is nothing to measure yet.
    case 'preparing':
      return (
        <span className="ca-muted" role="status">
          Preparing…
        </span>
      )
    case 'rendering':
      return hidden ? (
        <span className="ca-muted" role="status">
          Paused while the tab is in the background
        </span>
      ) : (
        <div
          className="ca-progress"
          role="progressbar"
          aria-label={`${label} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(job.fraction * 100)}
        >
          <div className="ca-progress__bar" style={{ width: `${(job.fraction * 100).toFixed(1)}%` }} />
        </div>
      )
    case 'error':
      return <span className="ca-danger">{job.message}</span>
    default:
      return null
  }
}

function RunningNote({ confirming, wasPaused, keeps }: { confirming: boolean; wasPaused: boolean; keeps: boolean }) {
  return (
    <p className={confirming ? 'ca-export__note ca-export__note--ask' : 'ca-muted ca-export__note'} role="status">
      {confirming
        ? `Press Escape again to cancel.${keeps ? ' Finished files stay.' : ''}`
        : wasPaused
          ? 'The export paused while the tab was in the background. Keep this tab open while exporting.'
          : 'Keep this tab open while exporting.'}
    </p>
  )
}

// ── Several projects, from the dashboard ──

type BatchJob =
  | Exclude<Job, { status: 'done' }>
  /** `failed`: formats that did not export while the others did. */
  | { status: 'done'; files: ExportedFile[]; failed: number }
  | { status: 'skipped'; reason: string }

interface BatchItem {
  project: ProjectRecord
  formats: Format[]
  choices: ExportChoices
  /** The project's folder in the zip. */
  folder: string
}

/**
 * Exports several projects one after the other, each with its own settings, formats and export choices, and hands
 * them out as one zip with a folder per project. A project without a logo, or without a ticked format, is skipped and
 * says so. One row per project, its bar across all of its files.
 */
export function BatchExportDialog({ projects, onClose }: { projects: ProjectRecord[]; onClose: () => void }) {
  const [items] = useState<BatchItem[]>(() => {
    const folders = folderNamesFor(projects.map((project) => project.name))
    return projects.map((project, i) => ({
      project,
      formats: FORMATS.filter((format) => project.settings.formats.includes(format.id)),
      choices: project.exportChoices,
      folder: folders[i],
    }))
  })
  const [jobs, setJobs] = useState<Record<string, BatchJob>>(() =>
    Object.fromEntries(
      items.map(({ project, formats }) => [project.id, formats.length ? { status: 'queued' } : { status: 'skipped', reason: 'No formats ticked' }]),
    ),
  )
  const [reading, setReading] = useState<string | null>(null)
  // By project: the logo is hard to see on its canvas. The export goes on; the editor has the ways out.
  const [hardToSee, setHardToSee] = useState<Record<string, string>>({})
  const abort = useRef<AbortController | null>(null)
  const set = (id: string, job: BatchJob) => setJobs((all) => ({ ...all, [id]: job }))

  useEffect(() => {
    const controller = new AbortController()
    abort.current = controller
    const { signal } = controller
    void (async () => {
      // Known before the first frame, so the title counts what will be exported.
      const logos = await Promise.all(items.map(({ project, formats }) => (formats.length ? getLogo(project.id) : undefined)))
      if (signal.aborted) return
      items.forEach(({ project, formats }, i) => formats.length && !logos[i] && set(project.id, { status: 'skipped', reason: 'No logo' }))
      // A type this browser cannot encode, chosen in another one, falls back to the default.
      const videoTypes = await exportableVideoTypes()

      // Every logo is prepared before the first frame, so a logo that is hard to see is said on its row from the start.
      const prepared: (PreparedLogo | Error | null)[] = []
      for (const [i, { project }] of items.entries()) {
        const blob = logos[i]
        prepared[i] = blob ? await prepareLogo(blob).catch((e: Error) => e) : null
        if (signal.aborted) return
        const logo = prepared[i]
        const problem = logo && !(logo instanceof Error) ? contrastProblem(logo, project.settings) : null
        if (problem) setHardToSee((all) => ({ ...all, [project.id]: problem.message }))
      }

      for (const [i, { project, formats, choices }] of items.entries()) {
        const logo = prepared[i]
        if (!logo) continue
        if (signal.aborted) return
        if (logo instanceof Error) {
          set(project.id, { status: 'error', message: logo.message || 'The logo could not be read.' })
          continue
        }
        set(project.id, { status: 'preparing' })
        const video = videoTypes.includes(choices.video) ? choices.video : DEFAULT_VIDEO_TYPE
        const rows = exportsCover(formats, choices.poster) ? [...formats, COVER_FORMAT] : formats
        const share: Record<string, number> = {}
        const errors: string[] = []
        try {
          const files = await exportProject({ name: project.name, settings: project.settings, logo }, formats, { ...choices, video }, {
            signal,
            onReading: (on) => setReading(on ? project.id : null),
            onProgress: (progress) => {
              if (progress.status === 'error') errors.push(progress.message)
              share[progress.formatId] = progress.status === 'rendering' ? progress.fraction : progress.status === 'preparing' ? 0 : 1
              const fraction = Object.values(share).reduce((sum, part) => sum + part, 0) / rows.length
              if (fraction > 0) set(project.id, { status: 'rendering', fraction })
            },
          })
          if (signal.aborted) return
          set(project.id, files.length ? { status: 'done', files, failed: errors.length } : { status: 'error', message: errors[0] ?? 'Export failed' })
        } catch (e) {
          if (signal.aborted) return
          set(project.id, { status: 'error', message: (e as Error).message || 'Export failed' })
        }
      }
    })()
    return () => controller.abort()
  }, [items])

  const states = Object.values(jobs)
  const finished = states.every((job) => ['done', 'error', 'canceled', 'skipped'].includes(job.status))
  const canceled = states.some((job) => job.status === 'canceled')
  const total = states.filter((job) => job.status !== 'skipped').length
  const done = states.filter((job) => job.status === 'done').length

  const latest = useRef(jobs)
  latest.current = jobs
  const cancel = useCallback(() => {
    abort.current?.abort()
    const all = latest.current
    if (!Object.values(all).some((job) => job.status === 'done')) return onClose()
    setJobs(
      Object.fromEntries(
        Object.entries(all).map(([id, job]) => [id, ['done', 'error', 'skipped'].includes(job.status) ? job : ({ status: 'canceled' } as BatchJob)]),
      ),
    )
  }, [onClose])
  const { confirming, hidden, wasPaused } = useExportGuards(finished, cancel)

  // Always a zip, also of one project: the folder says whose files they are.
  const [zipping, setZipping] = useState(false)
  const downloadZip = async () => {
    setZipping(true)
    try {
      const files = items.flatMap(({ project, folder }) => {
        const job = jobs[project.id]
        return job.status === 'done' ? job.files.map((file) => ({ fileName: `${folder}/${file.fileName}`, blob: file.blob })) : []
      })
      downloadBlob(await zipFiles(files), batchZipNameFor())
    } finally {
      setZipping(false)
    }
  }

  return (
    <>
      <ExportHeader
        finished={finished}
        cancel={cancel}
        title={
          total === 0
            ? 'Nothing to export'
            : finished
            ? canceled
              ? `Canceled, ${done} of ${total} done`
              : `Exported ${done} of ${total}`
            : `Exporting ${Math.min(done + 1, total)} of ${total}`
        }
      />
      <TldrawUiDialogBody className="ca-dialog-body ca-export">
        <ul className="ca-export__list">
          {items.map(({ project, formats, choices }) => {
            const job = jobs[project.id]
            const size = job.status === 'done' ? job.files.reduce((sum, file) => sum + file.blob.size, 0) : 0
            return (
              <li key={project.id} className="ca-export__item">
                <BatchThumb project={project} />
                <div className="ca-export__info">
                  <span className="ca-export__name">{project.name}</span>
                  <span className="ca-muted">
                    {formats.length === 1 ? '1 format' : `${formats.length} formats`} · {VIDEO_TYPES[choices.video].label}
                    {choices.poster && ` · ${IMAGE_TYPES[choices.image].label} posters`}
                    {job.status === 'done' && ` · ${formatBytes(size)}`}
                  </span>
                  {hardToSee[project.id] && (
                    <span className="ca-export__warning" title={`${hardToSee[project.id]} Open the video to draw it in one color or change the canvas.`}>
                      <TldrawUiIcon icon="warning-triangle" label="" small />
                      Logo hard to see
                    </span>
                  )}
                </div>
                <div className="ca-export__status">
                  {job.status === 'skipped' ? (
                    <span className="ca-muted">Skipped · {job.reason.toLowerCase()}</span>
                  ) : job.status === 'done' ? (
                    <span className={job.failed ? 'ca-danger' : 'ca-muted'}>
                      {job.files.length === 1 ? '1 file' : `${job.files.length} files`}
                      {job.failed > 0 && ` · ${job.failed} failed`}
                    </span>
                  ) : (
                    // The logo's words are read before its first frame, while the row is already under way.
                    <JobStatus
                      job={reading === project.id ? { status: 'queued' } : job}
                      label={project.name}
                      reading={reading === project.id}
                      hidden={hidden}
                    />
                  )}
                </div>
              </li>
            )
          })}
        </ul>
        {!finished && <RunningNote confirming={confirming} wasPaused={wasPaused} keeps={done > 0} />}
        <p className="ca-muted ca-export__note">
          {LOOP_SECONDS} s loop · {FPS} fps · one zip, a folder per video
        </p>
      </TldrawUiDialogBody>
      <TldrawUiDialogFooter className="tlui-dialog__footer__actions">
        <TldrawUiButton type="normal" onClick={finished ? onClose : cancel}>
          <TldrawUiButtonLabel>{finished ? 'Close' : 'Cancel'}</TldrawUiButtonLabel>
        </TldrawUiButton>
        <TldrawUiButton type="primary" disabled={!finished || done === 0 || zipping} onClick={() => void downloadZip()}>
          <TldrawUiButtonLabel>Download zip</TldrawUiButtonLabel>
        </TldrawUiButton>
      </TldrawUiDialogFooter>
    </>
  )
}

/** The project's card picture, small, so the row is recognized at a glance. */
function BatchThumb({ project }: { project: ProjectRecord }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!project.thumbnail) return
    const objectUrl = URL.createObjectURL(project.thumbnail)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [project.thumbnail])
  return (
    <span className={`ca-export__thumb ca-card__thumb--${project.settings.theme}`} aria-hidden>
      {url && <img src={url} alt="" draggable={false} />}
    </span>
  )
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
