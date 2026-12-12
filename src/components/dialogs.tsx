/** The app's dialogs, opened through tldraw's own dialog stack (`useDialogs`). */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import {
  TldrawUiButton,
  TldrawUiButtonLabel,
  TldrawUiDialogBody,
  TldrawUiDialogCloseButton,
  TldrawUiDialogFooter,
  TldrawUiDialogHeader,
  TldrawUiDialogTitle,
  TldrawUiInput,
  useDialogs,
} from 'tldraw'

const MAX_NAME_LENGTH = 80

interface NameDialogOptions {
  title: string
  /** What the name is for, shown under the field. */
  hint: string
  placeholder?: string
  initialName?: string
  actionLabel: string
  onSubmit: (name: string) => void | Promise<void>
}

function NameDialog({ options, onClose }: { options: NameDialogOptions; onClose: () => void }) {
  const [name, setName] = useState(options.initialName ?? '')
  const [busy, setBusy] = useState(false)
  const valid = name.trim().length > 0

  const submit = async (value = name) => {
    if (!value.trim() || busy) return
    setBusy(true)
    await options.onSubmit(value.trim())
    onClose()
  }

  return (
    <>
      <TldrawUiDialogHeader>
        <TldrawUiDialogTitle>{options.title}</TldrawUiDialogTitle>
        <TldrawUiDialogCloseButton />
      </TldrawUiDialogHeader>
      <TldrawUiDialogBody className="ca-dialog-body">
        <div className="tlui-edit-link-dialog">
          <TldrawUiInput
            className="tlui-edit-link-dialog__input"
            label="Name"
            aria-label="Name"
            autoFocus
            autoSelect
            maxLength={MAX_NAME_LENGTH}
            placeholder={options.placeholder}
            value={name}
            onValueChange={setName}
            onComplete={submit}
            onCancel={onClose}
          />
          <div className="ca-dialog-hint">{options.hint}</div>
        </div>
      </TldrawUiDialogBody>
      <TldrawUiDialogFooter className="tlui-dialog__footer__actions">
        <TldrawUiButton type="normal" onClick={onClose}>
          <TldrawUiButtonLabel>Cancel</TldrawUiButtonLabel>
        </TldrawUiButton>
        <TldrawUiButton type="primary" disabled={!valid || busy} onClick={() => submit()}>
          <TldrawUiButtonLabel>{options.actionLabel}</TldrawUiButtonLabel>
        </TldrawUiButton>
      </TldrawUiDialogFooter>
    </>
  )
}

interface ConfirmDialogOptions {
  title: string
  message: ReactNode
  actionLabel: string
  /** Marks an action that cannot be undone. */
  danger?: boolean
  onConfirm: () => void | Promise<void>
}

function ConfirmDialog({ options, onClose }: { options: ConfirmDialogOptions; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const confirm = async () => {
    if (busy) return
    setBusy(true)
    await options.onConfirm()
    onClose()
  }
  return (
    <>
      <TldrawUiDialogHeader>
        <TldrawUiDialogTitle>{options.title}</TldrawUiDialogTitle>
        <TldrawUiDialogCloseButton />
      </TldrawUiDialogHeader>
      <TldrawUiDialogBody className="ca-dialog-body">{options.message}</TldrawUiDialogBody>
      <TldrawUiDialogFooter className="tlui-dialog__footer__actions">
        <TldrawUiButton type="normal" onClick={onClose}>
          <TldrawUiButtonLabel>Cancel</TldrawUiButtonLabel>
        </TldrawUiButton>
        <TldrawUiButton type={options.danger ? 'danger' : 'primary'} disabled={busy} onClick={confirm}>
          <TldrawUiButtonLabel>{options.actionLabel}</TldrawUiButtonLabel>
        </TldrawUiButton>
      </TldrawUiDialogFooter>
    </>
  )
}

/** Opens the app's dialogs. Each call adds one dialog to tldraw's stack. */
export function useAppDialogs() {
  const { addDialog } = useDialogs()

  const askName = useCallback(
    (options: NameDialogOptions) => {
      addDialog({ component: ({ onClose }) => <NameDialog options={options} onClose={onClose} /> })
    },
    [addDialog],
  )

  const confirm = useCallback(
    (options: ConfirmDialogOptions) => {
      addDialog({ component: ({ onClose }) => <ConfirmDialog options={options} onClose={onClose} /> })
    },
    [addDialog],
  )

  return useMemo(() => ({ askName, confirm }), [askName, confirm])
}
