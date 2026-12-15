/** The app's dialogs, opened through tldraw's own dialog stack (`useDialogs`). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const valid = name.trim().length > 0

  // A name to change is selected, so typing replaces it. At once, not as tldraw's `autoSelect` does it: that selects a
  // frame after the focus, and the letters typed in that frame were selected with it and lost to the next one.
  useEffect(() => {
    if (options.initialName) input.current?.select()
  }, [options.initialName])

  // tldraw's input leaves the field on Enter. Where the dialog stays open, the focus goes back into it.
  const refocus = () => requestAnimationFrame(() => input.current?.focus())

  const submit = async (value = name) => {
    if (busy) return
    if (!value.trim()) {
      setProblem('Give it a name to go on.')
      refocus()
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      await options.onSubmit(value.trim())
      onClose()
    } catch {
      setBusy(false)
      setProblem('That did not work. Try again.')
      refocus()
    }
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
            ref={input}
            className="tlui-edit-link-dialog__input"
            label="Name"
            aria-label="Name"
            autoFocus
            maxLength={MAX_NAME_LENGTH}
            placeholder={options.placeholder}
            value={name}
            onValueChange={(value) => {
              setName(value)
              if (value.trim()) setProblem(null)
            }}
            onComplete={submit}
            onCancel={onClose}
          />
          <div className={problem ? 'ca-dialog-hint ca-dialog-hint--problem' : 'ca-dialog-hint'} role={problem ? 'alert' : undefined}>
            {problem ?? options.hint}
          </div>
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

/** Opens the app's dialogs. Each call adds one dialog to tldraw's stack. */
export function useAppDialogs() {
  const { addDialog } = useDialogs()

  const askName = useCallback(
    (options: NameDialogOptions) => {
      addDialog({ component: ({ onClose }) => <NameDialog options={options} onClose={onClose} /> })
    },
    [addDialog],
  )

  return useMemo(() => ({ askName }), [askName])
}
