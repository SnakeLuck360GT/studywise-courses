import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, X } from 'lucide-react'
import type { Card as CardT } from '@shared/types'
import type { Topic, TopicSection } from '@shared/course'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { Markdown } from './Markdown'
import { Button, Kbd, ProgressBar } from './ui'

// Before a review of the cards you got wrong: the notes they came from, a
// section at a time in course order (week, topic, section), so you go over
// what you missed before you're asked again. Then the cards, in that order.

interface Lesson {
  key: string
  /** Week · topic, or the note's title. */
  where: string
  heading: string
  /** The section (or note) itself. */
  section: TopicSection | null
  notes: string
  goal: string
  /** Opens it where it lives. */
  topicId: string | null
  index: number | null
  noteId: string | null
  cardIds: string[]
}

const topicOf = (c: CardT) => (c.source?.type === 'topic' && c.source.ref ? c.source.ref : null)
const noteOf = (c: CardT) => (c.source?.type === 'note' ? (c.source.noteId ?? c.source.ref ?? null) : null)

/** Where the cards came from, a lesson each, in course order; cards from nowhere in particular aren't in any. */
async function lessonsFor(cards: CardT[]): Promise<Lesson[]> {
  const wrong = new Set(cards.map((c) => c.id))
  const topicIds = [...new Set(cards.flatMap((c) => topicOf(c) ?? []))]
  const topics = (await Promise.all(topicIds.map((id) => api.courses.topic({ id }).catch(() => null)))).filter((t): t is Topic => !!t?.content)
  const courses = new Map(
    await Promise.all([...new Set(topics.map((t) => t.course_id))].map(async (id) => [id, await api.courses.get({ id }).catch(() => null)] as const))
  )
  const weekOf = (t: Topic) => {
    const c = courses.get(t.course_id)
    const i = c?.weeks.findIndex((w) => w.id === t.week_id) ?? -1
    return { order: i < 0 ? 999 : i, label: i < 0 ? '' : c!.weeks[i].label }
  }
  topics.sort((a, b) => weekOf(a).order - weekOf(b).order || a.position - b.position)

  const out: Lesson[] = []
  for (const t of topics) {
    const content = t.content!
    const title = content.title || t.plan.title
    const where = [weekOf(t).label, title].filter(Boolean).join(' · ')
    const mine = cards.filter((c) => topicOf(c) === t.id).map((c) => c.id)
    const placed = new Set<string>()
    content.sections.forEach((s, i) => {
      const ids = (s.cards ?? []).flatMap((c) => (c.id && wrong.has(c.id) && mine.includes(c.id) ? [c.id] : []))
      if (!ids.length) return
      ids.forEach((id) => placed.add(id))
      out.push({ key: `${t.id}:${i}`, where, heading: s.heading, section: s, notes: s.notes, goal: content.goal, topicId: t.id, index: i, noteId: null, cardIds: ids })
    })
    // Cards from before each section kept its own: the whole topic, briefly.
    const rest = mine.filter((id) => !placed.has(id))
    if (rest.length)
      out.push({
        key: `${t.id}:all`,
        where,
        heading: title,
        section: null,
        notes: content.sections.map((s) => `### ${s.heading}\n\n${s.notes}`).join('\n\n'),
        goal: content.goal,
        topicId: t.id,
        index: null,
        noteId: null,
        cardIds: rest
      })
  }
  // Cards made from your notes: the note.
  const noteIds = [...new Set(cards.flatMap((c) => noteOf(c) ?? []))]
  for (const id of noteIds) {
    const n = await api.notes.get({ id }).catch(() => null)
    if (!n?.content.trim()) continue
    out.push({ key: `note:${id}`, where: [n.module, n.week && `Week ${n.week}`].filter(Boolean).join(' · ') || 'Your notes', heading: n.title, section: null, notes: n.content, goal: '', topicId: null, index: null, noteId: id, cardIds: cards.filter((c) => noteOf(c) === id).map((c) => c.id) })
  }
  return out
}

function Figure({ section }: { section: TopicSection }) {
  const [img, setImg] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const f = section.figure
  useEffect(() => {
    if (!f) return
    let live = true
    api.courses
      .figure({ fileId: f.fileId, page: f.page })
      .then((u) => live && setImg(u))
      .catch(() => live && setBad(true))
    return () => {
      live = false
    }
  }, [f?.fileId, f?.page])
  if (!f || bad) return null
  return (
    <figure className="mt-6">
      {img ? <img src={img} alt={f.caption} className="mx-auto max-h-[50vh] w-auto rounded-lg border border-line bg-white object-contain" /> : <div className="skeleton aspect-[4/3] w-full" />}
      {f.caption && <figcaption className="mt-2 text-[0.9rem] text-muted">{f.caption}</figcaption>}
    </figure>
  )
}

/**
 * The reteach before the cards. onDone gets the cards' ids in the order they
 * were taught (cards with nothing to teach from at the end).
 */
export function Reteach({ cards, name, onDone, onLeave }: { cards: CardT[]; name: string; onDone: (order: string[]) => void; onLeave: () => void }) {
  const go = useStore((s) => s.go)
  const [lessons, setLessons] = useState<Lesson[] | null>(null)
  const [at, setAt] = useState(0)
  const ids = cards.map((c) => c.id).join(',')
  useEffect(() => {
    let live = true
    void lessonsFor(cards)
      .catch(() => [] as Lesson[])
      .then((l) => live && setLessons(l))
    return () => {
      live = false
    }
  }, [ids])
  const order = useMemo(() => {
    const taught = (lessons ?? []).flatMap((l) => l.cardIds)
    const seen = new Set(taught)
    return [...new Set(taught), ...cards.map((c) => c.id).filter((id) => !seen.has(id))]
  }, [lessons, ids])
  // Nothing to teach from (cards you made by hand, say): straight to the cards.
  useEffect(() => {
    if (lessons && !lessons.length) onDone(order)
  }, [lessons])

  const l = lessons?.[at]
  const last = !!lessons && at >= lessons.length - 1
  const next = () => (last ? onDone(order) : setAt((a) => a + 1))
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable]')) return
      if (e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault()
        next()
      } else if (e.key === 'ArrowLeft') setAt((a) => Math.max(0, a - 1))
      else if (e.key === 'Escape') onLeave()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  if (!lessons || !l)
    return (
      <div className="grid h-full place-items-center">
        <div className="skeleton h-80 w-[min(640px,90vw)]" />
      </div>
    )
  const coming = l.cardIds.length
  return (
    <div className="flex min-h-full flex-col px-[clamp(16px,3vw,40px)] pt-5 pb-8">
      <div className="mx-auto flex w-full max-w-[860px] items-center gap-4">
        <Button variant="ghost" size="icon" onClick={onLeave} title="End (esc)">
          <X className="size-5" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex items-center justify-between gap-3 text-[0.85rem] text-muted">
            <span className="truncate font-semibold">{name} · Before the cards you got wrong</span>
            <span className="shrink-0">
              {at + 1} / {lessons.length}
            </span>
          </div>
          <ProgressBar value={(at + 1) / lessons.length} />
        </div>
        <Button variant="ghost" size="sm" onClick={() => onDone(order)} title="Straight to the cards">
          Skip to cards
        </Button>
      </div>

      <div className="mx-auto mt-6 w-full max-w-[760px]">
        {at === 0 && (
          <p className="mb-4 rounded-xl bg-accent-soft px-4 py-3 text-[0.92rem]">
            You got {cards.length === 1 ? 'a card' : `${cards.length} cards`} wrong. First, the {lessons.length === 1 ? 'part' : `${lessons.length} parts`} of the course {cards.length === 1 ? 'it came' : 'they came'} from, then the cards again.
          </p>
        )}
        <div key={l.key} className="pop-in rounded-xl border border-line bg-surface p-[clamp(18px,3.4vw,36px)]">
          <div className="mb-2 text-[0.85rem] font-semibold text-accent">{l.where}</div>
          <h2 className="mb-4 text-[clamp(1.35rem,2.6vw,1.85rem)] leading-tight font-semibold tracking-tight">{l.heading}</h2>
          <div className={l.section ? '' : 'max-h-[60vh] overflow-y-auto pr-1'}>
            <Markdown className="text-[1.05rem] leading-relaxed">{l.notes}</Markdown>
          </div>
          {l.section && <Figure section={l.section} />}
        </div>
        <div className="mt-4 text-[0.88rem] text-muted">
          {coming === 1 ? '1 card' : `${coming} cards`} you got wrong {coming === 1 ? 'comes' : 'come'} from this.
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="lg" onClick={next}>
            {last ? `Now the cards (${cards.length})` : 'Next'} <ArrowRight className="size-4" /> <Kbd className="ml-1 border-current/30">↩</Kbd>
          </Button>
          {at > 0 && (
            <Button variant="ghost" onClick={() => setAt((a) => a - 1)}>
              <ArrowLeft className="size-4" /> Back
            </Button>
          )}
          {(l.topicId || l.noteId) && (
            <Button variant="ghost" className="ml-auto" onClick={() => go(l.topicId ? { name: 'topic', id: l.topicId, ...(l.index !== null ? { section: l.index } : {}) } : { name: 'notes', id: l.noteId })}>
              <BookOpen className="size-4" /> Open {l.topicId ? 'the topic' : 'the note'}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
