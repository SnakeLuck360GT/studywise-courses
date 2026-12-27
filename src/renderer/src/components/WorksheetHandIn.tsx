import { useEffect, useRef, useState } from 'react'
import { Camera, FileText, ImagePlus, QrCode, Send, X } from 'lucide-react'
import { MAX_PAGES, MAX_PDF_BYTES, MAX_SUBMISSION_CHARS, isPdfPage, type WorksheetPage } from '@shared/worksheet'
import type { HandInFor } from '@shared/drops'
import { api, errorText } from '../lib/api'
import { toast, useStore } from '../lib/store'
import { shrinkImage } from '../lib/image'
import { IS_MOBILE, PHONE_UI } from '../lib/platform'
import { Button, Textarea, cx } from './ui'

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
const isPhoto = (f: File) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|heic|heif)$/i.test(f.name)

export const readPdf = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader()
    // Some phones give a PDF no type.
    r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, 'data:application/pdf;base64,'))
    r.onerror = () => rej(new Error(`${f.name} couldn’t be read.`))
    r.readAsDataURL(f)
  })

/** Handed-in pages, small: click a photo to see it full size. */
export function PageThumbs({ pages, onRemove }: { pages: WorksheetPage[]; onRemove?: (id: string) => void }) {
  const [big, setBig] = useState<WorksheetPage | null>(null)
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
  return (
    <>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2" aria-label="Pages">
        {pages.map((p, i) => (
          <li key={p.id} className="relative overflow-hidden rounded-lg border border-line bg-surface">
            {isPdfPage(p) ? (
              <div className="grid h-28 place-items-center p-2 text-center text-[0.78rem]">
                <span>
                  <FileText className="mx-auto mb-1 size-6 text-accent" />
                  <span className="line-clamp-2 [overflow-wrap:anywhere]">{p.name || 'PDF'}</span>
                </span>
              </div>
            ) : (
              <button type="button" className="block w-full" onClick={() => setBig(p)} aria-label={`Look at page ${i + 1}`}>
                <img src={p.data} alt={`Page ${i + 1}`} className="h-28 w-full object-cover" />
              </button>
            )}
            {onRemove && (
              <button type="button" className="absolute top-1 right-1 rounded-md bg-surface/90 p-1 text-muted shadow-sm hover:text-bad" onClick={() => onRemove(p.id)} aria-label={`Remove page ${i + 1}`}>
                <X className="size-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {big && (
        <div data-modal className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setBig(null)} role="dialog" aria-label="Page">
          <img src={big.data} alt="Your page" className="max-h-full max-w-full rounded-lg bg-white" />
        </div>
      )}
    </>
  )
}

/** Hand in your answers, like leaving a review: add photos or a PDF, say anything the marker should know, send. */
export function HandIn({ of, again, onPhone, onDone }: { of: HandInFor; again?: boolean; /** Shows the QR code to send them from your phone. */ onPhone?: () => void; onDone: () => void }) {
  const [pages, setPages] = useState<WorksheetPage[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [over, setOver] = useState(false)
  const files = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)

  const add = async (list: FileList | File[]) => {
    const all = [...list]
    const ok = all.filter((f) => isPdf(f) || isPhoto(f))
    if (ok.length < all.length) toast('Hand in photos or PDFs.', 'bad')
    if (!ok.length) return
    setBusy(true)
    const out: WorksheetPage[] = []
    try {
      // One at a time: phone photos are big, and several at once can run a phone out of memory.
      for (const f of ok) {
        if (isPdf(f) && f.size > MAX_PDF_BYTES) throw new Error(`${f.name} is too big (12 MB at most).`)
        out.push({ id: crypto.randomUUID(), name: f.name || 'Photo', data: isPdf(f) ? await readPdf(f) : await shrinkImage(f, 2000, 0.85) })
      }
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
    }
    setPages((cur) => {
      if (cur.length + out.length > MAX_PAGES) toast(`At most ${MAX_PAGES} pages. Put them in one PDF instead.`, 'bad')
      return [...cur, ...out].slice(0, MAX_PAGES)
    })
  }
  const latest = useRef(add)
  latest.current = add
  useEffect(() => {
    if (IS_MOBILE) return
    const onPaste = (e: ClipboardEvent) => {
      const got = [...(e.clipboardData?.files ?? [])]
      if (!got.length || document.querySelector('[data-modal]')) return
      e.preventDefault()
      void latest.current(got)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  const send = async () => {
    if (pages.reduce((n, p) => n + p.data.length, 0) > MAX_SUBMISSION_CHARS) return void toast('That’s too much to hand in at once. Use fewer or smaller files.', 'bad')
    setSending(true)
    try {
      await api.courses.handIn({ ...of, note, pages: pages.map(({ name, data }) => ({ name, data })) })
      setPages([])
      setNote('')
      useStore.getState().bump()
      onDone()
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setSending(false)
    }
  }

  return (
    <section
      aria-label="Hand in your answers"
      className={cx('rounded-xl border bg-surface p-5 transition-colors', over ? 'border-accent bg-accent-soft/40' : 'border-line')}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        void add(e.dataTransfer.files)
      }}
    >
      <h2 className="text-[1.05rem] font-semibold tracking-tight">{again ? 'Hand in another go' : 'Hand in your answers'}</h2>
      <p className="mt-1 text-[0.9rem] text-muted">{of.block === null && 'Number your answers. '}Photos or a PDF, in any order. You can drop or paste them here too.</p>
      <div className="mt-4 flex flex-col gap-3">
        {pages.length > 0 && <PageThumbs pages={pages} onRemove={(id) => setPages((c) => c.filter((p) => p.id !== id))} />}
        <div className="flex flex-wrap gap-2">
          {PHONE_UI && (
            <Button size="lg" loading={busy} onClick={() => camera.current?.click()}>
              <Camera className="size-4" /> Take a photo
            </Button>
          )}
          <Button size={PHONE_UI ? 'lg' : 'md'} loading={busy} onClick={() => files.current?.click()}>
            <ImagePlus className="size-4" /> {pages.length ? 'Add more' : 'Add photos or a PDF'}
          </Button>
          {onPhone && (
            <Button onClick={onPhone}>
              <QrCode className="size-4" /> Send from my phone or iPad
            </Button>
          )}
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => (e.target.files && void add([...e.target.files]), (e.target.value = ''))} />
          <input ref={files} type="file" multiple accept="image/*,application/pdf,.pdf" className="hidden" onChange={(e) => (e.target.files && void add([...e.target.files]), (e.target.value = ''))} />
        </div>
        <Textarea rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} aria-label="A note to the marker" placeholder="A note to the marker (optional)" />
        <Button variant="primary" size="lg" className="self-start" disabled={!pages.length || busy} loading={sending} onClick={() => void send()}>
          <Send className="size-4" /> Hand it in
        </Button>
      </div>
    </section>
  )
}
