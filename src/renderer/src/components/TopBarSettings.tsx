import { useRef, useState, type ReactNode } from 'react'
import { ArrowLeftRight, ChevronLeft, ChevronRight, Copy, GripVertical, Lock, Palette, Pencil, Plus, RotateCcw, Shuffle, X } from 'lucide-react'
import { COMMANDS } from '@shared/keymap'
import {
  BUILT_IN_BUTTONS,
  DESIGN_PRESETS,
  FILLS,
  FONTS,
  HOVERS,
  LINK_STYLES,
  MAX_BUTTON_LABEL,
  MAX_CUSTOM_BUTTONS,
  MAX_EMOJI,
  PAGES,
  PAGE_BY_ID,
  RADIUS_PILL,
  SHADOWS,
  SIZES,
  TOP_BAR_ICONS,
  TOP_BAR_SETTING,
  cleanDesign,
  cleanTopBar,
  cleanUrl,
  customCount,
  defaultTopBar,
  designFor,
  hiddenBuiltIns,
  hiddenPages,
  keepsLink,
  moveItem,
  moveTo,
  pageLabel,
  type ButtonDesign,
  type CustomButton,
  type Fill,
  type LinkStyle,
  type NavItem,
  type PageId,
  type TopBar,
  type TopBarItem
} from '@shared/topBar'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { CustomTopBarButton, TOP_BAR_ICON, actionText } from './TopBarButtons'
import { Button, Card, Field, InfoTip, Input, Modal, Segmented, Select, Toggle, cx } from './ui'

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

type Zone = 'links' | 'items'
const ZONE_NAME: Record<Zone, string> = { links: 'the middle', items: 'the right' }

const blank = (): CustomButton => ({ id: '', label: '', icon: 'star', style: 'plain', design: designFor('accent'), action: { kind: 'page', page: 'tests' } })

const LINK_STYLE_LABEL: Record<LinkStyle, string> = { goo: 'Gooey', pill: 'Pill', underline: 'Underline', plain: 'Plain' }
const FILL_LABEL: Record<Fill, string> = { solid: 'Solid', soft: 'Soft', outline: 'Outline', ghost: 'Ghost', gradient: 'Gradient', glass: 'Glass' }
const SWATCHES = ['accent', '#2f5bea', '#3b82f6', '#06b6d4', '#14b8a6', '#22c55e', '#84cc16', '#eab308', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#6366f1', '#111827', '#64748b', '#ffffff']

/** Settings → General: the whole top bar: its links, its buttons, how it looks, and buttons you design. */
export function TopBarCard() {
  const bar = useStore((s) => s.topBar)
  const [draft, setDraft] = useState<{ b: CustomButton; zone: Zone } | null>(null)
  const [renaming, setRenaming] = useState<PageId | null>(null)
  const full = customCount(bar) >= MAX_CUSTOM_BUTTONS

  const setLinks = (links: NavItem[]) => save({ ...bar, links })
  const setItems = (items: TopBarItem[]) => save({ ...bar, items })
  const commit = (b: CustomButton, zone: Zone) => {
    const item = { kind: 'custom' as const, ...b }
    const inLinks = bar.links.some((i) => i.kind === 'custom' && i.id === b.id)
    const inItems = bar.items.some((i) => i.kind === 'custom' && i.id === b.id)
    if (b.id && (inLinks || inItems)) {
      save({ ...bar, links: bar.links.map((i) => (i.kind === 'custom' && i.id === b.id ? item : i)), items: bar.items.map((i) => (i.kind === 'custom' && i.id === b.id ? item : i)) })
    } else {
      const made = { ...item, id: `b-${Date.now().toString(36)}` }
      if (zone === 'links') setLinks([...bar.links, made])
      else {
        // New buttons on the right go just before Generate (or at the end).
        const at = bar.items.findIndex((i) => i.kind === 'builtin' && i.id === 'generate')
        const items = [...bar.items]
        items.splice(at < 0 ? items.length : at, 0, made)
        setItems(items)
      }
    }
    setDraft(null)
  }
  /** A button of yours over to the other side of the bar. */
  const swapSide = (id: string) => {
    const fromLinks = bar.links.find((i) => i.kind === 'custom' && i.id === id)
    const fromItems = bar.items.find((i) => i.kind === 'custom' && i.id === id)
    if (fromLinks?.kind === 'custom') save({ ...bar, links: bar.links.filter((i) => i !== fromLinks), items: [...bar.items, fromLinks] })
    else if (fromItems?.kind === 'custom') save({ ...bar, items: bar.items.filter((i) => i !== fromItems), links: [...bar.links, fromItems] })
  }
  const copy = (b: CustomButton, zone: Zone) => !full && setDraft({ b: { ...b, id: '', label: b.label ? `${b.label} 2`.slice(0, MAX_BUTTON_LABEL) : '' }, zone })

  return (
    <Card className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          Top bar
          <InfoTip>All of the top bar is yours: which pages have links, their order and names, the buttons on the right, and buttons you design yourself for either side. Drag to reorder. Changes show in the bar straight away.</InfoTip>
        </h3>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => (save(defaultTopBar()), setDraft(null))}>
          <RotateCcw className="size-4" /> Usual bar
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
        <Field label="Page links">
          <Segmented value={bar.look.linkStyle} onChange={(linkStyle) => save({ ...bar, look: { ...bar.look, linkStyle } })} options={LINK_STYLES.map((v) => ({ value: v, label: LINK_STYLE_LABEL[v] }))} />
        </Field>
        <Field label="Where the links go">
          <Segmented
            value={bar.look.align}
            onChange={(align) => save({ ...bar, look: { ...bar.look, align } })}
            options={[
              { value: 'center', label: 'Middle' },
              { value: 'left', label: 'By the logo' }
            ]}
          />
        </Field>
        <div className="pb-1">
          <Toggle checked={bar.look.showName} onChange={(showName) => save({ ...bar, look: { ...bar.look, showName } })} label="App name by the logo" />
        </div>
      </div>

      <ZoneList
        title="Links in the middle"
        empty=""
        items={bar.links}
        onChange={setLinks}
        locked={keepsLink}
        render={(it) =>
          it.kind === 'page' ? (
            renaming === it.id ? (
              <Input
                autoFocus
                defaultValue={pageLabel(it)}
                maxLength={MAX_BUTTON_LABEL}
                className="h-8 max-w-[14rem]"
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  setLinks(bar.links.map((l) => (l.kind === 'page' && l.id === it.id ? { ...l, label: v === PAGE_BY_ID.get(it.id)!.label ? '' : v } : l)))
                  setRenaming(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') setRenaming(null)
                }}
              />
            ) : (
              <Info name={pageLabel(it)} hint={it.label ? `Page: ${PAGE_BY_ID.get(it.id)!.label}` : 'Page link'} />
            )
          ) : (
            <Info name={it.label || 'Icon button'} hint={actionText(it)} preview={<CustomTopBarButton b={it} onClick={() => setDraft({ b: it, zone: 'links' })} />} />
          )
        }
        actions={(it) =>
          it.kind === 'page' ? (
            <IconBtn label="Rename" onClick={() => setRenaming(it.id)}>
              <Pencil className="size-4" />
            </IconBtn>
          ) : (
            <OwnActions b={it} onEdit={() => setDraft({ b: it, zone: 'links' })} onCopy={() => copy(it, 'links')} onSwap={() => swapSide(it.id)} to="items" copyOff={full} />
          )
        }
        footer={
          <>
            {hiddenPages(bar).map((id) => (
              <Button key={id} size="sm" variant="outline" onClick={() => setLinks([...bar.links, { kind: 'page', id, label: '' }])}>
                <Plus className="size-4" /> {PAGE_BY_ID.get(id)!.label}
              </Button>
            ))}
            <Button size="sm" variant="primary" disabled={full} onClick={() => setDraft({ b: blank(), zone: 'links' })} title={full ? `Up to ${MAX_CUSTOM_BUTTONS} of your own` : undefined}>
              <Palette className="size-4" /> Design a button
            </Button>
          </>
        }
      />

      <ZoneList
        title="Buttons on the right"
        empty="No buttons on the right."
        items={bar.items}
        onChange={setItems}
        render={(it) =>
          it.kind === 'builtin' ? (
            <Info name={BUILT_IN_BUTTONS.find((b) => b.id === it.id)!.label} hint={BUILT_IN_BUTTONS.find((b) => b.id === it.id)!.hint} />
          ) : (
            <Info name={it.label || 'Icon button'} hint={actionText(it)} preview={<CustomTopBarButton b={it} onClick={() => setDraft({ b: it, zone: 'items' })} />} />
          )
        }
        actions={(it) => (it.kind === 'custom' ? <OwnActions b={it} onEdit={() => setDraft({ b: it, zone: 'items' })} onCopy={() => copy(it, 'items')} onSwap={() => swapSide(it.id)} to="links" copyOff={full} /> : null)}
        footer={
          <>
            {hiddenBuiltIns(bar).map((id) => (
              <Button key={id} size="sm" variant="outline" onClick={() => setItems([...bar.items, { kind: 'builtin', id }])}>
                <Plus className="size-4" /> {BUILT_IN_BUTTONS.find((b) => b.id === id)!.label}
              </Button>
            ))}
            <Button size="sm" variant="primary" disabled={full} onClick={() => setDraft({ b: blank(), zone: 'items' })} title={full ? `Up to ${MAX_CUSTOM_BUTTONS} of your own` : undefined}>
              <Palette className="size-4" /> Design a button
            </Button>
          </>
        }
      />

      <Designer draft={draft} onClose={() => setDraft(null)} onSave={commit} />
    </Card>
  )
}

function Info({ name, hint, preview }: { name: string; hint: string; preview?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      {preview && <div className="shrink-0">{preview}</div>}
      <div className="min-w-0">
        <div className="truncate font-medium">{name}</div>
        <div className="truncate text-[0.84rem] text-muted">{hint}</div>
      </div>
    </div>
  )
}

function IconBtn({ label, onClick, children, danger, disabled }: { label: string; onClick: () => void; children: ReactNode; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      className={cx('grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 disabled:opacity-30', danger ? 'hover:text-bad' : 'hover:text-ink')}
      onClick={onClick}
      aria-label={label}
      title={label}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

function OwnActions({ b, onEdit, onCopy, onSwap, to, copyOff }: { b: CustomButton; onEdit: () => void; onCopy: () => void; onSwap: () => void; to: Zone; copyOff: boolean }) {
  return (
    <>
      <IconBtn label={`Design ${b.label || 'it'}`} onClick={onEdit}>
        <Palette className="size-4" />
      </IconBtn>
      <IconBtn label="Make a copy" onClick={onCopy} disabled={copyOff}>
        <Copy className="size-4" />
      </IconBtn>
      <IconBtn label={`Move to ${ZONE_NAME[to]}`} onClick={onSwap}>
        <ArrowLeftRight className="size-4" />
      </IconBtn>
    </>
  )
}

/** One side of the bar as a list: drag (or the arrows) to reorder, × to take away. */
function ZoneList<T extends NavItem | TopBarItem>({
  title,
  empty,
  items,
  onChange,
  render,
  actions,
  footer,
  locked
}: {
  title: string
  empty: string
  items: T[]
  onChange: (items: T[]) => void
  render: (it: T) => ReactNode
  actions: (it: T) => ReactNode
  footer: ReactNode
  /** Items that can be moved but not taken away. */
  locked?: (it: T) => boolean
}) {
  const dragFrom = useRef<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  return (
    <section className="flex flex-col gap-3">
      <h4 className="text-[0.92rem] font-semibold">{title}</h4>
      <div className="overflow-hidden rounded-xl border border-line">
        {items.length === 0 && <div className="px-4 py-3 text-[0.9rem] text-muted">{empty}</div>}
        {items.map((it, i) => (
          <div
            key={`${it.kind}:${it.id}`}
            draggable
            onDragStart={(e) => {
              dragFrom.current = i
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              if (dragFrom.current === null) return
              e.preventDefault()
              setOver(i)
            }}
            onDragLeave={() => setOver((o) => (o === i ? null : o))}
            onDrop={(e) => {
              e.preventDefault()
              if (dragFrom.current !== null) onChange(moveTo(items, dragFrom.current, i))
              dragFrom.current = null
              setOver(null)
            }}
            onDragEnd={() => {
              dragFrom.current = null
              setOver(null)
            }}
            className={cx('flex items-center gap-2 bg-surface px-2 py-2 transition-colors', i > 0 && 'border-t border-line', over === i && 'bg-accent-soft/60')}
          >
            <span className="cursor-grab text-muted active:cursor-grabbing" aria-hidden="true">
              <GripVertical className="size-4" />
            </span>
            {render(it)}
            {actions(it)}
            <IconBtn label="Move earlier" onClick={() => onChange(moveItem(items, i, -1))} disabled={i === 0}>
              <ChevronLeft className="size-4" />
            </IconBtn>
            <IconBtn label="Move later" onClick={() => onChange(moveItem(items, i, 1))} disabled={i === items.length - 1}>
              <ChevronRight className="size-4" />
            </IconBtn>
            {locked?.(it) ? (
              <span className="grid size-8 shrink-0 place-items-center text-muted/50" title="Settings always keeps its link, so you can always get back here to change the bar.">
                <Lock className="size-3.5" />
              </span>
            ) : (
              <IconBtn label="Take away" danger onClick={() => onChange(items.filter((_, n) => n !== i))}>
                <X className="size-4" />
              </IconBtn>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">{footer}</div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// The designer

type Tab = 'content' | 'colour' | 'shape' | 'text' | 'effects' | 'action'
const TABS: { value: Tab; label: string }[] = [
  { value: 'content', label: 'Content' },
  { value: 'colour', label: 'Colour' },
  { value: 'shape', label: 'Shape' },
  { value: 'text', label: 'Text' },
  { value: 'effects', label: 'Effects' },
  { value: 'action', label: 'Action' }
]

function Designer({ draft, onClose, onSave }: { draft: { b: CustomButton; zone: Zone } | null; onClose: () => void; onSave: (b: CustomButton, zone: Zone) => void }) {
  const [b, setB] = useState<CustomButton | null>(null)
  const [tab, setTab] = useState<Tab>('content')
  const [url, setUrl] = useState('')
  const [stage, setStage] = useState<'bar' | 'light' | 'dark'>('bar')
  const [iconQuery, setIconQuery] = useState('')
  const opened = useRef<CustomButton | null>(null)
  // A new draft opened: start from it.
  if (draft && opened.current !== draft.b) {
    opened.current = draft.b
    setB(draft.b)
    setUrl(draft.b.action.kind === 'link' ? draft.b.action.url : '')
    setTab('content')
    setIconQuery('')
  }
  if (!draft) opened.current = null
  const cur = b ?? blank()
  const d = cur.design
  const setD = (p: Partial<ButtonDesign>) => setB({ ...cur, design: cleanDesign({ ...d, ...p }) })
  const linkOk = !!cleanUrl(url)
  const ready = cur.action.kind !== 'link' || linkOk
  const finish = () => {
    if (!ready || !draft) return
    onSave({ ...cur, label: cur.label.trim(), style: d.fill === 'solid' && d.color === 'accent' ? 'accent' : 'plain', action: cur.action.kind === 'link' ? { kind: 'link', url: cleanUrl(url)! } : cur.action }, draft.zone)
  }
  const surprise = () => {
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]
    const hex = () => SWATCHES.slice(1, -1)[Math.floor(Math.random() * (SWATCHES.length - 2))]
    setD({ fill: pick(FILLS), color: hex(), color2: hex(), angle: pick([45, 90, 120, 135, 180]), radius: pick([0, 4, 8, 12, RADIUS_PILL]), shadow: pick(SHADOWS), hover: pick(HOVERS), weight: pick([500, 600, 700] as const), font: pick(FONTS) })
  }
  const icons = TOP_BAR_ICONS.filter((ic) => ic.includes(iconQuery.trim().toLowerCase()))

  return (
    <Modal
      open={!!draft}
      onClose={onClose}
      wide
      title={draft?.b.id ? `Design ${draft.b.label || 'your button'}` : `Design a button for ${ZONE_NAME[draft?.zone ?? 'items']} of the bar`}
      footer={
        <>
          <Button variant="ghost" onClick={surprise}>
            <Shuffle className="size-4" /> Surprise me
          </Button>
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!ready} onClick={finish}>
            {draft?.b.id ? 'Save' : 'Add it to the bar'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {/* The preview, as it'll be in the bar. */}
        <div className="flex flex-col gap-2">
          <div
            className={cx(
              'flex min-h-[92px] items-center justify-center gap-3 rounded-xl border border-line px-6 py-6',
              stage === 'bar' && 'bg-nav',
              stage === 'light' && 'bg-[#f6f7f9]',
              stage === 'dark' && 'bg-[#0f1115]'
            )}
            style={stage === 'bar' ? undefined : { backgroundImage: 'radial-gradient(rgb(127 127 127 / 0.18) 1px, transparent 1px)', backgroundSize: '14px 14px' }}
          >
            <CustomTopBarButton b={cur} onClick={() => {}} />
          </div>
          <div className="flex items-center gap-2 text-[0.82rem] text-muted">
            <span>Hover over it to try its effect. Background:</span>
            <Segmented
              value={stage}
              onChange={setStage}
              options={[
                { value: 'bar', label: 'The bar' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' }
              ]}
            />
          </div>
        </div>

        <div>
          <div className="mb-2 text-[0.84rem] font-medium text-ink/80">Start from a look</div>
          <div className="flex flex-wrap gap-2">
            {DESIGN_PRESETS.map((p) => (
              <CustomTopBarButton key={p.name} className="ring-1 ring-[color-mix(in_oklab,var(--ink)_18%,transparent)]" b={{ ...cur, label: p.name, icon: 'none', design: cleanDesign({ ...designFor('plain'), size: 'sm', ...p.design, emoji: '' }) }} onClick={() => setD({ ...designFor('plain'), ...p.design, size: d.size, emoji: d.emoji, iconSide: d.iconSide })} />
            ))}
          </div>
        </div>

        <div className="-mx-1 overflow-x-auto px-1">
          <Segmented value={tab} onChange={setTab} options={TABS} className="flex-nowrap whitespace-nowrap" />
        </div>

        {tab === 'content' && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-4">
              <Field label="Words" hint={`Leave it empty for just the icon. Up to ${MAX_BUTTON_LABEL} letters.`} className="min-w-[12rem] flex-1">
                <Input value={cur.label} maxLength={MAX_BUTTON_LABEL} placeholder="e.g. My tests" onChange={(e) => setB({ ...cur, label: e.target.value })} />
              </Field>
              <Field label="Emoji instead of an icon" hint="Optional.">
                <Input value={d.emoji} placeholder="🔥" className="w-28 text-center text-lg" onChange={(e) => setD({ emoji: [...e.target.value].slice(-MAX_EMOJI).join('') })} />
              </Field>
              <Field label="Icon side">
                <Segmented
                  value={d.iconSide}
                  onChange={(iconSide) => setD({ iconSide })}
                  options={[
                    { value: 'left', label: 'Left' },
                    { value: 'right', label: 'Right' }
                  ]}
                />
              </Field>
            </div>
            <Field label="Icon">
              <div className="flex flex-col gap-2">
                <Input value={iconQuery} onChange={(e) => setIconQuery(e.target.value)} placeholder="Find an icon…" className="max-w-xs" />
                <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
                  {icons.map((ic) => {
                    const Icon = ic === 'none' ? null : TOP_BAR_ICON[ic]
                    return (
                      <button
                        key={ic}
                        type="button"
                        onClick={() => setB({ ...cur, icon: ic, design: { ...d, emoji: '' } })}
                        aria-pressed={cur.icon === ic && !d.emoji}
                        aria-label={ic}
                        title={ic}
                        className={cx('grid size-9 place-items-center rounded-lg border transition-colors', cur.icon === ic && !d.emoji ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink')}
                      >
                        {Icon ? <Icon className="size-4" /> : <span className="text-[0.7rem]">None</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            </Field>
          </div>
        )}

        {tab === 'colour' && (
          <div className="flex flex-col gap-4">
            <Field label="Fill">
              <Segmented value={d.fill} onChange={(fill) => setD({ fill })} options={FILLS.map((f) => ({ value: f, label: FILL_LABEL[f] }))} />
            </Field>
            <ColourPick label={d.fill === 'gradient' ? 'From' : 'Colour'} value={d.color} onChange={(color) => setD({ color })} />
            {d.fill === 'gradient' && (
              <>
                <ColourPick label="To" value={d.color2} onChange={(color2) => setD({ color2 })} />
                <Slider label="Direction" value={d.angle} min={0} max={360} step={15} unit="°" onChange={(angle) => setD({ angle })} />
              </>
            )}
            <ColourPick label="Words and icon" value={d.text} onChange={(text) => setD({ text })} auto />
          </div>
        )}

        {tab === 'shape' && (
          <div className="flex flex-col gap-4">
            <Field label="Size">
              <Segmented value={d.size} onChange={(size) => setD({ size })} options={SIZES.map((s) => ({ value: s, label: s === 'sm' ? 'Small' : s === 'md' ? 'Medium' : 'Large' }))} />
            </Field>
            <Slider label="Corners" value={Math.min(d.radius, 24)} min={0} max={24} unit="px" onChange={(radius) => setD({ radius })} extra={<Toggle checked={d.radius >= RADIUS_PILL} onChange={(v) => setD({ radius: v ? RADIUS_PILL : 8 })} label="Fully round" />} />
            <Slider label="Border" value={d.border} min={0} max={4} unit="px" onChange={(border) => setD({ border })} />
          </div>
        )}

        {tab === 'text' && (
          <div className="flex flex-col gap-4">
            <Field label="Font">
              <Segmented value={d.font} onChange={(font) => setD({ font })} options={FONTS.map((f) => ({ value: f, label: f === 'sans' ? 'Usual' : f[0].toUpperCase() + f.slice(1) }))} />
            </Field>
            <Field label="Weight">
              <Segmented value={String(d.weight)} onChange={(w) => setD({ weight: Number(w) as ButtonDesign['weight'] })} options={[400, 500, 600, 700].map((w) => ({ value: String(w), label: w === 400 ? 'Regular' : w === 500 ? 'Medium' : w === 600 ? 'Semibold' : 'Bold' }))} />
            </Field>
            <Slider label="Letter spacing" value={d.tracking} min={0} max={20} onChange={(tracking) => setD({ tracking })} />
            <Toggle checked={d.uppercase} onChange={(uppercase) => setD({ uppercase })} label="CAPITALS" />
          </div>
        )}

        {tab === 'effects' && (
          <div className="flex flex-col gap-4">
            <Field label="Shadow">
              <Segmented value={d.shadow} onChange={(shadow) => setD({ shadow })} options={SHADOWS.map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))} />
            </Field>
            <Field label="When you hover it">
              <Segmented value={d.hover} onChange={(hover) => setD({ hover })} options={HOVERS.map((h) => ({ value: h, label: h === 'none' ? 'Nothing' : h[0].toUpperCase() + h.slice(1) }))} />
            </Field>
          </div>
        )}

        {tab === 'action' && (
          <div className="flex flex-col gap-3">
            <Segmented
              value={cur.action.kind}
              onChange={(kind) => setB({ ...cur, action: kind === 'link' ? { kind: 'link', url: '' } : kind === 'page' ? { kind: 'page', page: 'tests' } : { kind: 'command', command: 'go.decks' } })}
              options={[
                { value: 'page', label: 'Go to a page' },
                { value: 'command', label: 'Run a command' },
                { value: 'link', label: 'Open a link' }
              ]}
              className="self-start"
            />
            {cur.action.kind === 'page' && (
              <Select value={cur.action.page} onChange={(e) => setB({ ...cur, action: { kind: 'page', page: e.target.value as PageId } })} className="max-w-sm">
                {PAGES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            )}
            {cur.action.kind === 'command' && (
              <Select value={cur.action.command} onChange={(e) => setB({ ...cur, action: { kind: 'command', command: e.target.value } })} className="max-w-sm">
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
            )}
            {cur.action.kind === 'link' && (
              <>
                <Input value={url} placeholder="https://…" onChange={(e) => setUrl(e.target.value)} className="max-w-sm" />
                {url.trim() && !linkOk && <span className="text-[0.84rem] text-bad">That isn’t a web link.</span>}
              </>
            )}
            {cur.action.kind === 'page' && <p className="text-[0.84rem] text-muted">In the middle of the bar, it lights up while you’re on that page.</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}

function ColourPick({ label, value, onChange, auto }: { label: string; value: string; onChange: (v: string) => void; auto?: boolean }) {
  const hex = value.startsWith('#') ? value : '#2f5bea'
  return (
    <Field label={label}>
      <div className="flex flex-wrap items-center gap-1.5">
        {auto && (
          <button type="button" onClick={() => onChange('auto')} aria-pressed={value === 'auto'} className={cx('h-7 rounded-full border px-2.5 text-[0.8rem]', value === 'auto' ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-ink')}>
            Automatic
          </button>
        )}
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange(c)}
            aria-label={c === 'accent' ? 'Your accent colour' : c}
            aria-pressed={value === c}
            title={c === 'accent' ? 'Your accent colour' : c}
            className={cx('size-7 rounded-full border border-black/10 transition-transform hover:scale-110', value === c && 'ring-2 ring-accent ring-offset-2 ring-offset-surface')}
            style={{ background: c === 'accent' ? 'var(--accent)' : c }}
          />
        ))}
        <label className={cx('relative grid size-7 cursor-pointer place-items-center overflow-hidden rounded-full border border-line', value.startsWith('#') && !SWATCHES.includes(value) && 'ring-2 ring-accent ring-offset-2 ring-offset-surface')} title="Any colour">
          <span className="absolute inset-0" style={{ background: 'conic-gradient(#ef4444, #eab308, #22c55e, #06b6d4, #6366f1, #ec4899, #ef4444)' }} />
          <input type="color" value={hex} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Any colour" />
        </label>
        <Input key={value} defaultValue={value} aria-label={`${label}: colour code`} onChange={(e) => /^#[0-9a-f]{6}$/i.test(e.target.value.trim()) && onChange(e.target.value.trim().toLowerCase())} className="ml-1 h-7 w-24 font-mono text-[0.8rem]" />
      </div>
    </Field>
  )
}

function Slider({ label, value, min, max, step = 1, unit = '', onChange, extra }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; extra?: ReactNode }) {
  return (
    <Field label={label}>
      <div className="flex flex-wrap items-center gap-3">
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-56 accent-[var(--accent)]" aria-label={label} />
        <span className="w-12 text-[0.85rem] text-muted tabular">
          {value}
          {unit}
        </span>
        {extra}
      </div>
    </Field>
  )
}
