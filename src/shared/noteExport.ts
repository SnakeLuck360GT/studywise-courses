// Notes out of Studywise as Markdown: one note as a .md, or a folder (and the
// folders inside it) as a .zip with the same folders, a .md per note, and the
// pictures in attachments/ at the top.

import { exportMarkdown, type ExportFile } from './noteFormats'

interface FolderLike {
  id: string
  name: string
  parent_id: string | null
}
interface NoteLike {
  id: string
  folder_id: string | null
  title: string
  module: string
  type: string
  week: string
  content: string
}

/** A file or folder name that works on every system. */
export const fileName = (s: string, fallback = 'Untitled'): string =>
  s
    .replace(/[/\\:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120) || fallback

/** The folder and every folder inside it (any depth), each with its path from the folder's own. */
export function folderTree(rootId: string, folders: FolderLike[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const walk = (id: string, path: string[]) => {
    if (out.has(id)) return
    out.set(id, path)
    const kids = folders.filter((f) => f.parent_id === id)
    const used = new Set<string>()
    for (const k of kids) {
      let name = fileName(k.name, 'Folder')
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${fileName(k.name, 'Folder')} (${n})`
      used.add(name.toLowerCase())
      walk(k.id, [...path, name])
    }
  }
  walk(rootId, [])
  return out
}

/**
 * Everything in a folder's export: a .md per note (in its folder's place, the
 * same title twice gets a number) and the pictures they show. Paths start with
 * the folder's own name. `null` as the folder: every note, by folder.
 */
export function folderExport(root: FolderLike | null, folders: FolderLike[], notes: NoteLike[]): { name: string; files: ExportFile[] } {
  const top = root ? fileName(root.name, 'Notes') : 'Notes'
  let where: Map<string, string[]>
  if (root) where = folderTree(root.id, folders)
  else {
    // Every folder from the top, and notes in no folder at the top.
    where = new Map()
    const used = new Set<string>()
    for (const f of folders.filter((x) => !x.parent_id || !folders.some((p) => p.id === x.parent_id))) {
      let name = fileName(f.name, 'Folder')
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${fileName(f.name, 'Folder')} (${n})`
      used.add(name.toLowerCase())
      for (const [id, path] of folderTree(f.id, folders)) where.set(id, [name, ...path])
    }
  }
  const files: ExportFile[] = []
  const taken = new Set<string>()
  const pictures = new Set<string>()
  for (const n of notes) {
    const dirs = n.folder_id && where.has(n.folder_id) ? where.get(n.folder_id)! : root ? null : []
    if (!dirs) continue
    const base = [top, ...dirs].join('/')
    let name = fileName(n.title)
    for (let k = 2; taken.has(`${base}/${name}.md`.toLowerCase()); k++) name = `${fileName(n.title)} (${k})`
    taken.add(`${base}/${name}.md`.toLowerCase())
    const out = exportMarkdown(n, '../'.repeat(dirs.length))
    files.push({ path: `${base}/${name}.md`, text: out.markdown, source: null })
    for (const f of out.files) {
      const path = `${top}/${f.path}`
      if (pictures.has(path)) continue
      pictures.add(path)
      files.push({ ...f, path })
    }
  }
  return { name: top, files }
}
