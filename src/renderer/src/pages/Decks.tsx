import { useEffect, useMemo, useState } from 'react'
import { keyLabel } from '@shared/keymap'
import { IS_SITE } from '../lib/platform'
import { ArrowLeft, Folder as FolderIcon, FolderOutput, FolderPlus, GraduationCap, Layers, MoreHorizontal, Play, Search, Trash2, Pencil, ChevronRight } from 'lucide-react'
import type { Deck, Folder } from '@shared/types'
import type { CourseFull, CourseSummary } from '@shared/course'
import { useStore, toast } from '../lib/store'
import { api, errorText } from '../lib/api'
import { runCommand, useCommands } from '../lib/commands'
import { askText, confirmDialog, chooseDialog } from '../lib/dialogs'
import { chooseReviewAll } from '../lib/reviewAll'
import { groupByFolder, useCollapsedFolders, type FolderGroup } from '../lib/collapsed'
import { Shell, PageTitle } from '../components/Shell'
import { Button, Card, Empty, Input, Menu, MenuItem, Pill, ProgressBar, cx } from '../components/ui'
import { RefactorDeckModal } from '../components/RefactorDeck'
import { useRowDrag } from '../lib/rowDrag'

type DeckRow = Deck & { card_count: number; due_count: number; reviewed_count: number }

export function Decks({ folderId, courseId }: { folderId: string | null; courseId?: string }) {
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [decks, setDecks] = useState<DeckRow[]>([])
  const [folders, setFolders] = useState<Folder[]>([])
  // Courses, a card each like on Courses; one opened shows its weeks' decks.
  const [courses, setCourses] = useState<CourseSummary[]>([])
  const [course, setCourse] = useState<CourseFull | null>(null)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [refactoring, setRefactoring] = useState<DeckRow | null>(null)

  const load = () => {
    void api.decks.list().then(setDecks)
    void api.folders.list({ kind: 'deck' }).then(setFolders)
    void api.courses.list().then(setCourses, () => setCourses([]))
  }
  useEffect(load, [version])
  useEffect(() => {
    setCourse(null)
    if (courseId) void api.courses.get({ id: courseId }).then(setCourse, () => setCourse(null))
  }, [courseId, version])

  /** Each course's decks: its folder's, and its old single deck. */
  const moduleDecks = useMemo(() => {
    const m = new Map<string, DeckRow[]>()
    for (const c of courses) m.set(c.id, decks.filter((d) => (c.deck_folder_id && d.folder_id === c.deck_folder_id) || d.id === c.deck_id))
    return m
  }, [courses, decks])
  const inModule = useMemo(() => new Set([...moduleDecks.values()].flat().map((d) => d.id)), [moduleDecks])
  const courseFolders = useMemo(() => new Set(courses.flatMap((c) => (c.deck_folder_id ? [c.deck_folder_id] : []))), [courses])
  // Searching or picking a folder lists every deck that matches, as before; otherwise modules are cards and the rest a list.
  const filtering = !!q.trim() || !!folderId

  const shown = useMemo(
    () => decks.filter((d) => (folderId ? d.folder_id === folderId : true) && d.name.toLowerCase().includes(q.toLowerCase()) && (filtering || !inModule.has(d.id))),
    [decks, folderId, q, filtering, inModule]
  )
  const folder = folders.find((f) => f.id === folderId)

  // "All" groups decks under their folders, which collapse. A filter shows every match.
  const { isCollapsed, toggle } = useCollapsedFolders()
  const listFolders = useMemo(() => (filtering ? folders : folders.filter((f) => !courseFolders.has(f.id))), [filtering, folders, courseFolders])
  const groups: FolderGroup<DeckRow>[] = useMemo(() => (!folderId && listFolders.length ? groupByFolder(shown, listFolders) : [{ folder: null, items: shown }]), [folderId, listFolders, shown])
  const isOpen = (g: FolderGroup<DeckRow>) => !g.folder || !!q || !isCollapsed(g.folder.id)
  // An opened module: each week's deck in week order, then any other decks in its folder.
  const weekDecks = useMemo(() => {
    if (!course) return []
    const mine = moduleDecks.get(course.id) ?? []
    const byId = new Map(decks.map((d) => [d.id, d]))
    const rows = course.weeks.map((w) => ({ week: w, deck: w.deck_id ? (byId.get(w.deck_id) ?? null) : null }))
    const used = new Set(rows.flatMap((r) => (r.deck ? [r.deck.id] : [])))
    return [...rows, ...mine.filter((d) => !used.has(d.id)).map((d) => ({ week: null, deck: d }))]
  }, [course, moduleDecks, decks])
  const visible = courseId ? weekDecks.flatMap((r) => (r.deck ? [r.deck] : [])) : groups.flatMap((g) => (isOpen(g) ? g.items : []))
  const visibleIndex = new Map(visible.map((d, i) => [d.id, i]))

  const renameDeck = async (d: DeckRow) => {
    const name = await askText('Rename deck', { initial: d.name, confirmText: 'Rename' })
    if (name) await api.decks.update({ id: d.id, patch: { name } }).then(load)
  }
  const moveDeck = async (d: DeckRow) => {
    const v = await chooseDialog('Move to folder', [{ value: '', label: 'No folder' }, ...folders.map((f) => ({ value: f.id, label: f.name }))], { initial: d.folder_id ?? '', confirmText: 'Move' })
    if (v !== null) await api.decks.update({ id: d.id, patch: { folder_id: v || null } }).then(load)
  }
  // Drag a deck onto a folder (a chip, or its heading in the list) to move it there,
  // onto "No folder" to take it out, or onto New folder to make one and put it in.
  const dropDeck = async (d: DeckRow, target: string) => {
    let folderId: string | null = target || null
    let folderName = folders.find((f) => f.id === folderId)?.name
    if (target === 'new') {
      const name = await askText('New folder', { label: 'Folder name', confirmText: 'Create' })
      if (!name) return
      const f = await api.folders.create({ name, kind: 'deck' })
      folderId = f.id
      folderName = f.name
    }
    if (folderId === d.folder_id) return
    try {
      await api.decks.update({ id: d.id, patch: { folder_id: folderId } })
      toast(folderId ? `Moved “${d.name}” to ${folderName ?? 'the folder'}` : `Took “${d.name}” out of its folder`, 'good')
      useStore.getState().bump()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  const { drag, start: startDrag, justDragged } = useRowDrag<DeckRow>((d, target) => void dropDeck(d, target))
  const dropProps = (target: string) => ({ 'data-drop': target, 'data-over': drag?.over === target ? '' : undefined })

  const deleteDeck = async (d: DeckRow) => {
    if (await confirmDialog(`Delete “${d.name}”?`, `${d.card_count} cards will be deleted. This can’t be undone.`, { confirmText: 'Delete', danger: true })) {
      await api.decks.delete({ id: d.id })
      toast('Deck deleted', 'good')
      load()
    }
  }

  const deckRow = (d: DeckRow, i: number, nested: boolean, label?: string) => (
    <div
      key={d.id}
      onPointerDown={(e) => startDrag(e, d)}
      onClick={() => !justDragged.current && go({ name: 'deck', id: d.id })}
      style={{ WebkitTouchCallout: 'none' }}
      className={cx(
        '-mx-3 grid cursor-pointer grid-cols-[1fr_90px_70px_120px_36px] items-center gap-4 rounded-md border-t border-line px-3 py-2.5 transition-[background-color,opacity] select-none hover:bg-surface-2/70 max-sm:grid-cols-[1fr_70px_36px]',
        i === sel && 'bg-accent-soft/60',
        drag?.item.id === d.id && 'opacity-40'
      )}
    >
      <span className={cx('min-w-0 truncate font-medium', nested && 'pl-12')} title={d.name}>
        {label ?? d.name}
      </span>
      <span className="tabular text-right text-muted max-sm:hidden">{d.card_count}</span>
      <span className={cx('tabular text-right', d.due_count ? 'text-accent' : 'text-muted/60')}>{d.due_count || '—'}</span>
      <ProgressBar value={d.card_count ? Math.max(0, d.reviewed_count - d.due_count) / d.card_count : 0} className="h-1 max-sm:hidden" />
      <div onClick={(e) => e.stopPropagation()} className="flex justify-end">
        <Menu
          trigger={(toggle) => (
            <Button variant="ghost" size="icon" onClick={toggle} aria-label="Deck menu">
              <MoreHorizontal className="size-4" />
            </Button>
          )}
        >
          {(close) => (
            <>
              {d.card_count > 0 && <MenuItem onClick={() => (close(), void chooseReviewAll(d.id))}>Review all cards…</MenuItem>}
              {d.card_count > 0 && <MenuItem onClick={() => (close(), go({ name: 'flashcards', deckId: d.id, mode: 'wrong' }))}>Review cards you got wrong</MenuItem>}
              <MenuItem onClick={() => (close(), setRefactoring(d))}>Refactor with AI…</MenuItem>
              <MenuItem onClick={() => (close(), renameDeck(d))}>Rename</MenuItem>
              <MenuItem onClick={() => (close(), moveDeck(d))}>Move to folder</MenuItem>
              <MenuItem danger onClick={() => (close(), deleteDeck(d))}>
                Delete
              </MenuItem>
            </>
          )}
        </Menu>
      </div>
    </div>
  )

  useCommands(
    {
      'list.down': () => setSel((s) => Math.min(visible.length - 1, s + 1)),
      'list.up': () => setSel((s) => Math.max(0, s - 1)),
      'list.open': () => visible[sel] && go({ name: 'deck', id: visible[sel].id }),
      'item.rename': () => visible[sel] && renameDeck(visible[sel]),
      'list.delete': () => visible[sel] && deleteDeck(visible[sel]),
      'go.nextDeck': () => setSel((s) => Math.min(visible.length - 1, s + 1)),
      'go.prevDeck': () => setSel((s) => Math.max(0, s - 1))
    },
    [visible, sel]
  )

  if (courseId) {
    const summary = courses.find((c) => c.id === courseId)
    const mine = moduleDecks.get(courseId) ?? []
    const due = mine.reduce((n, d) => n + d.due_count, 0)
    return (
      <>
        <Shell>
          <PageTitle
            eyebrow={
              <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => go({ name: 'decks' })}>
                <ArrowLeft className="size-3.5" /> Decks
              </button>
            }
            title={course?.name ?? summary?.name ?? 'Course'}
            actions={
              <>
                <Button onClick={() => go({ name: 'course', id: courseId })}>
                  <GraduationCap className="size-4" /> Open the course
                </Button>
                {due > 0 && mine[0] && (
                  <Button variant="primary" onClick={() => go({ name: 'flashcards', deckId: mine[0].id, mode: 'due', courseId })}>
                    <Play className="size-4" /> Review {due} due
                  </Button>
                )}
              </>
            }
          >
            Its flashcards, a deck for each week.
          </PageTitle>
          {!course ? (
            <div className="skeleton h-64 w-full rounded-xl" />
          ) : !weekDecks.length ? (
            <Empty title="No decks yet">Each week gets a deck of recall cards once its topics are written.</Empty>
          ) : (
            <div className="border-t border-line">
              <div className="-mx-3 grid grid-cols-[1fr_90px_70px_120px_36px] items-center gap-4 px-3 py-2 text-[0.8rem] text-muted max-sm:grid-cols-[1fr_70px_36px]">
                <span>Week</span>
                <span className="text-right max-sm:hidden">Cards</span>
                <span className="text-right">Due</span>
                <span className="max-sm:hidden">Progress</span>
                <span />
              </div>
              {weekDecks.map((r) =>
                r.deck ? (
                  deckRow(r.deck, visibleIndex.get(r.deck.id) ?? -1, false, r.week?.label)
                ) : (
                  <div key={r.week!.id} className="-mx-3 grid grid-cols-[1fr_auto] items-center gap-4 border-t border-line px-3 py-2.5 text-muted">
                    <span className="min-w-0 truncate">{r.week!.label}</span>
                    <span className="text-[0.82rem]">No cards yet</span>
                  </div>
                )
              )}
            </div>
          )}
        </Shell>
        {refactoring && <RefactorDeckModal deckId={refactoring.id} name={refactoring.name} cards={refactoring.card_count} onClose={() => setRefactoring(null)} />}
      </>
    )
  }

  const modules = filtering ? [] : courses.filter((c) => (moduleDecks.get(c.id) ?? []).length > 0)

  return (
    <>
      <Shell>
        <PageTitle
          eyebrow="Library"
          title={folder?.name ?? 'Decks'}
          actions={
            <>
              {!IS_SITE && (
                <Button onClick={() => runCommand('io.importDeck')} kbd="io.importDeck">
                  Import
                </Button>
              )}
              <Button variant="primary" onClick={() => runCommand('deck.new')}>
                New deck
              </Button>
            </>
          }
        />
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter decks…" className="pl-9" />
          </div>
        </div>
        <div className="mb-6 flex flex-wrap items-center gap-1.5">
          <FolderChip active={!folderId} onClick={() => go({ name: 'decks' })} label="All" count={decks.length} />
          {folders.map((f) => (
            <FolderChip
              key={f.id}
              drop={dropProps(f.id)}
              active={folderId === f.id}
              onClick={() => go({ name: 'decks', folderId: f.id })}
              label={f.name}
              count={decks.filter((d) => d.folder_id === f.id).length}
              onRename={async () => {
                const name = await askText('Rename folder', { initial: f.name })
                if (name) await api.folders.rename({ id: f.id, name }).then(load)
              }}
              onDelete={async () => {
                if (await confirmDialog(`Delete folder “${f.name}”?`, 'Decks inside are kept.', { danger: true, confirmText: 'Delete' })) {
                  await api.folders.delete({ id: f.id })
                  go({ name: 'decks' })
                  load()
                }
              }}
            />
          ))}
          <button {...dropProps('new')} onClick={() => runCommand('folder.new')} className={cx('inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[0.85rem] text-muted transition-colors hover:bg-surface-2 hover:text-ink', DROP_RING, drag && 'outline-1 outline-dashed outline-line')} title={keyLabel("New folder (⇧⌥⌘N)")}>
            <FolderPlus className="size-4" /> New folder
          </button>
        </div>
        {modules.length > 0 && (
          <section className="mb-8">
            <h2 className="mb-3 text-[0.95rem] font-semibold">Courses</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {modules.map((c) => {
                const mine = moduleDecks.get(c.id) ?? []
                const cards = mine.reduce((n, d) => n + d.card_count, 0)
                const due = mine.reduce((n, d) => n + d.due_count, 0)
                const known = mine.reduce((n, d) => n + Math.max(0, d.reviewed_count - d.due_count), 0)
                return (
                  <Card key={c.id} onClick={() => go({ name: 'decks', courseId: c.id })} className="flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-[1.05rem] leading-snug font-semibold">{c.name}</h3>
                      <ChevronRight className="mt-1 size-4 shrink-0 text-muted" />
                    </div>
                    <div className="text-[0.88rem] text-muted">
                      {mine.length} deck{mine.length === 1 ? '' : 's'} · {cards} card{cards === 1 ? '' : 's'}
                    </div>
                    <ProgressBar value={cards ? known / cards : 0} />
                    <div className={cx('text-[0.85rem] font-semibold', due ? 'text-accent' : 'font-normal text-muted')}>{due ? `${due} card${due === 1 ? '' : 's'} due` : 'Nothing due'}</div>
                  </Card>
                )
              })}
            </div>
          </section>
        )}
        {modules.length > 0 && shown.length > 0 && <h2 className="mb-3 text-[0.95rem] font-semibold">Other decks</h2>}
        {modules.length > 0 && shown.length === 0 ? null : shown.length === 0 ? (
          <Empty title={decks.length ? 'No decks match' : 'No decks yet'}>
            {decks.length ? 'Try another filter.' : IS_SITE ? 'Decks you make in the app show up here once you’ve signed in. You can also make one here.' : 'Create a deck, import a StudySmarter export, or drop a PDF to generate flashcards with AI.'}
            {!decks.length && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {!IS_SITE && (
                  <Button variant="primary" onClick={() => runCommand('gen.cards')}>
                    Generate with AI
                  </Button>
                )}
                <Button onClick={() => runCommand('deck.new')}>New deck</Button>
              </div>
            )}
          </Empty>
        ) : (
          <div className="border-t border-line">
            {drag?.item.folder_id && (
              <div {...dropProps('')} className={cx('pop-in -mx-3 my-2 flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line px-3 py-3 text-[0.9rem] text-muted', DROP_RING)}>
                <FolderOutput className="size-4" /> Drop here to take it out of its folder
              </div>
            )}
            <div className="-mx-3 grid grid-cols-[1fr_90px_70px_120px_36px] items-center gap-4 px-3 py-2 text-[0.8rem] text-muted max-sm:grid-cols-[1fr_70px_36px]">
              <span>Name</span>
              <span className="text-right max-sm:hidden">Cards</span>
              <span className="text-right">Due</span>
              <span className="max-sm:hidden">Progress</span>
              <span />
            </div>
            {groups.map((g) => {
              const open = isOpen(g)
              const due = g.items.reduce((n, d) => n + d.due_count, 0)
              return (
                <div key={g.folder?.id ?? 'loose'}>
                  {g.folder && (
                    <button
                      {...dropProps(g.folder.id)}
                      onClick={() => toggle(g.folder!.id)}
                      aria-expanded={open}
                      className={cx('-mx-3 grid w-[calc(100%+1.5rem)] grid-cols-[1fr_90px_70px_120px_36px] items-center gap-4 rounded-md border-t border-line px-3 py-2.5 text-left transition-colors hover:bg-surface-2/70 max-sm:grid-cols-[1fr_70px_36px]', DROP_RING)}
                    >
                      <span className="flex min-w-0 items-center gap-2 font-semibold">
                        <ChevronRight className={cx('size-4 shrink-0 text-muted transition-transform duration-200', open && 'rotate-90')} />
                        <FolderIcon className="size-4 shrink-0 text-muted" />
                        <span className="truncate">{g.folder.name}</span>
                        <span className="tabular text-[0.82rem] font-normal text-muted">{g.items.length}</span>
                      </span>
                      <span className="max-sm:hidden" />
                      <span className={cx('tabular text-right', due ? 'text-accent' : 'text-muted/60')}>{due || '—'}</span>
                      <span className="max-sm:hidden" />
                      <span />
                    </button>
                  )}
                  {open && g.items.map((d) => deckRow(d, visibleIndex.get(d.id) ?? -1, !!g.folder))}
                </div>
              )
            })}
          </div>
        )}
      </Shell>
      {drag && <DragGhost name={drag.item.name} x={drag.x} y={drag.y} to={drag.over === undefined ? null : drag.over === 'new' ? 'a new folder' : drag.over ? (folders.find((f) => f.id === drag.over)?.name ?? null) : 'No folder'} />}
      {refactoring && <RefactorDeckModal deckId={refactoring.id} name={refactoring.name} cards={refactoring.card_count} onClose={() => setRefactoring(null)} />}
    </>
  )
}

/** A drop target under the dragged deck (data-over) gets an accent ring. */
const DROP_RING = 'data-[over]:bg-accent-soft data-[over]:text-accent data-[over]:ring-2 data-[over]:ring-accent'

/** What follows the pointer while a deck is dragged, saying where it would go. */
function DragGhost({ name, x, y, to }: { name: string; x: number; y: number; to: string | null }) {
  return (
    <div className="pointer-events-none fixed top-0 left-0 z-[80] flex max-w-[16rem] items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[0.88rem] font-medium shadow-lg" style={{ transform: `translate(${x + 14}px, ${y + 14}px)` }}>
      <Layers className="size-4 shrink-0 text-accent" />
      <span className="min-w-0">
        <span className="block truncate">{name}</span>
        {to && <span className="block truncate text-[0.78rem] font-normal text-accent">Move to {to}</span>}
      </span>
    </div>
  )
}

function FolderChip({ active, onClick, label, count, onRename, onDelete, drop }: { active: boolean; onClick: () => void; label: string; count: number; onRename?: () => void; onDelete?: () => void; drop?: Record<string, string | undefined> }) {
  return (
    <span {...drop} className={cx('group inline-flex h-8 max-w-full min-w-0 items-center rounded-lg border text-[0.86rem] transition-colors', DROP_RING, active ? 'border-accent/40 bg-accent-soft text-accent' : 'border-line bg-surface text-ink hover:border-[color-mix(in_oklab,var(--ink)_22%,transparent)]')}>
      <button onClick={onClick} className="inline-flex h-full min-w-0 items-center gap-1.5 pr-2 pl-2.5 font-medium" title={label}>
        {onRename ? <FolderIcon className="size-3.5 shrink-0" /> : <Layers className="size-3.5 shrink-0" />}
        <span className="max-w-[16rem] truncate">{label}</span>
        <span className="tabular text-muted">{count}</span>
      </button>
      {onRename && (
        <span className="hidden items-center pr-1 group-focus-within:inline-flex group-hover:inline-flex">
          <button onClick={onRename} className="rounded p-1 text-muted hover:text-ink" aria-label="Rename folder">
            <Pencil className="size-3" />
          </button>
          <button onClick={onDelete} className="rounded p-1 text-muted hover:text-bad" aria-label="Delete folder">
            <Trash2 className="size-3" />
          </button>
        </span>
      )}
    </span>
  )
}

export function RailItem({
  active,
  onClick,
  icon,
  label,
  count,
  depth = 0,
  onAddChild,
  onRename,
  onDelete
}: {
  active: boolean
  onClick: () => void
  icon?: React.ReactNode
  label: string
  count?: number
  /** Nesting level, for folders inside folders. */
  depth?: number
  onAddChild?: () => void
  onRename?: () => void
  onDelete?: () => void
}) {
  return (
    <div className={cx('group flex items-center rounded-full transition-colors duration-300', active ? 'bg-accent-soft' : 'hover:bg-surface-2')}>
      <button onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pr-3 text-left text-[0.92rem] font-medium" style={{ paddingLeft: 12 + depth * 16 }}>
        {icon && <span className={active ? 'text-accent' : 'text-muted'}>{icon}</span>}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== undefined && <span className="text-[0.8rem] text-muted">{count}</span>}
      </button>
      {(onAddChild || onRename || onDelete) && (
        <span className="hidden pr-1 group-hover:flex">
          {onAddChild && (
            <button onClick={onAddChild} className="rounded-full p-1.5 text-muted hover:text-ink" aria-label="New folder inside" title="New folder inside">
              <FolderPlus className="size-3.5" />
            </button>
          )}
          {onRename && (
            <button onClick={onRename} className="rounded-full p-1.5 text-muted hover:text-ink" aria-label="Rename">
              <Pencil className="size-3.5" />
            </button>
          )}
          {onDelete && (
            <button onClick={onDelete} className="rounded-full p-1.5 text-muted hover:text-bad" aria-label="Delete">
              <Trash2 className="size-3.5" />
            </button>
          )}
        </span>
      )}
    </div>
  )
}

export function errorToast(e: unknown) {
  toast(errorText(e), 'bad')
}
