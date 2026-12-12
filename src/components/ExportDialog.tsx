import { useEffect, useRef, useState } from 'react'
import { exportVideos, fromPrototypeSettings, type ExportedVideo } from '../engine'
import { downloadBlob } from '../lib/export'
import type { PreparedLogo } from '../lib/logo'
import { LOOP_SECONDS, type Format, type Settings } from '../lib/types'
import { Modal } from './Modal'

type JobState =
  | { status: 'queued' }
  | { status: 'rendering'; progress: number }
  | { status: 'done'; result: ExportedVideo }
  | { status: 'error'; message: string }

export function ExportDialog({
  projectName,
  settings,
  logo,
  formats,
  onClose,
}: {
  projectName: string
  settings: Settings
  logo: PreparedLogo | null
  formats: Format[]
  onClose: () => void
}) {
  const [jobs, setJobs] = useState<Record<string, JobState>>(() =>
    Object.fromEntries(formats.map((f) => [f.id, { status: 'queued' } as JobState])),
  )
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    abortRef.current = controller
    // Snapshot settings so edits during export don't change the output.
    const snapshot = structuredClone(settings)

    if (logo) {
      void exportVideos(
        { name: projectName, logo, settings: fromPrototypeSettings(snapshot) },
        formats,
        (progress) => {
          if (controller.signal.aborted) return
          const { format, ...job } = progress
          setJobs((j) => ({ ...j, [format.id]: job }))
          if (progress.status === 'done') download(progress.result)
        },
        controller.signal,
      )
    }

    return () => controller.abort()
    // Run once per dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const states = Object.values(jobs)
  const finished = states.every((j) => j.status === 'done' || j.status === 'error')

  return (
    <Modal
      title="Export videos"
      onClose={onClose}
      width={480}
      footer={
        <>
          <span className="muted">
            {LOOP_SECONDS}s loop · 30 fps · H.264 MP4
          </span>
          <button className={`button ${finished ? 'primary' : ''}`} onClick={onClose}>
            {finished ? 'Done' : 'Cancel'}
          </button>
        </>
      }
    >
      <ul className="export-list">
        {formats.map((f) => {
          const job = jobs[f.id]
          return (
            <li key={f.id} className="export-item">
              <div className="export-info">
                <div className="export-title">
                  {f.label} <span className="muted">{f.ratio}</span>
                </div>
                <div className="muted small">
                  {f.width}×{f.height}
                </div>
              </div>
              <div className="export-status">
                {job.status === 'queued' && <span className="muted small">Waiting…</span>}
                {job.status === 'rendering' && (
                  <div className="progress" aria-label="Progress">
                    <div className="progress-bar" style={{ width: `${Math.round(job.progress * 100)}%` }} />
                  </div>
                )}
                {job.status === 'done' && (
                  <button className="link-button" onClick={() => download(job.result)}>
                    Download again ({formatBytes(job.result.video.size)})
                  </button>
                )}
                {job.status === 'error' && <span className="error small">{job.message}</span>}
              </div>
            </li>
          )
        })}
      </ul>
      <p className="muted small">
        Each video downloads with its first frame as a PNG poster. Keep this tab open and visible until they're all done.
      </p>
    </Modal>
  )
}

function download(result: ExportedVideo) {
  downloadBlob(result.video, result.videoName)
  downloadBlob(result.poster, result.posterName)
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
