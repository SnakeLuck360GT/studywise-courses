// Keeping a file made in the app (an export): on Android it goes in
// Downloads/Studywise (android/…/FileSavePlugin.java; before Android 10, the
// share sheet instead), in a browser it downloads, and on iPhone it goes to
// the share sheet when there is one.

import { registerPlugin } from '@capacitor/core'

interface FileSavePlugin {
  save(input: { name: string; mime: string; base64: string }): Promise<{ where: 'downloads' | 'shared' }>
}
const native = registerPlugin<FileSavePlugin>('FileSave')

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

function download(name: string, mime: string, base64: string): void {
  const url = URL.createObjectURL(new Blob([bytes(base64)], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export async function saveFile(platform: 'android' | 'ios' | 'web', input: { name: string; mime: string; base64: string }): Promise<string | null> {
  if (platform === 'android') {
    const r = await native.save(input)
    return r.where === 'downloads' ? `Saved to Downloads/Studywise as ${input.name}.` : 'Shared.'
  }
  if (platform === 'ios' && typeof navigator.share === 'function') {
    const file = new File([bytes(input.base64)], input.name, { type: input.mime })
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] })
        return 'Shared.'
      } catch (e) {
        if ((e as Error).name === 'AbortError') return null
      }
    }
  }
  download(input.name, input.mime, input.base64)
  return `Downloaded ${input.name}.`
}
