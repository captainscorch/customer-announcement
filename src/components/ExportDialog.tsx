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
} from 'tldraw'
import {
  exportsCover,
  exportVideos,
  IMAGE_TYPES,
  VIDEO_TYPES,
  type ExportedFile,
  type ExportProject,
  type ImageType,
  type VideoType,
} from '../app/engineAdapter'
import { downloadBlob, zipFiles, zipNameFor } from '../lib/export'
import { COVER_FORMAT, FPS, LOOP_SECONDS, type Format } from '../lib/types'
import { withWords } from '../lib/wordBreaks'
import { FormatIcon } from './ui'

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
}: {
  project: ExportProject
  formats: Format[]
  poster: boolean
  video: VideoType
  image: ImageType
  onClose: () => void
}) {
  // One row per video, and one for the 3:4 cover if the export comes with it.
  const [rows] = useState(() => (exportsCover(formats, poster) ? [...formats, COVER_FORMAT] : formats))
  const [jobs, setJobs] = useState<Record<string, Job>>(() =>
    Object.fromEntries(rows.map((f) => [f.id, { status: 'queued' } as Job])),
  )

  // The logo's words are still being read, the first time with a download of about 4 MB: the export waits for it.
  const [reading, setReading] = useState(false)

  // The project as it was when the dialog opened.
  const source = useRef({ project, formats, poster, video, image })
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    abort.current = controller
    const { project, formats, poster, video, image } = source.current
    void (async () => {
      // The video is cut where the logo's words meet: an export waits for a reading still under way.
      const logo = project.logo && (await withWords(project.logo, () => !controller.signal.aborted && setReading(true)))
      setReading(false)
      if (controller.signal.aborted) return
      await exportVideos(
        { ...project, logo },
        formats,
        (progress) => {
          if (controller.signal.aborted) return
          const { formatId, ...job } = progress
          setJobs((all) => ({ ...all, [formatId]: job }))
        },
        { poster, video, image, signal: controller.signal },
      )
    })()
    return () => controller.abort()
  }, [])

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

  // Escape while frames render asks once instead of throwing the work away: the first press says what a second does.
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

  // A browser stops animation frames in a tab in the background, and every frame of the export waits for one. Say
  // so, in the dialog and in the tab's title, which is what can be seen from another tab.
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
      <TldrawUiDialogHeader>
        <TldrawUiDialogTitle>
          {finished
            ? canceled
              ? `Canceled, ${done} of ${formats.length} done`
              : `Exported ${done} of ${formats.length}`
            : `Exporting ${Math.min(done + 1, formats.length)} of ${formats.length}`}
        </TldrawUiDialogTitle>
        {finished ? (
          <TldrawUiDialogCloseButton />
        ) : (
          // tldraw's close button, but while frames render it cancels like the Cancel button and keeps finished files.
          <div className="tlui-dialog__header__close">
            <TldrawUiButton type="icon" aria-label="Cancel export" title="Cancel export" onClick={cancel}>
              <TldrawUiButtonIcon small icon="cross-2" />
            </TldrawUiButton>
          </div>
        )}
      </TldrawUiDialogHeader>
      <TldrawUiDialogBody className="ca-dialog-body ca-export">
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
                  {job.status === 'queued' && reading && i === 0 && (
                    <span className="ca-muted" role="status">
                      Reading the logo…
                    </span>
                  )}
                  {job.status === 'queued' && !(reading && i === 0) && <span className="ca-muted">Waiting</span>}
                  {job.status === 'canceled' && <span className="ca-muted">Canceled</span>}
                  {/* Honest about the second before the first frame: there is nothing to measure yet. */}
                  {job.status === 'preparing' && (
                    <span className="ca-muted" role="status">
                      Preparing…
                    </span>
                  )}
                  {job.status === 'rendering' && hidden && (
                    <span className="ca-muted" role="status">
                      Paused while the tab is in the background
                    </span>
                  )}
                  {job.status === 'rendering' && !hidden && (
                    <div
                      className="ca-progress"
                      role="progressbar"
                      aria-label={`${format.label} progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(job.fraction * 100)}
                    >
                      <div className="ca-progress__bar" style={{ width: `${(job.fraction * 100).toFixed(1)}%` }} />
                    </div>
                  )}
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
                  {job.status === 'error' && <span className="ca-danger">{job.message}</span>}
                </div>
              </li>
            )
          })}
        </ul>
        {!finished && (
          <p className={confirming ? 'ca-export__note ca-export__note--ask' : 'ca-muted ca-export__note'} role="status">
            {confirming
              ? `Press Escape again to cancel.${done ? ' Finished files stay.' : ''}`
              : wasPaused
                ? 'The export paused while the tab was in the background. Keep this tab open while exporting.'
                : 'Keep this tab open while exporting.'}
          </p>
        )}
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

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
