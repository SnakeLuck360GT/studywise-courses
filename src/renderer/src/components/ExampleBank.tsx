import { useEffect, useRef, useState } from 'react'
import { FileText, ImagePlus, PenLine, Upload, X } from 'lucide-react'
import { EXAMPLE_IMAGE_EXT, EXAMPLE_TEXT_EXT, MAX_EXAMPLE_IMAGES, exampleGroup, typedExampleId, type CourseExample, type ExampleGroup } from '@shared/cram'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { IS_MOBILE } from '../lib/platform'
import { Button, InfoTip, Textarea, cx } from './ui'

/** Screenshots are shrunk to this many pixels on their long side: plenty to read a question, small enough to sync. */
const IMAGE_MAX_SIDE = 1800

const isImage = (f: File) => f.type.startsWith('image/') || EXAMPLE_IMAGE_EXT.some((x) => f.name.toLowerCase().endsWith(x))
const isText = (f: File) => EXAMPLE_TEXT_EXT.some((x) => f.name.toLowerCase().endsWith(x))

/** A picture as a JPEG data URL, shrunk to fit IMAGE_MAX_SIDE. */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image()
      i.onload = () => res(i)
      i.onerror = () => rej(new Error(`${file.name} couldn’t be opened as a picture.`))
      i.src = url
    })
    const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const g = canvas.getContext('2d')!
    // Screenshots with see-through parts would go black as a JPEG.
    g.fillStyle = '#fff'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.88)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Typed examples waiting to be saved (they save a moment after you stop typing), by their row id. */
const pending = new Map<string, () => Promise<void>>()
/** Save any examples still being typed now, before something reads them (writing a test straight after typing). */
export async function flushExampleSaves(): Promise<void> {
  await Promise.all([...pending.values()].map((save) => save()))
}

/**
 * The course's example questions: paste them, upload .md/.txt files, or add
 * screenshots of past-paper questions (upload, drop, or paste one). They're
 * kept with the course, so the end-of-course test and cram papers both use
 * them, and they sync to your other devices.
 */
export function ExampleBank({ courseId, onCount, group = 'exam', pasteAnywhere }: { courseId: string; onCount?: (n: number) => void; group?: ExampleGroup; /** A screenshot or text pasted anywhere on the page (not into a box) is added as an example. */ pasteAnywhere?: boolean }) {
  const version = useStore((s) => s.version)
  const [items, setItems] = useState<CourseExample[] | null>(null)
  const [typed, setTyped] = useState('')
  // The box to type examples in: shut until you ask for it (or paste text onto the page).
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [big, setBig] = useState<CourseExample | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const typedId = typedExampleId(courseId, group)

  useEffect(() => {
    let live = true
    api.courses
      .examples({ courseId })
      .then((all) => {
        if (!live) return
        const list = all.filter((e) => exampleGroup(e) === group)
        setItems(list)
        // Don't overwrite what you're typing with a synced copy.
        if (!timer.current) setTyped(list.find((e) => e.id === typedId)?.data ?? '')
      })
      .catch(() => live && setItems([]))
    return () => {
      live = false
    }
  }, [courseId, version, typedId, group])

  useEffect(() => {
    if (!big) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setBig(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [big])

  const count = (items ?? []).filter((e) => e.id !== typedId).length + (typed.trim() ? 1 : 0)
  useEffect(() => onCount?.(count), [count, onCount])

  // Leaving straight after typing still saves it.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
      void pending.get(typedId)?.()
    },
    [typedId]
  )
  const type = (text: string) => {
    setTyped(text)
    if (timer.current) clearTimeout(timer.current)
    const save = () => {
      pending.delete(typedId)
      return api.courses
        .setTypedExamples({ courseId, text, group })
        .then(
          () => {},
          (e) => {
            toast(errorText(e), 'bad')
          }
        )
    }
    pending.set(typedId, save)
    timer.current = setTimeout(() => {
      timer.current = null
      void save()
    }, 600)
  }

  const add = async (list: FileList | File[]): Promise<boolean> => {
    const files = [...list]
    const ok = files.filter((f) => isImage(f) || isText(f))
    if (ok.length < files.length) toast('Examples can be screenshots (PNG, JPEG, WebP) or Markdown/text files.', 'bad')
    if (!ok.length) return false
    setBusy(true)
    try {
      const out = await Promise.all(
        ok.map(async (f, i) =>
          isImage(f)
            ? { kind: 'image' as const, name: f.name && f.name !== 'image.png' ? f.name : `Screenshot ${new Date().toLocaleString()}${ok.length > 1 ? ` (${i + 1})` : ''}`, data: await shrink(f) }
            : { kind: 'text' as const, name: f.name, data: await f.text() }
        )
      )
      setItems((await api.courses.addExamples({ courseId, items: out.filter((x) => x.data.trim()), group })).filter((e) => exampleGroup(e) === group))
      return true
    } catch (e) {
      toast(errorText(e), 'bad')
      return false
    } finally {
      setBusy(false)
    }
  }
  const remove = async (e: CourseExample) => {
    setItems((cur) => cur?.filter((x) => x.id !== e.id) ?? cur)
    await api.courses.removeExample({ id: e.id }).catch((err) => toast(errorText(err), 'bad'))
  }

  // Pasting anywhere on the page (not into a box, and not with a dialog open): a screenshot is added, text goes with what you've typed.
  const latest = useRef({ typed, type, add })
  latest.current = { typed, type, add }
  useEffect(() => {
    if (!pasteAnywhere) return
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !e.clipboardData) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]') || document.querySelector('[data-modal]')) return
      const pics = [...e.clipboardData.files].filter(isImage)
      if (pics.length) {
        e.preventDefault()
        void latest.current.add(pics).then((ok) => ok && toast(pics.length === 1 ? 'Screenshot added to your example questions' : `${pics.length} screenshots added to your example questions`, 'good'))
        return
      }
      const text = e.clipboardData.getData('text/plain').trim()
      if (!text) return
      e.preventDefault()
      const cur = latest.current.typed.trim()
      latest.current.type(cur ? `${cur}\n\n${text}` : text)
      setOpen(true)
      toast('Added to your example questions', 'good')
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [pasteAnywhere])

  const images = (items ?? []).filter((e) => e.kind === 'image')
  const files = (items ?? []).filter((e) => e.kind === 'text' && e.id !== typedId)
  return (
    <div
      className={cx('flex flex-col gap-3 rounded-xl border-2 border-dashed p-3 transition-colors', over ? 'border-accent bg-accent-soft/30' : 'border-transparent')}
      onDragOver={(e) => {
        if (![...e.dataTransfer.items].some((i) => i.kind === 'file')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        setOver(false)
        void add(e.dataTransfer.files)
      }}
      onPaste={(e) => {
        // A screenshot on the clipboard (⌘⇧⌃4 on a Mac, Win+Shift+S on Windows) goes straight in.
        const pics = [...e.clipboardData.files].filter(isImage)
        if (!pics.length) return
        e.preventDefault()
        void add(pics)
      }}
    >
      {open && (
        <Textarea
          rows={6}
          autoFocus={!typed}
          value={typed}
          onChange={(e) => type(e.target.value)}
          placeholder={
            group === 'code'
              ? 'Paste or type example coding questions, e.g.\n\n1. Write a function sum_evens(xs) that returns the sum of the even numbers in a list. [4 marks]\n\n2. What does this print?\n   for i in range(3): print(i * 2)'
              : 'Paste or type example questions, e.g.\n\n1. Which of the following best describes the work function?\n   A. … B. … C. … D. …\n\n2. Explain why increasing the intensity of light below the threshold frequency does not release electrons. [4 marks]'
          }
          className="font-mono text-[0.88rem]"
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={open ? 'soft' : 'outline'} onClick={() => setOpen(!open)} aria-expanded={open}>
          <PenLine className="size-4" /> {open ? 'Done typing' : typed.trim() ? `Typed questions · ${typed.trim().length.toLocaleString()} chars` : 'Type some'}
        </Button>
        <Button size="sm" variant="outline" loading={busy} onClick={() => fileRef.current?.click()}>
          {IS_MOBILE ? <ImagePlus className="size-4" /> : <Upload className="size-4" />} Add screenshots or files
        </Button>
        {!IS_MOBILE && count === 0 && <span className="text-[0.82rem] text-muted">{pasteAnywhere ? 'or paste a screenshot anywhere on this page' : 'or drop or paste a screenshot here'}</span>}
        <InfoTip label="About adding examples">
          {IS_MOBILE ? 'Photos or screenshots of past papers' : 'Screenshots of past papers (paste them, or drop them here)'}, or {group === 'code' ? '.md, .txt or code files' : '.md files'}. Kept with the course for {group === 'code' ? 'its coding tests and the coding questions in its tests and cram papers' : 'its tests and cram papers'}.
        </InfoTip>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={[...EXAMPLE_TEXT_EXT, ...EXAMPLE_IMAGE_EXT, 'image/*'].join(',')}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void add(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {images.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2" aria-label="Example screenshots">
          {images.map((e) => (
            <li key={e.id} className="group relative overflow-hidden rounded-lg border border-line bg-surface">
              <button className="block w-full" onClick={() => setBig(e)} title={e.name}>
                <img src={e.data} alt={e.name} className="h-24 w-full object-cover object-top" />
              </button>
              <div className="truncate px-2 py-1 text-[0.75rem] text-muted">{e.name}</div>
              <button
                className="absolute top-1 right-1 rounded-md bg-surface/90 p-0.5 text-muted opacity-0 shadow-sm transition-opacity group-hover:opacity-100 hover:text-bad focus:opacity-100 max-sm:opacity-100"
                onClick={() => void remove(e)}
                aria-label={`Remove ${e.name}`}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
          {images.length >= MAX_EXAMPLE_IMAGES && <li className="self-center text-[0.8rem] text-muted">That’s the most ({MAX_EXAMPLE_IMAGES}).</li>}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map((f) => (
            <li key={f.id} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface py-1 pr-1 pl-2.5 text-[0.86rem]">
              <FileText className="size-3.5 text-muted" />
              <span className="max-w-[16rem] truncate font-medium">{f.name}</span>
              <span className="text-[0.78rem] text-muted">{f.data.length.toLocaleString()} chars</span>
              <button className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-bad" onClick={() => void remove(f)} aria-label={`Remove ${f.name}`}>
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {big && (
        <div data-modal className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={() => setBig(null)} role="dialog" aria-label={big.name}>
          <img src={big.data} alt={big.name} className="max-h-full max-w-full rounded-lg bg-white shadow-xl" />
        </div>
      )}
    </div>
  )
}
