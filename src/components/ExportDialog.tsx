import { useEffect, useRef, useState } from 'react'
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
import { downloadBlob } from '../lib/export'
import { COVER_FORMAT, FPS, LOOP_SECONDS, type Format } from '../lib/types'
import { FormatIcon } from './ui'

type Job =
  | { status: 'queued' }
  | { status: 'preparing' }
  | { status: 'rendering'; fraction: number }
  | { status: 'done'; files: ExportedFile[] }
  | { status: 'error'; message: string }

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

  // The project as it was when the dialog opened.
  const source = useRef({ project, formats, poster, video, image })

  useEffect(() => {
    const controller = new AbortController()
    const { project, formats, poster, video, image } = source.current
    exportVideos(
      project,
      formats,
      (progress) => {
        if (controller.signal.aborted) return
        const { formatId, ...job } = progress
        setJobs((all) => ({ ...all, [formatId]: job }))
      },
      { poster, video, image, signal: controller.signal },
    )
    return () => controller.abort()
  }, [])

  const states = Object.values(jobs)
  const finished = states.every((job) => job.status === 'done' || job.status === 'error')
  const files = states.flatMap((job) => (job.status === 'done' ? job.files : []))
  // The title counts videos; the cover is a still that comes with them.
  const done = formats.filter((format) => jobs[format.id].status === 'done').length

  const downloadAll = () => {
    // Spaced out, because browsers drop downloads that start in the same instant.
    files.forEach((file, i) => setTimeout(() => downloadBlob(file.blob, file.fileName), i * 250))
  }

  return (
    <>
      <TldrawUiDialogHeader>
        <TldrawUiDialogTitle>
          {finished ? `Exported ${done} of ${formats.length}` : `Exporting ${Math.min(done + 1, formats.length)} of ${formats.length}`}
        </TldrawUiDialogTitle>
        <TldrawUiDialogCloseButton />
      </TldrawUiDialogHeader>
      <TldrawUiDialogBody className="ca-dialog-body ca-export">
        <ul className="ca-export__list">
          {rows.map((format) => {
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
                  {job.status === 'queued' && <span className="ca-muted">Waiting</span>}
                  {/* Honest about the second before the first frame: there is nothing to measure yet. */}
                  {job.status === 'preparing' && (
                    <span className="ca-muted" role="status">
                      Preparing…
                    </span>
                  )}
                  {job.status === 'rendering' && (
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
        <p className="ca-muted ca-export__note">
          {LOOP_SECONDS} s loop · {FPS} fps · {VIDEO_TYPES[video].label}
          {poster ? ` · ${IMAGE_TYPES[image].label} poster of the finished logo per format` : ''}
        </p>
      </TldrawUiDialogBody>
      <TldrawUiDialogFooter className="tlui-dialog__footer__actions">
        <TldrawUiButton type="normal" onClick={onClose}>
          <TldrawUiButtonLabel>{finished ? 'Close' : 'Cancel'}</TldrawUiButtonLabel>
        </TldrawUiButton>
        <TldrawUiButton type="primary" disabled={!finished || files.length === 0} onClick={downloadAll}>
          <TldrawUiButtonLabel>Download all</TldrawUiButtonLabel>
        </TldrawUiButton>
      </TldrawUiDialogFooter>
    </>
  )
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
