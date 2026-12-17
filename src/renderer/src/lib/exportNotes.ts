// Notes out as Markdown, on every device: one note as a .md (a .zip when it
// has pictures, so they come too), or a folder with everything in it as a
// .zip that keeps its folders. The desktop app asks where to save it; the
// phone puts it in Downloads; the website downloads it.

import JSZip from 'jszip'
import { exportMarkdown, type ExportFile } from '@shared/noteFormats'
import { fileName, folderExport, folderTree } from '@shared/noteExport'
import { api, errorText } from './api'
import { toast } from './store'
import { IS_MOBILE, mobile } from './platform'

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** A picture in a note, from the app's files (on the phone, its cache, the computer or the cloud). */
async function pictureBytes(source: string): Promise<Uint8Array | null> {
  try {
    const url = IS_MOBILE ? await mobile().fileUrl(source) : source
    if (!url) return null
    const r = await fetch(url)
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
  } catch {
    return null
  }
}

async function zipOf(files: ExportFile[]): Promise<{ bytes: Uint8Array; missing: number }> {
  const zip = new JSZip()
  let missing = 0
  for (const f of files) {
    if (f.text !== null) zip.file(f.path, f.text)
    else {
      const b = f.source ? await pictureBytes(f.source) : null
      if (b) zip.file(f.path, b)
      else missing++
    }
  }
  return { bytes: await zip.generateAsync({ type: 'uint8array' }), missing }
}

/** Keeps the file where this device keeps files; says where, or nothing if you cancelled. */
async function keep(name: string, mime: string, bytes: Uint8Array): Promise<string | null> {
  const base64 = toBase64(bytes)
  if (IS_MOBILE) return mobile().saveFile({ name, mime, base64 })
  const file = await api.io.saveExport({ name, base64 })
  return file ? `Saved to ${file}` : null
}

const MD = 'text/markdown'
const ZIP = 'application/zip'

/** One note as Markdown. */
export async function exportNoteMarkdown(noteId: string): Promise<void> {
  try {
    const n = await api.notes.get({ id: noteId })
    const out = exportMarkdown(n)
    const name = fileName(n.title)
    let said: string | null
    if (out.files.length) {
      const { bytes, missing } = await zipOf([{ path: `${name}.md`, text: out.markdown, source: null }, ...out.files])
      said = await keep(`${name}.zip`, ZIP, bytes)
      if (said && missing) said += ` ${missing} picture${missing === 1 ? '' : 's'} couldn’t be found, so ${missing === 1 ? 'it’s' : 'they’re'} left out.`
    } else said = await keep(`${name}.md`, MD, new TextEncoder().encode(out.markdown))
    if (said) toast(said, 'good')
  } catch (e) {
    toast(errorText(e), 'bad')
  }
}

/** A folder (with the folders inside it) as a .zip of Markdown, or every note when folderId is null. */
export async function exportFolderMarkdown(folderId: string | null): Promise<void> {
  try {
    const [folders, list] = await Promise.all([api.folders.list({ kind: 'note' }), api.notes.list()])
    const root = folderId ? (folders.find((f) => f.id === folderId) ?? null) : null
    if (folderId && !root) throw new Error('That folder isn’t there any more.')
    // Only the notes going in are read in full.
    const inside = root ? folderTree(root.id, folders) : null
    const notes = await Promise.all(list.filter((n) => !inside || (n.folder_id && inside.has(n.folder_id))).map((n) => api.notes.get({ id: n.id })))
    const { name, files } = folderExport(root, folders, notes)
    const count = files.filter((f) => f.path.endsWith('.md') && f.text !== null).length
    if (!count) {
      toast(root ? `${root.name} has no notes to export.` : 'There are no notes to export.', 'info')
      return
    }
    const { bytes, missing } = await zipOf(files)
    let said = await keep(`${name}.zip`, ZIP, bytes)
    if (!said) return
    said = `${count} note${count === 1 ? '' : 's'} exported. ${said}`
    if (missing) said += ` ${missing} picture${missing === 1 ? '' : 's'} couldn’t be found, so ${missing === 1 ? 'it’s' : 'they’re'} left out.`
    toast(said, 'good')
  } catch (e) {
    toast(errorText(e), 'bad')
  }
}
