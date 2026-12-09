// Pieces of the profile used around the app: your picture, your name in its
// style, banners, the coin, the button in the top bar, the pet that wanders
// along the top bar, and the celebration when you level up or a pet hatches.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ACHIEVEMENTS, AVATARS, BANNERS, NAME_STYLES, RARITY_INFO, aOrAn, loginCoins, speciesOf, type EggKind, type Pet, type ProfileGain, type Rarity } from '@shared/profile'
import { useStore, toast } from '../lib/store'
import { useProfile, setPetAsleep, refreshProfile, savePrefs, studyingNow } from '../lib/profile'
import { api, errorText } from '../lib/api'
import { IS_MOBILE, PHONE_UI, mobile } from '../lib/platform'
import { Button, Card, Field, Input, Modal, Select, Toggle, cx } from './ui'
import { PetArt, EggArt, hasSprite } from './PetArt'

export const RARITY_TONE: Record<Rarity, string> = {
  common: 'text-muted bg-surface-2',
  rare: 'text-[#2f6fe0] bg-[#e4eeff] dark:text-[#8db4ff] dark:bg-[#17243f]',
  epic: 'text-[#8a3ffc] bg-[#f1e8ff] dark:text-[#c4a1ff] dark:bg-[#271a3f]',
  legendary: 'text-[#b7791f] bg-[#fff4d6] dark:text-[#f5c451] dark:bg-[#33280f]',
  mythical: 'text-white bg-[linear-gradient(90deg,#f7b733,#fc4a7a,#7f5cff)]'
}
const RARITY_BG: Record<Rarity, string> = { common: '#eef0f3', rare: '#dfeaff', epic: '#eee2ff', legendary: '#fff0c2', mythical: '#fff6e0' }

export function RarityPill({ rarity, className }: { rarity: Rarity; className?: string }) {
  return <span className={cx('inline-flex items-center rounded-md px-1.5 py-px text-[0.72rem] font-semibold', RARITY_TONE[rarity], className)}>{RARITY_INFO[rarity].name}</span>
}

/** A gold coin. */
export function Coin({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={cx('inline-block size-4 shrink-0', className)} aria-hidden="true">
      <defs>
        <linearGradient id="coin-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffe17a" />
          <stop offset="1" stopColor="#e9a514" />
        </linearGradient>
      </defs>
      <circle cx="10" cy="10" r="9" fill="url(#coin-g)" stroke="#c2850c" strokeWidth="1" />
      <circle cx="10" cy="10" r="5.6" fill="none" stroke="#c2850c" strokeWidth="1.2" opacity="0.7" />
      <path d="M8.2 6.8h2.4a1.6 1.6 0 0 1 0 3.2H8.2v3.2" fill="none" stroke="#a76e06" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** A studywise-file:// picture: as is on the desktop; fetched (and cached) on the phone. */
function useFileUrl(url: string | null): string | null {
  const [shown, setShown] = useState<string | null>(IS_MOBILE ? null : url)
  useEffect(() => {
    if (!url) return setShown(null)
    if (!IS_MOBILE) return setShown(url)
    let live = true
    void mobile()
      .fileUrl(url)
      .then((u) => live && setShown(u))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [url])
  return shown
}

/**
 * A profile picture: one of the built-in ones, a pet (`pet:<id>` for yours,
 * `pet:<species>` on the leaderboard), or an uploaded picture (yours, or a
 * data URL of someone's from the leaderboard).
 */
export function Avatar({ value, pets, size = 32, className, ring }: { value: string; pets?: Pet[]; size?: number; className?: string; ring?: boolean }) {
  // An uploaded picture: yours (a file on this device), or someone's from the leaderboard (a data URL).
  const data = /^data:image\/(png|jpeg|webp|gif);base64,/.test(value) ? value : null
  const file = value.startsWith('studywise-file://') ? value : null
  const fromFile = useFileUrl(file)
  const src = data ?? fromFile
  let emoji = '🦉'
  let bg = '#e9defc'
  let petSpecies: string | null = null
  let petRarity: Rarity | undefined
  if (value.startsWith('pet:')) {
    const key = value.slice(4)
    const mine = pets?.find((p) => p.id === key)
    petSpecies = mine?.species ?? key
    petRarity = mine?.rarity
    emoji = speciesOf(petSpecies)?.emoji ?? '🐾'
    bg = RARITY_BG[mine?.rarity ?? 'common']
  } else {
    const a = AVATARS.find((x) => x.id === value)
    if (a) ((emoji = a.emoji), (bg = a.bg))
  }
  return (
    <span
      className={cx('relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full select-none', ring && 'ring-2 ring-surface', className)}
      style={{ width: size, height: size, background: file || data ? 'var(--surface-2)' : bg }}
      aria-hidden="true"
    >
      {file || data ? (
        src ? <img src={src} alt="" className="size-full object-cover" draggable={false} /> : null
      ) : petSpecies && hasSprite(petSpecies) ? (
        <PetArt species={petSpecies} size={size * 0.82} rarity={petRarity} />
      ) : (
        <span style={{ fontSize: size * 0.56, lineHeight: 1 }}>{emoji}</span>
      )}
    </span>
  )
}

export function StyledName({ name, style, className }: { name: string; style: string; className?: string }) {
  const known = NAME_STYLES.some((n) => n.id === style) ? style : 'plain'
  return (
    <span className={cx('name-style', `name-${known}`, className)} data-text={name}>
      {name}
    </span>
  )
}

/** A banner: one of the built-in ones, or a picture you uploaded (a studywise-file:// URL). */
export function Banner({ id, className, children }: { id: string; className?: string; children?: ReactNode }) {
  const file = id.startsWith('studywise-file://') ? id : null
  const src = useFileUrl(file)
  if (file) {
    return (
      <div className={cx('banner relative overflow-hidden', className)}>
        {src && <img src={src} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />}
        {children}
      </div>
    )
  }
  const known = BANNERS.some((b) => b.id === id) ? id : 'plain'
  return <div className={cx('banner relative overflow-hidden', `banner-${known}`, className)}>{children}</div>
}

/** Your picture in the top bar, between the usage meter and Search: opens your profile. */
export function ProfileButton({ size = 28 }: { size?: number }) {
  const st = useProfile((s) => s.state)
  const name = useProfile((s) => s.name)
  const go = useStore((s) => s.go)
  const active = useStore((s) => s.route.name === 'profile')
  if (!st) return null
  const on = st.prefs.enabled
  // The ring round the picture fills with your experience towards the next level.
  const stroke = 2.5
  const box = size + 2 * (stroke + 1.5)
  const r = (box - stroke) / 2
  const around = 2 * Math.PI * r
  const filled = Math.max(0, Math.min(1, st.into / st.need))
  return (
    <button
      onClick={() => go({ name: 'profile' })}
      title={`${name ?? 'Your profile'}${on ? ` · Level ${st.level} · ${st.into} / ${st.need} XP to level ${st.level + 1} · ${st.coins} coins` : ''}`}
      aria-label={on ? `Your profile, level ${st.level}, ${Math.round(filled * 100)}% of the way to level ${st.level + 1}` : 'Your profile'}
      className="no-drag relative grid shrink-0 place-items-center rounded-full transition-transform duration-200 ease-out-soft hover:scale-105 active:scale-95"
    >
      {on ? (
        <svg width={box} height={box} viewBox={`0 0 ${box} ${box}`} className="pointer-events-none absolute -rotate-90" aria-hidden="true">
          {/* The track (stronger on your profile page), then the part you've earned. */}
          <circle cx={box / 2} cy={box / 2} r={r} fill="none" strokeWidth={stroke} className={active ? 'stroke-accent/30' : 'stroke-line'} />
          {/* Nothing earned yet draws nothing (a round line end would leave a dot). */}
          {filled > 0 && <circle
            cx={box / 2}
            cy={box / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            className="stroke-accent transition-[stroke-dashoffset] duration-700 ease-out-soft"
            strokeDasharray={around}
            strokeDashoffset={around * (1 - filled)}
          />}
        </svg>
      ) : null}
      {/* With rewards off there's no experience to show: a plain ring marks the profile page instead. */}
      <Avatar value={st.prefs.avatar} pets={st.pets} size={size} className={cx(!on && active && 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--nav)]')} />
      {on && (
        <span className="tabular absolute -right-1.5 -bottom-1 grid h-[15px] min-w-[15px] place-items-center rounded-full bg-accent px-[3px] text-[0.6rem] leading-none font-bold text-accent-ink ring-2 ring-[var(--nav)]">
          {st.level}
        </span>
      )}
    </button>
  )
}

const PET_EMOJI_SIZE = 26

/**
 * Your active pet, pottering about the top bar between the logo and the links
 * (`zone` is that gap, in the bar's coordinates). Click it and it goes to
 * sleep where it is, so it isn't a distraction; click again to wake it.
 */
export function PetBuddy({ zone, className }: { zone: { left: number; width: number } | null; className?: string }) {
  const st = useProfile((s) => s.state)
  const asleep = useProfile((s) => s.asleep)
  const inBar = useStore((s) => s.petInBar)
  const found = inBar && st?.prefs.enabled && st.prefs.activePet ? st.pets.find((p) => p.id === st.prefs.activePet) : undefined
  // A pet that's just hatched stays out of sight until its hatching has been shown.
  const unseen = useProfile((s) => !!found && s.queue.some((g) => g.pet?.id === found.id))
  const pet = unseen ? undefined : found
  // Drawn pets have detail to see, so they're a little bigger than an emoji.
  const sprite = !!pet && hasSprite(pet.species)
  const PET_SIZE = sprite ? 36 : PET_EMOJI_SIZE
  const room = zone ? Math.max(0, zone.width - PET_SIZE) : 0
  const [x, setX] = useState(0)
  const [facing, setFacing] = useState<1 | -1>(1)
  const [move, setMove] = useState<{ ms: number; kind: 'walk' | 'hop' | null }>({ ms: 0, kind: null })
  const xRef = useRef(0)
  xRef.current = x

  // Keep it in the gap when the window narrows.
  useEffect(() => {
    if (x > room) setX(room)
  }, [room, x])

  useEffect(() => {
    if (!pet || asleep || room < 4) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let t: ReturnType<typeof setTimeout>
    const step = () => {
      const from = xRef.current
      // Mostly wander somewhere; now and then plop on the spot.
      if (Math.random() < 0.25) {
        setMove({ ms: 520, kind: 'hop' })
        t = setTimeout(rest, 520)
        return
      }
      const to = Math.round(Math.random() * room)
      const ms = Math.max(500, (Math.abs(to - from) / 34) * 1000)
      // Pets face left (emoji and sprites alike): flip them to face where they're going.
      setFacing(to > from ? -1 : 1)
      setMove({ ms, kind: 'walk' })
      setX(to)
      t = setTimeout(rest, ms)
    }
    const rest = () => {
      setMove({ ms: 0, kind: null })
      t = setTimeout(step, 1800 + Math.random() * 4200)
    }
    t = setTimeout(step, 800 + Math.random() * 1500)
    return () => clearTimeout(t)
  }, [pet?.id, asleep, room])

  if (!pet || !zone || zone.width < PET_SIZE + 8) return null
  const sp = speciesOf(pet.species)
  return (
    <div className={cx('pointer-events-none absolute inset-y-0', className)} style={{ left: zone.left, width: zone.width }} aria-hidden={false}>
      <button
        onClick={() => setPetAsleep(!asleep)}
        title={`${pet.name} the ${RARITY_INFO[pet.rarity].name.toLowerCase()} ${sp?.name.toLowerCase() ?? 'pet'} · ×${RARITY_INFO[pet.rarity].multiplier} coins · ${asleep ? 'click to wake' : 'click to let it sleep'}`}
        aria-label={asleep ? `Wake ${pet.name}` : `Let ${pet.name} sleep`}
        className="no-drag pointer-events-auto absolute top-1/2 left-0 cursor-pointer"
        // Moved with transform, not left: the graphics card slides it along, with no layout or repaint of the bar each frame.
        style={{ transform: `translate3d(${x}px, -50%, 0)`, width: PET_SIZE, height: PET_SIZE, transition: move.kind === 'walk' ? `transform ${move.ms}ms linear` : 'none' }}
      >
        <span className={cx('pet-body block', sprite && 'has-sprite', move.kind === 'walk' && 'is-walking', move.kind === 'hop' && 'is-hopping', asleep && 'is-asleep', `pet-${pet.rarity}`)}>
          <span className="block" style={{ transform: `scaleX(${facing})` }}>
            <PetArt species={pet.species} size={PET_SIZE} mode={asleep ? 'sleep' : (move.kind ?? 'idle')} rarity={pet.rarity} className="block" />
          </span>
        </span>
        {asleep && (
          <span className="pet-zzz pointer-events-none absolute -top-2 -right-2 text-[0.62rem] font-bold text-muted">
            <span>z</span>
            <span>z</span>
            <span>z</span>
          </span>
        )}
      </button>
    </div>
  )
}

/** A stretch of a bar for the pet to wander along (the phone's top bar), measuring itself. */
export function PetLane({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.offsetWidth))
    ro.observe(el)
    setWidth(el.offsetWidth)
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={ref} className={cx('relative self-stretch', className)}>
      <PetBuddy zone={width ? { left: 0, width } : null} />
    </div>
  )
}

/** Today's login, a new level or a pet, shown big, one after another. */
/** `hold`: something else has the screen (onboarding on a first launch); they wait. */
export function Celebrations({ hold = false }: { hold?: boolean }) {
  const queue = useProfile((s) => s.queue)
  const st = useProfile((s) => s.state)
  const pause = useProfile((s) => s.studyPause)
  const route = useStore((s) => s.route)
  const g = queue[0] as ProfileGain | undefined
  const close = () => useProfile.setState((s) => ({ queue: s.queue.slice(1) }))
  // Mid-study it waits for a break: the end of a flashcard set, or leaving the page.
  if (!g || hold || (st && !st.prefs.enabled) || studyingNow(route, pause)) return null
  // Keyed, so two of a kind in a row each start their animation afresh.
  const key = `${queue.length}:${g.kind}:${g.label}`
  if (g.kind === 'login') return <LoginStreak key={key} gain={g} onClose={close} />
  if (g.kind === 'level') return <LevelUp key={key} gain={g} onClose={close} />
  return g.pet ? <Hatched key={key} pet={g.pet} egg={g.egg ?? 'basic'} onClose={close} /> : null
}

/** Confetti flying out from the middle of its parent (which needs `relative`). */
function Confetti({ count, colors = CONFETTI, spread = 70 }: { count: number; colors?: string[]; spread?: number }) {
  return (
    <span className="pointer-events-none absolute inset-0">
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 2) * 0.3
        const d = spread + (i % 3) * 18
        return (
          <span
            key={i}
            className="hatch-confetti absolute top-1/2 left-1/2 block h-2.5 w-1.5 rounded-[2px]"
            style={{ background: colors[i % colors.length], ['--x' as string]: `${Math.cos(a) * d}px`, ['--y' as string]: `${Math.sin(a) * d}px`, ['--r' as string]: `${(i * 67) % 360}deg`, animationDelay: `${(i % 4) * 40}ms` }}
          />
        )
      })}
    </span>
  )
}

const FLAME = ['#ffb347', '#ff7a3d', '#ffd54a', '#ff5f6d']
const dayLetter = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'narrow' })

/** Opening the app today: how many days in a row, the week so far, and what tomorrow pays. */
function LoginStreak({ gain, onClose }: { gain: ProfileGain; onClose: () => void }) {
  const streak = gain.streak ?? 1
  const tomorrow = loginCoins(streak + 1)
  // This run's place in a week: days already done light up, today pulses, the rest are to come.
  const lit = ((streak - 1) % 7) + 1
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.now() + (i - (lit - 1)) * 86_400_000))
  const milestone = streak > 1 && streak % 7 === 0
  return (
    <Modal open onClose={onClose}>
      <div className="flex flex-col items-center gap-3 pt-6 text-center">
        <div className="relative grid size-28 place-items-center">
          <span className="hatch-burst pointer-events-none absolute inset-0 rounded-full" style={{ background: 'radial-gradient(circle, #ffb347 0%, transparent 65%)' }} />
          {(milestone || streak === 1) && <Confetti count={milestone ? 22 : 12} colors={FLAME} />}
          <div className="level-burst relative flex flex-col items-center leading-none">
            <span className="text-[3.4rem]">🔥</span>
            <span className="mt-1.5 text-[1.6rem] font-bold tabular">{streak}</span>
          </div>
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">{streak === 1 ? 'Welcome back!' : milestone ? `${streak / 7} week${streak === 7 ? '' : 's'} in a row!` : `${streak} days in a row!`}</h2>
        <p className="flex items-center gap-1.5 text-muted">
          {streak === 1 ? 'Today’s login' : 'Your streak'} earned <Coin /> <span className="font-semibold text-ink">{gain.coins} coins</span>
        </p>
        <div className="mt-1 flex gap-2">
          {days.map((d, i) => {
            const done = i < lit - 1
            const today = i === lit - 1
            return (
              <div key={i} className="flex flex-col items-center gap-1">
                <span
                  className={cx(
                    'grid size-9 place-items-center rounded-full text-[1rem]',
                    today ? 'pop-in bg-[#ff7a3d] text-white shadow-[0_0_0_4px_color-mix(in_oklab,#ff7a3d_25%,transparent)]' : done ? 'bg-[color-mix(in_oklab,#ff7a3d_22%,transparent)]' : 'border border-dashed border-line'
                  )}
                  style={today ? { animationDelay: '250ms' } : undefined}
                >
                  {done || today ? '🔥' : ''}
                </span>
                <span className={cx('text-[0.72rem]', today ? 'font-semibold text-ink' : 'text-muted')}>{dayLetter(d)}</span>
              </div>
            )
          })}
        </div>
        <p className="mt-1 text-[0.86rem] text-muted">
          {tomorrow > gain.coins ? (
            <>
              Come back tomorrow for <span className="font-semibold text-ink">{tomorrow} coins</span>.
            </>
          ) : (
            'You’re at the most a login pays. Keep it going!'
          )}
        </p>
        <Button variant="primary" className="mt-2" onClick={onClose}>
          Let’s go
        </Button>
      </div>
    </Modal>
  )
}

/** How long an achievement stays out: shorter while more are waiting. */
const SLIDE_MS = 5000
const SLIDE_BUSY_MS = 3000

/** Achievements just earned, sliding in at the side one after another. Hidden ones say so. */
export function AchievementSlides() {
  const slides = useProfile((s) => s.slides)
  const hatching = useProfile((s) => s.queue.some((g) => g.kind === 'hatch'))
  const st = useProfile((s) => s.state)
  const go = useStore((s) => s.go)
  const g = slides[0] as ProfileGain | undefined
  const [leaving, setLeaving] = useState(false)
  const [paused, setPaused] = useState(false)
  const ms = slides.length > 1 ? SLIDE_BUSY_MS : SLIDE_MS
  const show = !!g && !hatching && !(st && !st.prefs.enabled)
  const next = () => {
    setLeaving(false)
    setPaused(false)
    useProfile.setState((s) => ({ slides: s.slides.slice(1) }))
  }
  // Out when its timer bar runs down (which stops while the pointer's on it), then the next one in.
  useEffect(() => {
    if (!leaving) return
    const t = setTimeout(next, 320)
    return () => clearTimeout(t)
  }, [leaving])
  if (!show) return null
  const a = ACHIEVEMENTS.find((x) => x.id === g.achievement)
  const secret = !!a?.hidden
  return (
    <div className={cx('pointer-events-none fixed right-4 z-[85] top-[calc(var(--nav-h)+12px)]', PHONE_UI ? 'left-4' : 'w-[340px]')} aria-live="polite">
      <button
        key={`${slides.length}:${g.achievement}`}
        type="button"
        onClick={() => {
          setLeaving(true)
          go({ name: 'profile', tab: 'achievements' })
        }}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        className={cx(
          'pointer-events-auto relative flex w-full items-center gap-3 overflow-hidden rounded-xl border p-3 text-left shadow-2xl',
          secret ? 'border-[#9b6bff]/60 bg-[#1a1230] text-white' : 'border-[#f5c451]/50 bg-ink text-bg',
          leaving ? 'ach-out' : 'ach-in'
        )}
      >
        <span className="ach-shine pointer-events-none absolute inset-0" />
        <span className={cx('ach-pop relative grid size-12 shrink-0 place-items-center rounded-lg text-[1.7rem]', secret ? 'bg-[#9b6bff]/25' : 'bg-white/10')}>{a?.emoji ?? '🏅'}</span>
        <span className="relative min-w-0 flex-1">
          <span className={cx('block text-[0.72rem] font-semibold tracking-[0.08em] uppercase', secret ? 'text-[#c9a8ff]' : 'text-[#f5c451]')}>{secret ? 'Secret achievement' : 'Achievement unlocked'}</span>
          <span className="block truncate font-semibold">{g.label}</span>
          {a && <span className="block truncate text-[0.8rem] opacity-70">{a.description}</span>}
        </span>
        {g.coins > 0 && (
          <span className="relative flex shrink-0 items-center gap-1 text-[0.85rem] font-semibold text-[#f5c451] tabular">
            <Coin className="size-3.5" /> {g.coins}
          </span>
        )}
        <span
          className={cx('ach-timer pointer-events-none absolute bottom-0 left-0 h-[3px] w-full origin-left', secret ? 'bg-[#9b6bff]' : 'bg-[#f5c451]')}
          style={{ animationDuration: `${ms}ms`, animationPlayState: paused || leaving ? 'paused' : 'running' }}
          onAnimationEnd={(e) => {
            e.stopPropagation()
            setLeaving(true)
          }}
        />
      </button>
    </div>
  )
}

function LevelUp({ gain, onClose }: { gain: ProfileGain; onClose: () => void }) {
  const level = gain.level ?? 2
  const from = gain.fromLevel ?? level
  const go = useStore((s) => s.go)
  const reached = (l?: number) => l !== undefined && l >= from && l <= level
  const banners = BANNERS.filter((b) => reached(b.level))
  const styles = NAME_STYLES.filter((n) => reached(n.level))
  return (
    <Modal open onClose={onClose}>
      <div className="flex flex-col items-center gap-3 pt-6 text-center">
        <div className="level-burst grid size-24 place-items-center rounded-full bg-accent text-[2.6rem] font-bold text-accent-ink tabular">{level}</div>
        <h2 className="text-2xl font-semibold tracking-tight">Level {level}!</h2>
        {from < level && <p className="-mt-2 text-[0.9rem] text-muted">That’s {level - from + 1} levels at once.</p>}
        <p className="flex items-center gap-1.5 text-muted">
          You got <Coin /> <span className="font-semibold text-ink">{gain.coins} coins</span>
        </p>
        {(banners.length > 0 || styles.length > 0) && (
          <div className="mt-2 w-full rounded-xl bg-surface-2 p-4 text-left">
            <div className="mb-2 text-[0.8rem] font-semibold text-muted">Unlocked</div>
            <div className="flex flex-col gap-2">
              {banners.map((b) => (
                <div key={b.id} className="flex items-center gap-3">
                  <Banner id={b.id} className="h-8 w-20 rounded-md" />
                  <span>{b.name} banner</span>
                </div>
              ))}
              {styles.map((n) => (
                <div key={n.id} className="flex items-center gap-3">
                  <span className="grid h-8 w-20 place-items-center rounded-md bg-surface text-[0.95rem] font-bold">
                    <StyledName name="Aa" style={n.id} />
                  </span>
                  <span>{n.name} name style</span>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="mt-3 flex gap-2">
          {(banners.length > 0 || styles.length > 0) && (
            <Button
              onClick={() => {
                onClose()
                go({ name: 'profile', tab: 'customise' })
              }}
            >
              Try it on
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            Nice!
          </Button>
        </div>
      </div>
    </Modal>
  )
}

/** Hatching, step by step: shaking, three cracks, then it opens and the pet jumps out. */
const HATCH_STEPS = [0, 800, 1300, 1800, 2400, 2950] as const
const BURST: Record<Rarity, string> = { common: '#c9ced8', rare: '#5b9bff', epic: '#a970ff', legendary: '#ffc83d', mythical: '#ffe9a8' }
const CONFETTI = ['#ffd54a', '#ff7ab6', '#7ad3ff', '#9b7bff', '#5fe0a6', '#ff9f5a']

function Hatched({ pet, egg, onClose }: { pet: Pet; egg: EggKind; onClose: () => void }) {
  const calm = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // 0 shaking · 1–3 cracks · 4 open, pet out · 5 the details
  const [step, setStep] = useState(calm ? 5 : 0)
  const [name, setName] = useState(pet.name)
  const out = useProfile((s) => s.state?.prefs.activePet === pet.id)
  const sp = speciesOf(pet.species)
  useEffect(() => {
    if (calm) return
    const timers = HATCH_STEPS.slice(1).map((ms, i) => setTimeout(() => setStep((s) => Math.max(s, i + 1)), ms))
    return () => timers.forEach(clearTimeout)
  }, [calm])
  // Clicking the egg skips to the end.
  const skip = () => setStep((s) => (s < 4 ? 4 : s))
  useEffect(() => {
    if (step !== 4) return
    const t = setTimeout(() => setStep(5), HATCH_STEPS[5] - HATCH_STEPS[4])
    return () => clearTimeout(t)
  }, [step])
  const done = async (show: boolean) => {
    try {
      if (name.trim() && name.trim() !== pet.name) await api.profile.renamePet({ id: pet.id, name })
      if (show) await api.profile.setPrefs({ activePet: pet.id })
      await refreshProfile()
    } catch (e) {
      toast(errorText(e), 'bad')
    }
    onClose()
  }
  const opened = step >= 4
  const mythical = pet.rarity === 'mythical'
  const legendary = pet.rarity === 'legendary' || mythical
  return (
    <Modal open onClose={() => void done(false)}>
      <div className="flex flex-col items-center gap-3 pt-6 text-center">
        <button type="button" onClick={skip} className={cx('relative grid size-44 place-items-center', !opened && 'cursor-pointer')} aria-label={opened ? undefined : 'Skip to the end'} disabled={opened}>
          {opened && (
            <>
              <span className="hatch-burst pointer-events-none absolute inset-0 rounded-full" style={{ background: `radial-gradient(circle, ${BURST[pet.rarity]} 0%, transparent 65%)` }} />
              {legendary && <span className={cx('hatch-rays pointer-events-none absolute -inset-10 rounded-full', mythical && 'hatch-rays-rainbow -inset-16')} />}
              {(legendary || pet.rarity === 'epic') && (
                <span className="pointer-events-none absolute inset-0">
                  {Array.from({ length: mythical ? 28 : legendary ? 18 : 10 }, (_, i) => {
                    const a = (i / (mythical ? 28 : legendary ? 18 : 10)) * Math.PI * 2 + (i % 2) * 0.3
                    const d = 70 + (i % 3) * 18
                    return (
                      <span
                        key={i}
                        className="hatch-confetti absolute top-1/2 left-1/2 block h-2.5 w-1.5 rounded-[2px]"
                        style={{ background: legendary ? CONFETTI[i % CONFETTI.length] : '#b98cff', ['--x' as string]: `${Math.cos(a) * d}px`, ['--y' as string]: `${Math.sin(a) * d}px`, ['--r' as string]: `${(i * 67) % 360}deg`, animationDelay: `${(i % 4) * 40}ms` }}
                      />
                    )
                  })}
                </span>
              )}
            </>
          )}
          <EggArt kind={egg} size={128} cracks={Math.min(step, 3)} open={opened} className={cx('absolute', !opened && (step === 0 ? 'egg-shake' : 'egg-shake egg-hard'))} />
          {opened && <PetArt species={pet.species} size={112} rarity={pet.rarity} className={cx('hatch-jump relative', `pet-${pet.rarity}`)} />}
        </button>
        {step >= 5 ? (
          <div className="pop-in flex w-full flex-col items-center gap-3">
            <h2 className="text-2xl font-semibold tracking-tight">
              It’s {aOrAn(sp?.name ?? 'pet')} {sp?.name.toLowerCase()}!
            </h2>
            <div className="flex items-center gap-2">
              <RarityPill rarity={pet.rarity} />
              <span className="text-[0.9rem] text-muted">×{RARITY_INFO[pet.rarity].multiplier} coins while it’s out</span>
            </div>
            <label className="mt-2 flex w-full max-w-[260px] flex-col gap-1 text-left text-[0.84rem] font-medium">
              Name
              <Input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="mt-3 flex gap-2">
              {out ? (
                <Button variant="primary" onClick={() => void done(false)}>
                  Done
                </Button>
              ) : (
                <>
                  <Button onClick={() => void done(false)}>Keep in inventory</Button>
                  <Button variant="primary" onClick={() => void done(true)}>
                    Bring it out
                  </Button>
                </>
              )}
            </div>
            {out && <p className="text-[0.82rem] text-muted">It’s in the top bar now. Click it there to let it sleep.</p>}
          </div>
        ) : (
          <>
            <h2 className="text-2xl font-semibold tracking-tight">{step === 0 ? 'Something’s happening…' : opened ? 'Hello!' : 'It’s hatching!'}</h2>
            <p className="text-[0.84rem] text-muted">{opened ? ' ' : 'Click the egg to skip'}</p>
          </>
        )}
      </div>
    </Modal>
  )
}

/** Settings → Profile: the same switches as on your profile page, with the pet and a way there. */
export function ProfileSettings() {
  const st = useProfile((s) => s.state)
  const name = useProfile((s) => s.name)
  const asleep = useProfile((s) => s.asleep)
  const go = useStore((s) => s.go)
  useEffect(() => void refreshProfile(), [])
  if (!st) return null
  const on = st.prefs.enabled
  const pet = st.prefs.activePet ? st.pets.find((p) => p.id === st.prefs.activePet) : undefined
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Avatar value={st.prefs.avatar} pets={st.pets} size={44} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-lg font-semibold">
              <StyledName name={name ?? 'You'} style={on ? st.prefs.nameStyle : 'plain'} />
            </div>
            <div className="text-[0.85rem] text-muted">{on ? `Level ${st.level} · ${st.coins} coins` : 'Rewards are off'}</div>
          </div>
          <Button size="sm" onClick={() => go({ name: 'profile' })}>
            Open profile
          </Button>
        </div>
        <p className="text-[0.85rem] text-muted">
          Your name comes from your marketplace account
          {name ? '' : ' (connect one in Devices & marketplace)'}. Change your picture, banner and name style on your profile.
        </p>
      </Card>
      <Card className="flex flex-col gap-4">
        <h3 className="text-lg font-semibold">Rewards</h3>
        <Toggle checked={on} onChange={(v) => void savePrefs({ enabled: v })} label="Experience, coins and pets" />
        <Toggle checked={st.prefs.leaderboard} disabled={!on} onChange={(v) => void savePrefs({ leaderboard: v })} label="Show me on the leaderboards" />
        <p className="text-[0.85rem] text-muted">
          Off, nothing is earned and your level, coins and pet are hidden everywhere; what you’ve earned stays. Off the leaderboards, others don’t see you or your picture. Both sync to your other devices.
        </p>
      </Card>
      {on && (
        <Card className="flex flex-col gap-4">
          <h3 className="text-lg font-semibold">Pet</h3>
          {st.pets.length ? (
            <>
              <Field label="In the top bar" hint={pet ? `×${RARITY_INFO[pet.rarity].multiplier} coins while it’s out.` : 'With none out, coins aren’t multiplied.'}>
                <Select value={st.prefs.activePet ?? ''} onChange={(e) => void savePrefs({ activePet: e.target.value || null })}>
                  <option value="">None</option>
                  {st.pets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({RARITY_INFO[p.rarity].name.toLowerCase()} {speciesOf(p.species)?.name.toLowerCase()})
                    </option>
                  ))}
                </Select>
              </Field>
              <Toggle checked={asleep} disabled={!pet} onChange={(v) => setPetAsleep(v)} label="Asleep (it stays still)" />
              <p className="text-[0.85rem] text-muted">Clicking it in the top bar does the same. Asleep is set on each device separately.</p>
            </>
          ) : (
            <p className="text-[0.9rem] text-muted">No pets yet. Once one hatches, you can choose it here.</p>
          )}
        </Card>
      )}
    </div>
  )
}
