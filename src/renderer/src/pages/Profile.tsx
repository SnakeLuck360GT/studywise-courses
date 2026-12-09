// Your profile: picture, name (from the marketplace), level and coins up top;
// then an overview, your pets (and eggs, and the egg shop), how you look
// (picture, banner, name style), achievements, stats and the leaderboards.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Award, BarChart3, Check, Crown, Flame, Lock, Palette, PawPrint, Pencil, ShoppingBag, Sparkles, Trophy, Upload, User } from 'lucide-react'
import {
  ACHIEVEMENTS,
  shownAchievements,
  AVATARS,
  BANNERS,
  BANNER_UPLOAD,
  COINS,
  CARD_BATCH,
  CARD_COINS,
  CARD_COINS_DAILY_MAX,
  CARD_XP,
  DECK_MIN_REVIEWS,
  DECK_XP,
  LEARN_MIN_ANSWERS,
  LEARN_XP_MAX,
  TEST_XP,
  XP_WALK_RANGE,
  TEST_COINS,
  EGGS,
  EGG_SPECIES,
  HATCH_REVIEWS,
  NAME_STYLES,
  RARITIES,
  RARITY_INFO,
  XP,
  isUnlocked,
  isUploadedPicture,
  rarityRank,
  speciesOf,
  type Cosmetic,
  type EggKind,
  type Leaderboard,
  type LeaderboardPerson,
  type Pet,
  type ProfileEvent,
  type ProfileState
} from '@shared/profile'
import { useStore, toast, type Route } from '../lib/store'
import { useProfile, refreshProfile, savePrefs } from '../lib/profile'
import { api, errorText } from '../lib/api'
import { Button, Card, Empty, Input, Modal, ProgressBar, Segmented, Spinner, Toggle, cx } from '../components/ui'
import { Avatar, Banner, Coin, RarityPill, StyledName, RARITY_TONE } from '../components/ProfileBits'
import { PetArt, EggArt } from '../components/PetArt'
import { ProfileStatsTab } from '../components/ProfileStats'
import { PlayerProfileModal } from '../components/PlayerProfile'

type Tab = NonNullable<Extract<Route, { name: 'profile' }>['tab']>

type Shown = Exclude<Tab, 'inventory' | 'shop'>
/** Older links to the inventory or the shop land on Pets. */
const shownTab = (t: Tab): Shown => (t === 'inventory' || t === 'shop' ? 'pets' : t)

const TABS: { value: Shown; label: ReactNode }[] = [
  { value: 'overview', label: <span className="flex items-center gap-1.5"><User className="size-3.5" />Overview</span> },
  { value: 'pets', label: <span className="flex items-center gap-1.5"><PawPrint className="size-3.5" />Pets</span> },
  { value: 'customise', label: <span className="flex items-center gap-1.5"><Palette className="size-3.5" />Customise</span> },
  { value: 'achievements', label: <span className="flex items-center gap-1.5"><Award className="size-3.5" />Achievements</span> },
  { value: 'stats', label: <span className="flex items-center gap-1.5"><BarChart3 className="size-3.5" />Stats</span> },
  { value: 'leaderboard', label: <span className="flex items-center gap-1.5"><Trophy className="size-3.5" />Leaderboard</span> }
]

const n = (x: number) => x.toLocaleString()

function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (iso.startsWith('2000-')) return 'before profiles'
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`
  return new Date(iso).toLocaleDateString()
}


export function ProfilePage({ tab = 'overview' }: { tab?: Tab }) {
  const st = useProfile((s) => s.state)
  const name = useProfile((s) => s.name)
  const go = useStore((s) => s.go)
  const version = useStore((s) => s.version)
  const [picking, setPicking] = useState(false)
  useEffect(() => void refreshProfile(), [version])

  if (!st)
    return (
      <div className="grid h-full place-items-center">
        <Spinner className="size-6 text-muted" />
      </div>
    )
  const on = st.prefs.enabled
  const setTab = (t: Shown) => go({ name: 'profile', tab: t })
  const shown: Shown = on ? shownTab(tab) : 'overview'

  return (
    <div className="mx-auto w-full max-w-[980px] px-[clamp(16px,3vw,40px)] pt-6 pb-16">
      <Header st={st} name={name} onPick={() => setPicking(true)} />
      {on && (
        <div className="mt-6 overflow-x-auto">
          <Segmented value={shown} onChange={setTab} options={TABS} />
        </div>
      )}
      <div key={shown} className="page-in mt-5">
        {shown === 'overview' && <Overview st={st} onPick={() => setPicking(true)} />}
        {shown === 'stats' && <ProfileStatsTab st={st} />}
        {shown === 'pets' && <Pets st={st} />}
        {shown === 'customise' && <Customise st={st} name={name} onPick={() => setPicking(true)} />}
        {shown === 'achievements' && <Achievements st={st} />}
        {shown === 'leaderboard' && <LeaderboardTab st={st} />}
      </div>
      <AvatarPicker open={picking} st={st} onClose={() => setPicking(false)} />
    </div>
  )
}

function Header({ st, name, onPick }: { st: ProfileState; name: string | null; onPick: () => void }) {
  const go = useStore((s) => s.go)
  const on = st.prefs.enabled
  const pet = st.prefs.activePet ? st.pets.find((p) => p.id === st.prefs.activePet) : undefined
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
      <Banner id={on ? st.prefs.banner : 'plain'} className="h-32 sm:h-40" />
      <div className="relative px-5 pb-5 sm:px-7">
        <button onClick={onPick} className="group absolute -top-12 left-5 rounded-full sm:left-7" title="Change your picture">
          <Avatar value={st.prefs.avatar} pets={st.pets} size={96} className="ring-4 ring-surface" />
          <span className="absolute right-0 bottom-0 grid size-8 place-items-center rounded-full bg-ink text-bg opacity-90 ring-4 ring-surface transition-transform group-hover:scale-110">
            <Pencil className="size-3.5" />
          </span>
        </button>
        <div className="flex flex-wrap items-end justify-between gap-4 pt-14">
          <div className="min-w-0">
            <h1 className="truncate text-[1.75rem] leading-tight font-bold tracking-tight">
              <StyledName name={name ?? 'You'} style={on ? st.prefs.nameStyle : 'plain'} />
            </h1>
            {!name && (
              <button onClick={() => go({ name: 'market' })} className="mt-0.5 text-[0.86rem] text-accent hover:underline">
                Connect to a marketplace to use your name
              </button>
            )}
            {on && pet && (
              <div className="mt-1 flex items-center gap-1.5 text-[0.86rem] text-muted">
                <PetArt species={pet.species} size={20} /> {pet.name} is out · ×{RARITY_INFO[pet.rarity].multiplier} coins
              </div>
            )}
          </div>
          {on && (
            <div className="flex flex-wrap items-center gap-2">
              <Chip title="Coins">
                <Coin /> <span className="tabular">{n(st.coins)}</span>
              </Chip>
              <Chip title="Days in a row you’ve opened Studywise">
                <Flame className="size-4 text-[#f0700f]" /> <span className="tabular">{st.streak}</span> day{st.streak === 1 ? '' : 's'}
              </Chip>
            </div>
          )}
        </div>
        {on && (
          <div className="mt-5">
            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[0.88rem]">
              <span className="font-semibold">Level {st.level}</span>
              <span className="tabular text-muted">
                {n(st.into)} / {n(st.need)} XP to level {st.level + 1}
              </span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full bg-accent transition-[width] duration-700 ease-out-soft" style={{ width: `${Math.round((st.into / st.need) * 100)}%` }} />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Chip({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span title={title} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-surface-2 px-3.5 text-[0.9rem] font-semibold">
      {children}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Overview

const EVENT_ICON: Record<ProfileEvent['kind'], string> = {
  topic: '📖',
  week: '📅',
  deck: '🃏',
  cards: '🗂️',
  learnt: '✅',
  test: '📝',
  login: '☀️',
  level: '⬆️',
  achievement: '🏅',
  buy: '🛍️',
  hatch: '🐣',
  weekly: '👑',
  share: '📤',
  download: '🙌',
  walk: '💻'
}

function Overview({ st, onPick }: { st: ProfileState; onPick: () => void }) {
  const on = st.prefs.enabled
  const go = useStore((s) => s.go)
  const [allRecent, setAllRecent] = useState(false)
  if (!on)
    return (
      <div className="flex flex-col gap-4">
        <Card>
          <h2 className="font-semibold">Rewards are off</h2>
          <p className="mt-1 text-muted">No experience, coins, pets or achievements, and none of it shows around the app. You can still pick a profile picture.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void savePrefs({ enabled: true })}>
              Turn rewards on
            </Button>
            <Button onClick={onPick}>Change picture</Button>
          </div>
        </Card>
      </div>
    )
  const s = st.stats
  // The rest are on Stats.
  const tiles: [string, string, string][] = [
    ['Cards reviewed', n(s.reviews), '🧠'],
    ['Best streak', `${s.bestStreak} day${s.bestStreak === 1 ? '' : 's'}`, '🔥'],
    ['Achievements', `${st.achievements.length} / ${shownAchievements(new Set(st.achievements.map((a) => a.id))).length}`, '🏅']
  ]
  const recent = allRecent ? st.recent : st.recent.slice(0, 8)
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-3 gap-3">
          {tiles.map(([label, value, emoji]) => (
            <div key={label} className="rounded-xl border border-line bg-surface p-4">
              <div className="text-[1.2rem]">{emoji}</div>
              <div className="tabular mt-1 text-[1.35rem] font-bold tracking-tight">{value}</div>
              <div className="text-[0.82rem] text-muted">{label}</div>
            </div>
          ))}
        </div>
        <Card className="p-0">
          <div className="flex items-center justify-between px-5 pt-4 pb-2">
            <h2 className="font-semibold">Recent</h2>
            <span className="text-[0.82rem] text-muted">{n(st.weekXp)} XP this week</span>
          </div>
          {st.recent.length ? (
            <ul className="divide-y divide-line">
              {recent.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-5 py-2.5 text-[0.9rem]">
                  <span className="text-[1.05rem]">{EVENT_ICON[e.kind]}</span>
                  <span className="min-w-0 flex-1 truncate">{e.label}</span>
                  <span className="tabular flex shrink-0 items-center gap-2 text-[0.84rem] font-semibold">
                    {e.xp > 0 && <span className="text-accent">+{e.xp} XP</span>}
                    {e.coins !== 0 && (
                      <span className={cx('flex items-center gap-1', e.coins < 0 ? 'text-bad' : 'text-[#b7791f] dark:text-[#f5c451]')}>
                        <Coin className="size-3.5" />
                        {e.coins > 0 ? '+' : ''}
                        {e.coins}
                      </span>
                    )}
                  </span>
                  <span className="w-20 shrink-0 text-right text-[0.78rem] text-muted">{ago(e.at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-5 text-muted">Finish a topic or a flashcard review to start earning.</p>
          )}
          {st.recent.length > 8 && (
            <button className="w-full border-t border-line px-5 py-2.5 text-left text-[0.85rem] font-semibold text-muted hover:text-ink" onClick={() => setAllRecent((v) => !v)}>
              {allRecent ? 'Show less' : `Show all ${st.recent.length}`}
            </button>
          )}
        </Card>
      </div>
      <div className="flex flex-col gap-5">
        <details className="group rounded-2xl border border-line bg-surface p-5">
          <summary className="cursor-pointer list-none font-semibold">
            Ways to earn <span className="ml-1 text-[0.82rem] font-normal text-muted group-open:hidden">· show</span>
          </summary>
          <ul className="mt-3 flex flex-col gap-2.5 text-[0.88rem]">
            <Earn what="Finish a topic" xp={XP.topic} />
            <Earn what="Complete a week (every topic)" xp={XP.week} coins={COINS.week} />
            <Earn what={`Get through a flashcard review (${DECK_MIN_REVIEWS}+ cards; more cards, more XP)`} xp={`${DECK_XP.base + Math.floor(DECK_MIN_REVIEWS / DECK_XP.per)}–${DECK_XP.max}`} coins={COINS.deck} />
            <Earn what={`Finish a Learn session (${LEARN_MIN_ANSWERS}+ questions; a point a question, more for right ones)`} xp={`up to ${LEARN_XP_MAX}`} coins={COINS.deck} />
            <Earn what="A card going dark green: learnt (green twice), or green when you review it" xp={CARD_XP} />
            <Earn what={`Every ${CARD_BATCH} flashcards you rate (up to ${CARD_COINS_DAILY_MAX} a day)`} coins={CARD_COINS} />
            <Earn what="Finish a week’s test (XP for its size; more for a higher score)" xp={`${TEST_XP.min}–${TEST_XP.max}`} coins={`${TEST_COINS.week.base}–${TEST_COINS.week.base + TEST_COINS.week.score}`} />
            <Earn what="Finish an end-of-course test or a cram paper (essays count more)" xp={`${TEST_XP.min}–${TEST_XP.max}`} coins={`${TEST_COINS.course.base}–${TEST_COINS.course.base + TEST_COINS.course.score}`} />
            <Earn what="Take a topic’s test again" xp={`${TEST_XP.min}+`} />
            <Earn what="Coding walkthrough: each step, and finishing it" xp={XP_WALK_RANGE} coins={COINS.walk} />
            <Earn what="Share a week on the marketplace" xp={XP.share} coins={COINS.share} />
            <Earn what="Someone adds a week you shared (each time)" coins={COINS.download} />
            <Earn what="Open Studywise each day (more for a streak)" coins={COINS.login} />
            <Earn what="Level up" coins="20+" />
            <Earn what="Achievements" coins="15–1,000" />
            <Earn what="Top the weekly leaderboard" coins={COINS.weeklyWin} />
          </ul>
          <p className="mt-3 text-[0.8rem] text-muted">Your pet multiplies the coins you earn (not achievements or leaderboard bonuses).</p>
          <Button size="sm" className="mt-3" onClick={() => go({ name: 'profile', tab: 'pets' })}>
            <ShoppingBag className="size-4" /> Buy an egg
          </Button>
        </details>
        <Card>
          <h2 className="font-semibold">Settings</h2>
          <div className="mt-3 flex flex-col gap-3">
            <Toggle checked={st.prefs.enabled} onChange={(v) => void savePrefs({ enabled: v })} label="Experience, coins and pets" />
            <Toggle checked={st.prefs.leaderboard} onChange={(v) => void savePrefs({ leaderboard: v })} label="Show me on the leaderboards" />
          </div>
          <p className="mt-3 text-[0.8rem] text-muted">Turning rewards off hides your level, coins and pet everywhere and stops earning. What you’ve earned stays. These are in Settings → Profile too.</p>
        </Card>
      </div>
    </div>
  )
}

function Earn({ what, xp, coins }: { what: string; xp?: number | string; coins?: number | string }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <span>{what}</span>
      <span className="tabular flex shrink-0 items-center gap-2 font-semibold">
        {xp ? <span className="text-accent">+{xp} XP</span> : null}
        {coins ? (
          <span className="flex items-center gap-1 text-[#b7791f] dark:text-[#f5c451]">
            <Coin className="size-3.5" />+{coins}
          </span>
        ) : null}
      </span>
    </li>
  )
}

// ---------------------------------------------------------------------------
// Inventory

function Section({ title, hint, children, action }: { title: string; hint?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-[1.05rem] font-semibold">{title}</h2>
          {hint && <p className="text-[0.84rem] text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

function lockText(c: Cosmetic): string {
  return c.achievement ? `Achievement: ${ACHIEVEMENTS.find((a) => a.id === c.achievement)?.name ?? c.achievement}` : `Level ${c.level}`
}

function Pets({ st }: { st: ProfileState }) {
  const shop = useRef<HTMLDivElement>(null)
  return (
    <div className="flex flex-col gap-9">
      <Section
        title="Your pets"
        hint="The pet that’s out wanders along the top bar and multiplies your coins. Click it there to let it sleep."
        action={
          <Button size="sm" onClick={() => shop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            <ShoppingBag className="size-4" /> Buy an egg
          </Button>
        }
      >
        {st.pets.length ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
            {[...st.pets]
              .sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity))
              .map((p) => (
                <PetCard key={p.id} pet={p} st={st} />
              ))}
          </div>
        ) : (
          <Empty icon={<EggArt size={44} />} title="No pets yet">
            Buy an egg in the shop. It hatches after {HATCH_REVIEWS} card reviews.
          </Empty>
        )}
      </Section>

      {st.eggs.length > 0 && (
        <Section title="Eggs" hint={`One egg warms at a time; it hatches after ${HATCH_REVIEWS} card reviews.`}>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
            {st.eggs.map((e, i) => (
              <div key={e.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface p-4">
                <EggArt kind={e.kind} size={48} className={cx(e.started_at && 'egg-warm')} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{EGGS[e.kind].name}</div>
                  {e.started_at ? (
                    <>
                      <ProgressBar value={e.progress / HATCH_REVIEWS} className="mt-1.5" />
                      <div className="tabular mt-1 text-[0.78rem] text-muted">
                        {e.progress} / {HATCH_REVIEWS} reviews
                      </div>
                    </>
                  ) : (
                    <div className="text-[0.8rem] text-muted">Waiting{i > 0 ? ` (${i} ahead)` : ''}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      <div ref={shop} className="scroll-mt-4">
        <Section title="Eggs to buy" hint={`Each hatches after ${HATCH_REVIEWS} card reviews. Ocean and woodland eggs have pets of their own.`}>
          <Shop st={st} />
        </Section>
      </div>
    </div>
  )
}

function Customise({ st, name, onPick }: { st: ProfileState; name: string | null; onPick: () => void }) {
  const earned = new Set(st.achievements.map((a) => a.id))
  return (
    <div className="flex flex-col gap-9">
      <Section title="Profile picture" action={<Button size="sm" onClick={onPick}>Change</Button>}>
        <div className="flex items-center gap-3">
          <Avatar value={st.prefs.avatar} pets={st.pets} size={56} />
          <p className="text-[0.88rem] text-muted">Pick one of ours, one of your pets, or upload your own. Yours shows on the leaderboards too while you’re on them.</p>
        </div>
      </Section>

      <Section title="Banners" hint="Behind your name here and on the leaderboard. More unlock as you level up, or upload your own: it shows on your devices, and the leaderboard shows Plain for it.">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
          <OwnBanner st={st} />
          {BANNERS.map((b) => {
            const open = isUnlocked(b, st.level, earned)
            const chosen = st.prefs.banner === b.id
            return (
              <button
                key={b.id}
                disabled={!open}
                onClick={() => void savePrefs({ banner: b.id })}
                className={cx('group overflow-hidden rounded-xl border bg-surface text-left transition-[border-color,transform] duration-200', chosen ? 'border-accent ring-2 ring-accent/40' : 'border-line hover:border-[color-mix(in_oklab,var(--ink)_25%,transparent)]', !open && 'cursor-not-allowed')}
              >
                <Banner id={b.id} className={cx('h-16', !open && 'opacity-35 grayscale')}>
                  {!open && (
                    <span className="absolute inset-0 grid place-items-center">
                      <Lock className="size-4 text-ink/70" />
                    </span>
                  )}
                  {chosen && (
                    <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-accent text-accent-ink">
                      <Check className="size-3" strokeWidth={3} />
                    </span>
                  )}
                </Banner>
                <div className="px-3 py-2">
                  <div className="text-[0.88rem] font-semibold">{b.name}</div>
                  <div className="text-[0.76rem] text-muted">{open ? (chosen ? 'Wearing' : 'Unlocked') : lockText(b)}</div>
                </div>
              </button>
            )
          })}
        </div>
      </Section>

      <Section title="Name styles" hint="How your name is written.">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
          {NAME_STYLES.map((s) => {
            const open = isUnlocked(s, st.level, earned)
            const chosen = st.prefs.nameStyle === s.id
            return (
              <button
                key={s.id}
                disabled={!open}
                onClick={() => void savePrefs({ nameStyle: s.id })}
                className={cx('flex flex-col gap-1 rounded-xl border bg-surface px-3 py-3 text-left transition-colors', chosen ? 'border-accent ring-2 ring-accent/40' : 'border-line hover:border-[color-mix(in_oklab,var(--ink)_25%,transparent)]', !open && 'cursor-not-allowed')}
              >
                <span className={cx('truncate text-[1.1rem] font-bold', !open && 'opacity-35 grayscale')}>
                  <StyledName name={name ?? 'Your name'} style={s.id} />
                </span>
                <span className="flex items-center gap-1 text-[0.76rem] text-muted">
                  {!open && <Lock className="size-3" />}
                  {s.name} · {open ? (chosen ? 'Using' : 'Unlocked') : lockText(s)}
                </span>
              </button>
            )
          })}
        </div>
      </Section>
    </div>
  )
}

function PetCard({ pet, st }: { pet: Pet; st: ProfileState }) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(pet.name)
  const out = st.prefs.activePet === pet.id
  const sp = speciesOf(pet.species)
  const rename = async () => {
    try {
      useProfile.getState().set(await api.profile.renamePet({ id: pet.id, name }))
      setRenaming(false)
    } catch (e) {
      toast(errorText(e), 'bad')
    }
  }
  return (
    <div className={cx('flex flex-col gap-3 rounded-xl border bg-surface p-4', out ? 'border-accent' : 'border-line')}>
      <div className="flex items-center gap-3">
        <span className={cx('grid size-14 shrink-0 place-items-center rounded-xl', RARITY_TONE[pet.rarity], `pet-${pet.rarity}`)}>
          <PetArt species={pet.species} size={44} rarity={pet.rarity} />
        </span>
        <div className="min-w-0 flex-1">
          {renaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void rename()
              }}
            >
              <Input autoFocus value={name} maxLength={24} onChange={(e) => setName(e.target.value)} onBlur={() => void rename()} className="h-8" />
            </form>
          ) : (
            <button onClick={() => setRenaming(true)} className="group flex max-w-full items-center gap-1.5 font-semibold" title="Rename">
              <span className="truncate">{pet.name}</span>
              <Pencil className="size-3 shrink-0 text-muted opacity-0 group-hover:opacity-100" />
            </button>
          )}
          <div className="mt-0.5 flex items-center gap-1.5 text-[0.8rem] text-muted">
            <RarityPill rarity={pet.rarity} /> {sp?.name} · ×{RARITY_INFO[pet.rarity].multiplier}
          </div>
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant={out ? 'soft' : 'outline'} className="flex-1 justify-center" onClick={() => void savePrefs({ activePet: out ? null : pet.id })}>
          {out ? 'Put away' : 'Bring out'}
        </Button>
        <Button size="sm" variant="ghost" disabled={st.prefs.avatar === `pet:${pet.id}`} onClick={() => void savePrefs({ avatar: `pet:${pet.id}` })} title="Use as your profile picture">
          <User className="size-4" />
        </Button>
      </div>
    </div>
  )
}

/**
 * Crops a picture to width × height (keeping the middle) and saves it as a
 * JPEG, so it's small enough to sync: 256px square for a profile picture,
 * BANNER_UPLOAD for a banner.
 */
async function cropPicture(file: File, width: number, height: number): Promise<Uint8Array<ArrayBuffer>> {
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error('Couldn’t read that picture. Try a PNG, JPEG or WebP.')
  })
  // The largest part of the picture with the shape we want, from its middle.
  const scale = Math.min(bmp.width / width, bmp.height / height)
  const sw = width * scale
  const sh = height * scale
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  c.getContext('2d')!.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, width, height)
  bmp.close()
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Couldn’t read that picture'))), 'image/jpeg', 0.88))
  return new Uint8Array(await blob.arrayBuffer())
}

/** The first tile in Banners: upload a picture of your own, or replace the one you're wearing. */
function OwnBanner({ st }: { st: ProfileState }) {
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const mine = isUploadedPicture(st.prefs.banner)
  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    try {
      const data = await cropPicture(f, BANNER_UPLOAD.width, BANNER_UPLOAD.height)
      const url = await api.app.saveAttachment({ name: 'banner.jpg', data })
      if (await savePrefs({ banner: url })) toast('Banner updated.', 'good')
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
      if (file.current) file.current.value = ''
    }
  }
  return (
    <>
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
      <button
        disabled={busy}
        onClick={() => file.current?.click()}
        title={mine ? 'Replace your banner' : 'Upload a banner'}
        className={cx('group overflow-hidden rounded-xl border bg-surface text-left transition-[border-color,transform] duration-200', mine ? 'border-accent ring-2 ring-accent/40' : 'border-dashed border-line hover:border-[color-mix(in_oklab,var(--ink)_25%,transparent)]')}
      >
        <Banner id={mine ? st.prefs.banner : 'plain'} className="h-16">
          {(busy || !mine) && (
            <span className="absolute inset-0 grid place-items-center">{busy ? <Spinner /> : <Upload className="size-4 text-ink/70" />}</span>
          )}
          {mine && !busy && (
            <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-accent text-accent-ink">
              <Check className="size-3" strokeWidth={3} />
            </span>
          )}
        </Banner>
        <div className="px-3 py-2">
          <div className="text-[0.88rem] font-semibold">Your own</div>
          <div className="text-[0.76rem] text-muted">{mine ? 'Wearing · click to replace' : 'Upload a picture'}</div>
        </div>
      </button>
    </>
  )
}

function AvatarPicker({ open, st, onClose }: { open: boolean; st: ProfileState; onClose: () => void }) {
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const pick = async (avatar: string) => {
    if (await savePrefs({ avatar })) onClose()
  }
  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    try {
      const url = await api.app.saveAttachment({ name: 'profile.jpg', data: await cropPicture(f, 256, 256) })
      await pick(url)
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(false)
      if (file.current) file.current.value = ''
    }
  }
  const Choice = ({ value, label }: { value: string; label: string }) => (
    <button onClick={() => void pick(value)} title={label} className={cx('rounded-full p-0.5 transition-transform hover:scale-110', st.prefs.avatar === value && 'ring-2 ring-accent')}>
      <Avatar value={value} pets={st.pets} size={52} />
    </button>
  )
  return (
    <Modal open={open} onClose={onClose} title="Profile picture">
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(56px,1fr))] justify-items-center gap-2">
          {AVATARS.map((a) => (
            <Choice key={a.id} value={a.id} label={a.id} />
          ))}
        </div>
        {st.prefs.enabled && st.pets.length > 0 && (
          <div>
            <div className="mb-2 text-[0.84rem] font-semibold text-muted">Your pets</div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(56px,1fr))] justify-items-center gap-2">
              {st.pets.map((p) => (
                <Choice key={p.id} value={`pet:${p.id}`} label={p.name} />
              ))}
            </div>
          </div>
        )}
        <div className="flex items-center gap-3 border-t border-line pt-4">
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
          <Button loading={busy} onClick={() => file.current?.click()}>
            <Upload className="size-4" /> Upload a picture
          </Button>
          <span className="text-[0.8rem] text-muted">It’s shrunk to a small square and, while you’re on the leaderboards, shown there too.</span>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Shop

function Shop({ st }: { st: ProfileState }) {
  const [busy, setBusy] = useState<EggKind | null>(null)
  const owned = new Set(st.pets.map((p) => p.species))
  const buy = async (kind: EggKind) => {
    setBusy(kind)
    try {
      useProfile.getState().set(await api.profile.buyEgg({ kind }))
      toast(`${EGGS[kind].name} bought! It hatches after ${HATCH_REVIEWS} card reviews.`, 'good')
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        {(Object.keys(EGGS) as EggKind[]).map((k) => {
          const egg = EGGS[k]
          const short = st.coins < egg.price
          return (
            <Card key={k} className="flex flex-col gap-4">
              <div className="flex items-center gap-4">
                <EggArt kind={k} size={64} className="egg-warm" />
                <div>
                  <h3 className="text-[1.1rem] font-semibold">{egg.name}</h3>
                  <p className="text-[0.86rem] text-muted">{egg.blurb}</p>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                {RARITIES.map((r) => (
                  <div key={r} className="flex items-center gap-2 text-[0.82rem]">
                    <RarityPill rarity={r} className="w-[78px] justify-center" />
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                      <div className={cx('h-full rounded-full', r === 'common' ? 'bg-muted/50' : r === 'rare' ? 'bg-[#4f8cf0]' : r === 'epic' ? 'bg-[#9b5cf6]' : 'bg-[#e0a21b]')} style={{ width: `${egg.odds[r]}%` }} />
                    </div>
                    <span className="tabular w-9 text-right text-muted">{egg.odds[r]}%</span>
                    <span className="tabular w-10 text-right text-muted">×{RARITY_INFO[r].multiplier}</span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5" aria-label="Pets it can hatch">
                {RARITIES.flatMap((r) => EGG_SPECIES[k][r].map((sp) => ({ sp, r }))).map(({ sp, r }) => {
                  const have = owned.has(sp.id)
                  return (
                    <span key={sp.id} title={have ? `${RARITY_INFO[r].name} ${sp.name}` : `${RARITY_INFO[r].name} · not hatched yet`} className="grid size-9 place-items-center rounded-lg bg-surface-2">
                      <span className={cx(!have && 'opacity-35 brightness-0 dark:invert')}>
                        <PetArt species={sp.id} size={28} />
                      </span>
                    </span>
                  )
                })}
              </div>
              <Button variant="primary" className="justify-center" disabled={short} loading={busy === k} onClick={() => void buy(k)}>
                Buy for <Coin /> {egg.price}
              </Button>
              {short && <p className="-mt-2 text-center text-[0.8rem] text-muted">{egg.price - st.coins} more coins to go</p>}
            </Card>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Achievements

function Achievements({ st }: { st: ProfileState }) {
  const when = new Map(st.achievements.map((a) => [a.id, a.at]))
  const list = shownAchievements(when).sort((a, b) => Number(when.has(b.id)) - Number(when.has(a.id)))
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted">
        {st.achievements.length} of {list.length} earned. Each one pays coins.
      </p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
        {list.map((a) => {
          const at = when.get(a.id)
          const [have, need] = a.progress(st.stats)
          return (
            <div key={a.id} className={cx('flex gap-3 rounded-xl border p-4', at ? 'border-[color-mix(in_oklab,var(--good)_35%,transparent)] bg-good-soft/40' : 'border-line bg-surface')}>
              <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl text-[1.4rem]', at ? 'bg-surface' : 'bg-surface-2 grayscale opacity-60')}>{a.emoji}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold">{a.name}</span>
                  <span className="tabular flex shrink-0 items-center gap-1 text-[0.8rem] font-semibold text-[#b7791f] dark:text-[#f5c451]">
                    <Coin className="size-3.5" /> {a.coins}
                  </span>
                </div>
                <div className="text-[0.84rem] text-muted">{a.description}</div>
                {at ? (
                  <div className="mt-1.5 flex items-center gap-1 text-[0.78rem] font-medium text-good">
                    <Check className="size-3.5" /> {ago(at)}
                  </div>
                ) : need > 1 ? (
                  <div className="mt-2 flex items-center gap-2">
                    <ProgressBar value={have / need} className="flex-1" />
                    <span className="tabular text-[0.76rem] text-muted">
                      {n(have)}/{n(need)}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Leaderboards

function LeaderboardTab({ st }: { st: ProfileState }) {
  const [board, setBoard] = useState<Leaderboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [period, setPeriod] = useState<'weekly' | 'all'>('weekly')
  // Whose profile is open (clicked on the board).
  const [open, setOpen] = useState<string | null>(null)
  const go = useStore((s) => s.go)
  const load = async () => {
    setError(null)
    try {
      const b = await api.profile.leaderboard()
      setBoard(b)
      // A bonus for topping last week arrives as a reward of its own (with its toast).
      void refreshProfile()
    } catch (e) {
      setError(errorText(e))
    }
  }
  useEffect(() => void load(), [])

  if (error)
    return (
      <Empty icon={<Trophy className="size-8" />} title="The leaderboards aren’t available">
        <p>{error}</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button onClick={() => void load()}>Try again</Button>
          {/connect/i.test(error) && (
            <Button variant="primary" onClick={() => go({ name: 'market' })}>
              Open the marketplace
            </Button>
          )}
        </div>
      </Empty>
    )
  if (!board)
    return (
      <div className="grid place-items-center py-16">
        <Spinner className="size-6 text-muted" />
      </div>
    )
  const people = period === 'weekly' ? board.weekly : board.all
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'weekly', label: 'This week' },
            { value: 'all', label: 'All time' }
          ]}
        />
        <span className="text-[0.84rem] text-muted">
          {period === 'weekly' ? `Experience earned since Monday (${board.week}). Whoever’s top on Sunday night gets ${COINS.weeklyWin} coins.` : 'Total experience.'}
        </span>
      </div>
      {board.lastWeek && board.lastWeek.winners.length > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-[color-mix(in_oklab,#e0a21b_40%,transparent)] bg-[color-mix(in_oklab,#e0a21b_10%,var(--surface))] px-4 py-3 text-[0.9rem]">
          <Crown className="size-5 shrink-0 text-[#e0a21b]" />
          <span>
            Last week’s champion{board.lastWeek.winners.length > 1 ? 's' : ''}: <b>{board.lastWeek.winners.join(', ')}</b>
          </span>
        </div>
      )}
      {!st.prefs.leaderboard && (
        <p className="rounded-lg bg-surface-2 px-4 py-2.5 text-[0.86rem] text-muted">
          You’re hidden from the leaderboards, so others don’t see you.{' '}
          <button className="text-accent hover:underline" onClick={() => void savePrefs({ leaderboard: true }).then(() => load())}>
            Show me
          </button>
        </p>
      )}
      {people.length ? (
        <ol className="flex flex-col gap-2">
          {people.map((p, i) => (
            <Row key={p.name} p={p} rank={i + 1} score={period === 'weekly' ? p.weekXp : p.xp} onOpen={() => setOpen(p.name)} />
          ))}
        </ol>
      ) : (
        <Empty icon={<Sparkles className="size-8" />} title={period === 'weekly' ? 'Nobody’s earned anything this week yet' : 'Nobody here yet'}>
          Finish a topic to get on the board.
        </Empty>
      )}
      <PlayerProfileModal name={open} onClose={() => setOpen(null)} />
    </div>
  )
}

const MEDAL = ['🥇', '🥈', '🥉']

function Row({ p, rank, score, onOpen }: { p: LeaderboardPerson; rank: number; score: number; onOpen: () => void }) {
  const sp = p.pet ? speciesOf(p.pet.species) : undefined
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        title={`See ${p.me ? 'your' : `${p.name}’s`} profile`}
        className={cx(
          'relative flex w-full items-center gap-3 overflow-hidden rounded-xl border bg-surface py-2.5 pr-4 pl-3 text-left transition-[border-color,transform] duration-200 hover:border-[color-mix(in_oklab,var(--ink)_25%,transparent)] active:scale-[0.995]',
          p.me ? 'border-accent ring-1 ring-accent/30 hover:border-accent' : 'border-line'
        )}
      >
      <Banner id={p.banner} className="pointer-events-none absolute inset-y-0 left-0 w-28 opacity-80 [mask-image:linear-gradient(90deg,#000_30%,transparent)]" />
      <span className="tabular relative w-8 shrink-0 text-center text-[1rem] font-bold">{rank <= 3 ? MEDAL[rank - 1] : rank}</span>
      <Avatar value={p.picture ?? p.avatar} size={38} className="relative ring-2 ring-surface" />
      <div className="relative min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-bold">
            <StyledName name={p.name} style={p.nameStyle} />
          </span>
          {p.me && <span className="rounded bg-accent-soft px-1.5 text-[0.7rem] font-semibold text-accent">You</span>}
          {sp && p.pet && (
            <span title={`${RARITY_INFO[p.pet.rarity].name} ${sp.name.toLowerCase()}`}>
              <PetArt species={p.pet.species} size={22} rarity={p.pet.rarity} />
            </span>
          )}
        </div>
        <div className="text-[0.78rem] text-muted">Level {p.level}</div>
      </div>
      <span className="tabular relative shrink-0 text-[0.95rem] font-semibold">{n(score)} XP</span>
      </button>
    </li>
  )
}
