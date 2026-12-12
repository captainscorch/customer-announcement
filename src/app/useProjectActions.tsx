import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppDialogs } from '../components/dialogs'
import { createProject, deleteProject, duplicateProject, renameProject } from '../lib/db'
import type { ProjectRecord } from '../lib/types'

type ProjectRef = Pick<ProjectRecord, 'id' | 'name'>

/** What can be done with a project from the dashboard or the editor, dialogs included. */
export function useProjectActions() {
  const navigate = useNavigate()
  const { askName, confirm } = useAppDialogs()

  return useMemo(
    () => ({
      /** Asks for a name, then opens the new video in the editor. */
      create() {
        askName({
          title: 'New video',
          hint: 'Usually the customer’s name. You can change it later.',
          placeholder: 'Acme',
          actionLabel: 'Create',
          async onSubmit(name) {
            const project = await createProject(name)
            navigate(`/p/${project.id}`)
          },
        })
      },

      rename(project: ProjectRef, onDone: (name: string) => void) {
        askName({
          title: 'Rename video',
          hint: 'The name is also used for the exported files.',
          initialName: project.name,
          actionLabel: 'Rename',
          async onSubmit(name) {
            await renameProject(project.id, name)
            onDone(name)
          },
        })
      },

      async duplicate(project: ProjectRef): Promise<ProjectRecord | undefined> {
        return duplicateProject(project.id)
      },

      remove(project: ProjectRef, onDone: () => void) {
        confirm({
          title: 'Delete video',
          message: (
            <>
              Delete “{project.name}” with its logo and settings? This cannot be undone. Files you have already
              exported stay where they are.
            </>
          ),
          actionLabel: 'Delete',
          danger: true,
          async onConfirm() {
            await deleteProject(project.id)
            onDone()
          },
        })
      },
    }),
    [askName, confirm, navigate],
  )
}
