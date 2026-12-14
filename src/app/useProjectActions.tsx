import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppDialogs } from '../components/dialogs'
import { createProject, duplicateProject, putLogo, renameProject, updateProject } from '../lib/db'
import { isAcceptedFile, prepareLogo } from '../lib/logo'
import { loadSampleLogo, type SampleLogo } from '../lib/samples'
import { nameFromLogoFile, UNTITLED, type SceneId } from '../lib/settings'
import { getFormat } from '../lib/types'
import { readBreaks } from '../lib/wordBreaks'
import { useDeletions } from './deletions'
import { renderPoster } from './engineAdapter'
import type { ProjectRecord } from '../lib/types'

type ProjectRef = Pick<ProjectRecord, 'id' | 'name'>

/** What can be done with a project from the dashboard or the editor, dialogs included. */
export function useProjectActions() {
  const navigate = useNavigate()
  const { askName } = useAppDialogs()
  const { remove } = useDeletions()

  return useMemo(
    () => ({
      /** Asks for a name, then opens the new video in the editor: in the given style, or else in a new video's. */
      create(sceneId?: SceneId) {
        askName({
          title: 'New video',
          hint: 'Usually the customer’s name. You can change it later.',
          placeholder: 'Acme',
          actionLabel: 'Create',
          async onSubmit(name) {
            const project = await createProject(name)
            if (sceneId) await updateProject(project.id, { settings: { ...project.settings, sceneId } })
            navigate(`/p/${project.id}`)
          },
        })
      },

      /**
       * A finished video to play with: named after the sample, with its logo, in the given style
       * and with a new video's settings otherwise. That makes it light whatever theme the app is
       * in: the app's theme is the interface's, a video's is its own. Opens in the editor, and has
       * its card on the dashboard.
       */
      async createFromSample(sample: SampleLogo, sceneId: SceneId) {
        const file = await loadSampleLogo(sample)
        const logo = await prepareLogo(file)
        // Its words are read while the video is made; the editor picks the reading up (src/lib/wordBreaks.ts).
        void readBreaks(logo)
        const project = await createProject(sample.name)
        const settings = { ...project.settings, sceneId }
        await putLogo(project.id, file)
        const thumbnail = await renderPoster({
          logo,
          settings,
          format: getFormat('landscape'),
          width: 640,
        }).catch(() => null)
        await updateProject(project.id, { settings, logoName: file.name, logoSample: sample.fileName, thumbnail })
        navigate(`/p/${project.id}`)
      },

      /**
       * A new video from a logo file alone, as a drop on the dashboard gives it: named after the
       * file, with a new video's settings. Opens in the editor. Throws, with a message for the
       * user, if the file is no SVG or PNG or cannot be read; nothing is created then.
       */
      async createFromFile(file: File) {
        if (!isAcceptedFile(file)) throw new Error('Please choose an SVG or PNG file.')
        const logo = await prepareLogo(file)
        void readBreaks(logo)
        const project = await createProject(nameFromLogoFile(file.name) || UNTITLED)
        await putLogo(project.id, file)
        const thumbnail = await renderPoster({
          logo,
          settings: project.settings,
          format: getFormat('landscape'),
          width: 640,
        }).catch(() => null)
        await updateProject(project.id, { logoName: file.name, thumbnail })
        navigate(`/p/${project.id}`)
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

      /**
       * Deletes at once, with a toast that takes it back. The question is asked where this is
       * called: the menu item has to be held.
       */
      async remove(project: ProjectRef, onDone: () => void) {
        await remove(project)
        onDone()
      },
    }),
    [askName, navigate, remove],
  )
}
