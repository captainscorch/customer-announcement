import { nameFromLogoFile } from './settings'

const urls = import.meta.glob<string>('../../sample-logos/*.{svg,png}', {
  query: '?url',
  import: 'default',
  eager: true,
})

export interface SampleLogo {
  name: string
  fileName: string
  url: string
}

function displayName(fileName: string): string {
  return fileName
    .replace(/\.\w+$/, '')
    .split('-')
    .map((word) => (word === 'ai' ? 'AI' : word[0].toUpperCase() + word.slice(1)))
    .join(' ')
}

/**
 * The customer a logo stands for: the sample's name, or what an uploaded file is called. Empty
 * without a logo and for a file name that names nobody.
 */
export function customerOfLogo(logoName: string | null, logoSample?: string | null): string {
  const sample = logoSample ? SAMPLE_LOGOS.find((s) => s.fileName === logoSample) : undefined
  return sample?.name ?? nameFromLogoFile(logoName)
}

export const SAMPLE_LOGOS: SampleLogo[] = Object.entries(urls)
  .map(([path, url]) => {
    const fileName = path.slice(path.lastIndexOf('/') + 1)
    return { name: displayName(fileName), fileName, url }
  })
  .sort((a, b) => a.name.localeCompare(b.name))

export async function loadSampleLogo(sample: SampleLogo): Promise<File> {
  const response = await fetch(sample.url)
  if (!response.ok) throw new Error(`The ${sample.name} sample could not be loaded.`)
  const blob = await response.blob()
  return new File([blob], sample.fileName, { type: blob.type })
}
