import { useState } from 'react'
import { ChevronLeft, ChevronRight, Pencil, Plus, RotateCcw, X } from 'lucide-react'
import { COMMANDS } from '@shared/keymap'
import {
  BUILT_IN_BUTTONS,
  MAX_BUTTON_LABEL,
  MAX_CUSTOM_BUTTONS,
  TOP_BAR_ICONS,
  TOP_BAR_SETTING,
  cleanTopBar,
  cleanUrl,
  defaultTopBar,
  hiddenBuiltIns,
  moveItem,
  type CustomButton,
  type TopBar,
  type TopBarItem
} from '@shared/topBar'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { CustomTopBarButton, TOP_BAR_ICON, actionText } from './TopBarButtons'
import { Button, Card, Field, InfoTip, Input, Segmented, Select, cx } from './ui'

const save = (bar: TopBar) => {
  const clean = cleanTopBar(bar)
  useStore.setState({ topBar: clean })
  void api.settings.set({ key: TOP_BAR_SETTING, value: clean })
}

// Commands a button can run, by menu group (the palette itself is the Search button).
const GROUPS = (() => {
  const m = new Map<string, typeof COMMANDS>()
  for (const c of COMMANDS) if (c.id !== 'palette') m.set(c.group, [...(m.get(c.group) ?? []), c])
  return [...m.entries()]
})()

const blank = (): CustomButton => ({ id: '', label: '', icon: 'star', style: 'plain', action: { kind: 'command', command: 'go.decks' } })

/** Settings → General: which buttons are on the right of the top bar, in what order, and buttons of your own. */
export function TopBarCard() {
  const bar = useStore((s) => s.topBar)
  const [draft, setDraft] = useState<CustomButton | null>(null)
  const [url, setUrl] = useState('')
  const hidden = hiddenBuiltIns(bar)
  const customs = bar.items.filter((i) => i.kind === 'custom').length

  const nameOf = (it: TopBarItem) => (it.kind === 'builtin' ? BUILT_IN_BUTTONS.find((b) => b.id === it.id)!.label : it.label || 'Icon button')
  const hintOf = (it: TopBarItem) => (it.kind === 'builtin' ? BUILT_IN_BUTTONS.find((b) => b.id === it.id)!.hint : actionText(it))
  const remove = (i: number) => save({ items: bar.items.filter((_, n) => n !== i) })

  const startNew = () => {
    setDraft(blank())
    setUrl('')
  }
  const startEdit = (b: CustomButton) => {
    setDraft(b)
    setUrl(b.action.kind === 'link' ? b.action.url : '')
  }
  const linkOk = !!cleanUrl(url)
  const ready = draft && (draft.action.kind === 'command' || linkOk)
  const commit = () => {
    if (!draft || !ready) return
    const b: CustomButton = { ...draft, label: draft.label.trim(), action: draft.action.kind === 'link' ? { kind: 'link', url: cleanUrl(url)! } : draft.action }
    if (b.id && bar.items.some((i) => i.kind === 'custom' && i.id === b.id)) {
      save({ items: bar.items.map((i) => (i.kind === 'custom' && i.id === b.id ? { kind: 'custom', ...b } : i)) })
    } else {
      // New buttons go just before Generate (or at the end).
      const at = bar.items.findIndex((i) => i.kind === 'builtin' && i.id === 'generate')
      const items = [...bar.items]
      items.splice(at < 0 ? items.length : at, 0, { kind: 'custom', ...b, id: `b-${Date.now().toString(36)}` })
      save({ items })
    }
    setDraft(null)
  }

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          Top bar
          <InfoTip>The buttons on the right of the top bar, left to right. Take any away, move them about, or make your own that runs a command or opens a link. Press one of your own here to change it.</InfoTip>
        </h3>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => (save(defaultTopBar()), setDraft(null))}>
          <RotateCcw className="size-4" /> Usual buttons
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border border-line">
        {bar.items.length === 0 && <div className="px-4 py-3 text-[0.9rem] text-muted">No buttons: the top bar just has its links.</div>}
        {bar.items.map((it, i) => (
          <div key={it.id} className={cx('flex items-center gap-3 px-3 py-2', i > 0 && 'border-t border-line')}>
            <div className="w-24 shrink-0">{it.kind === 'custom' ? <CustomTopBarButton b={it} onClick={() => startEdit(it)} /> : <span className="rounded-md bg-surface-2 px-2 py-1 text-[0.78rem] font-medium text-muted">Built in</span>}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{nameOf(it)}</div>
              <div className="truncate text-[0.84rem] text-muted">{hintOf(it)}</div>
            </div>
            <button className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => save(moveItem(bar, i, -1))} aria-label="Move left" title="Move left">
              <ChevronLeft className="size-4" />
            </button>
            <button className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30" disabled={i === bar.items.length - 1} onClick={() => save(moveItem(bar, i, 1))} aria-label="Move right" title="Move right">
              <ChevronRight className="size-4" />
            </button>
            {it.kind === 'custom' && (
              <button className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink" onClick={() => startEdit(it)} aria-label="Change" title="Change">
                <Pencil className="size-4" />
              </button>
            )}
            <button className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-bad" onClick={() => remove(i)} aria-label="Take away" title="Take away">
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {hidden.map((id) => (
          <Button key={id} size="sm" variant="outline" onClick={() => save({ items: [...bar.items, { kind: 'builtin', id }] })}>
            <Plus className="size-4" /> {BUILT_IN_BUTTONS.find((b) => b.id === id)!.label}
          </Button>
        ))}
        {!draft && (
          <Button size="sm" variant="primary" disabled={customs >= MAX_CUSTOM_BUTTONS} onClick={startNew} title={customs >= MAX_CUSTOM_BUTTONS ? `Up to ${MAX_CUSTOM_BUTTONS} of your own` : undefined}>
            <Plus className="size-4" /> Make a button
          </Button>
        )}
      </div>

      {draft && (
        <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface-2/40 p-4">
          <div className="flex flex-wrap items-start gap-4">
            <Field label="Name" hint="Leave it empty for just the icon." className="min-w-[12rem] flex-1">
              <Input value={draft.label} maxLength={MAX_BUTTON_LABEL} placeholder="e.g. My decks" onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            </Field>
            <Field label="Look">
              <Segmented
                value={draft.style}
                onChange={(style) => setDraft({ ...draft, style })}
                options={[
                  { value: 'plain', label: 'Plain' },
                  { value: 'accent', label: 'Filled' }
                ]}
              />
            </Field>
          </div>
          <Field label="Icon">
            <div className="flex flex-wrap gap-1.5">
              {TOP_BAR_ICONS.map((ic) => {
                const Icon = TOP_BAR_ICON[ic]
                return (
                  <button
                    key={ic}
                    onClick={() => setDraft({ ...draft, icon: ic })}
                    aria-pressed={draft.icon === ic}
                    aria-label={ic}
                    className={cx('grid size-9 place-items-center rounded-lg border transition-colors', draft.icon === ic ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink')}
                  >
                    <Icon className="size-4" />
                  </button>
                )
              })}
            </div>
          </Field>
          <Field label="What it does">
            <div className="flex flex-col gap-2">
              <Segmented
                value={draft.action.kind}
                onChange={(kind) => setDraft({ ...draft, action: kind === 'link' ? { kind: 'link', url: '' } : { kind: 'command', command: 'go.decks' } })}
                options={[
                  { value: 'command', label: 'Run a command' },
                  { value: 'link', label: 'Open a link' }
                ]}
              />
              {draft.action.kind === 'command' ? (
                <Select value={draft.action.command} onChange={(e) => setDraft({ ...draft, action: { kind: 'command', command: e.target.value } })} className="max-w-sm">
                  {GROUPS.map(([g, cs]) => (
                    <optgroup key={g} label={g}>
                      {cs.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              ) : (
                <Input value={url} placeholder="https://…" onChange={(e) => setUrl(e.target.value)} className="max-w-sm" />
              )}
              {draft.action.kind === 'link' && url.trim() && !linkOk && <span className="text-[0.84rem] text-bad">That isn’t a web link.</span>}
            </div>
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[0.88rem] text-muted">Looks like</span>
            <CustomTopBarButton b={draft} onClick={() => {}} />
            <span className="flex-1" />
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!ready} onClick={commit}>
              {draft.id ? 'Save' : 'Add it'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  )
}
