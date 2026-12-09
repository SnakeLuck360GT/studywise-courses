// Experience, levels, coins, eggs and pets, and achievements (see
// @shared/profile for the numbers). Runs on the desktop and on the phone.
//
// Everything you earn or spend is a row in profile_events whose id names the
// reason (topic:<id>, week:<id>, login:<day>, level:<n>, achievement:<id>…),
// so a reward is only ever paid once, even when two synced devices both see
// it. Totals are sums over those rows. Eggs and pets are rows in profile_items.

import { getDb, uid, now } from '../db'
import { getSetting, setSetting, onReview, type Rated } from '../db/repo'
import {
  ACHIEVEMENTS,
  AVATARS,
  BANNERS,
  CARD_BATCH,
  CARD_COINS,
  CARD_COINS_DAILY_MAX,
  CARD_XP,
  CARD_XP_DAILY_MAX,
  COINS,
  DECK_MIN_REVIEWS,
  DECK_REWARDS_PER_DAY,
  DEFAULT_PREFS,
  EGGS,
  HATCH_REVIEWS,
  NAME_STYLES,
  PROFILE_PREFS_SETTING,
  RARITY_INFO,
  XP,
  LEARN_MIN_ANSWERS,
  achievementDone,
  deckXp,
  learnXp,
  testXp,
  aOrAn,
  hatch,
  isUnlocked,
  isUploadedPicture,
  levelCoins,
  levelOf,
  loginCoins,
  speciesOf,
  testCoins,
  weekKey,
  weekStart,
  type Egg,
  type EggKind,
  type Pet,
  type ProfileEvent,
  type ProfileGain,
  type ProfilePrefs,
  type ProfileState,
  type ProfileStats,
  type ProfileStatsView,
  type Rarity
} from '@shared/profile'

/** Local-only: the first catch-up (topics and weeks finished before profiles existed) has run on this device. */
const CAUGHT_UP_SETTING = 'profile.caughtUp'

type Sink = (ev: { type: 'profile'; gains: ProfileGain[] }) => void
let sink: Sink | null = null
/** Where news of things earned goes: the window on the desktop, the page on the phone. */
export function setProfileSink(fn: Sink): void {
  sink = fn
}
function tell(gains: ProfileGain[]): ProfileGain[] {
  if (gains.length) sink?.({ type: 'profile', gains })
  return gains
}

const localDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const dayBefore = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------
// Prefs

export function getPrefs(): ProfilePrefs {
  const saved = getSetting<Partial<ProfilePrefs>>(PROFILE_PREFS_SETTING, {})
  return { ...DEFAULT_PREFS, ...saved }
}
function savePrefs(p: ProfilePrefs): void {
  setSetting(PROFILE_PREFS_SETTING, p)
}

// ---------------------------------------------------------------------------
// Reading

const sum = (sql: string, ...args: unknown[]) => ((getDb().prepare(sql).get(...args) as { n: number | null }).n ?? 0)

function totalXp(): number {
  return sum('SELECT SUM(xp) n FROM profile_events')
}
function coinBalance(): number {
  return sum('SELECT SUM(coins) n FROM profile_events')
}
/** XP earned between two times (ISO), for the weekly leaderboard. */
export function xpBetween(from: Date, to: Date): number {
  return sum('SELECT SUM(xp) n FROM profile_events WHERE at >= ? AND at < ?', from.toISOString(), to.toISOString())
}

interface ItemRow {
  id: string
  kind: 'egg' | 'pet'
  egg: EggKind
  species: string | null
  rarity: Rarity | null
  name: string
  started_at: string | null
  hatched_at: string | null
  created_at: string
}
const items = () => getDb().prepare('SELECT * FROM profile_items ORDER BY created_at, id').all() as ItemRow[]
const reviewsSince = (at: string) => sum('SELECT COUNT(*) n FROM review_log WHERE at >= ?', at)

function toPet(r: ItemRow): Pet {
  return { id: r.id, species: r.species ?? 'chick', rarity: r.rarity ?? 'common', name: r.name || speciesOf(r.species ?? '')?.name || 'Pet', hatched_at: r.hatched_at ?? r.created_at }
}

/** The days you logged in (local dates, oldest first). */
function loginDays(): string[] {
  return (getDb().prepare("SELECT id FROM profile_events WHERE kind = 'login' ORDER BY id").all() as { id: string }[]).map((r) => r.id.slice('login:'.length))
}
/** Today's run of days logged in (counting yesterday's if you haven't today), and the longest ever. */
function streaks(today = localDay(new Date())): { streak: number; best: number } {
  const days = new Set(loginDays())
  let best = 0
  for (const d of days) {
    if (days.has(dayBefore(d))) continue
    let n = 0
    let cur = d
    while (days.has(cur)) {
      n++
      const next = new Date(`${cur}T12:00:00Z`)
      next.setUTCDate(next.getUTCDate() + 1)
      cur = next.toISOString().slice(0, 10)
    }
    best = Math.max(best, n)
  }
  let streak = 0
  let cur = days.has(today) ? today : dayBefore(today)
  while (days.has(cur)) {
    streak++
    cur = dayBefore(cur)
  }
  return { streak, best }
}

const earnedIds = () => new Set((getDb().prepare("SELECT id FROM profile_events WHERE kind = 'achievement'").all() as { id: string }[]).map((r) => r.id.slice('achievement:'.length)))

/** One-off things just seen, for the achievements that remember them once earned. */
type Extra = { nightOwl?: boolean; earlyBird?: boolean; found?: boolean }

function stats(extra: Extra = {}): ProfileStats {
  const count = (kind: string) => sum('SELECT COUNT(*) n FROM profile_events WHERE kind = ?', kind)
  const earned = earnedIds()
  const pets = items().filter((r) => r.kind === 'pet')
  const p = getPrefs()
  return {
    topics: count('topic'),
    weeks: count('week'),
    decks: count('deck'),
    reviews: sum('SELECT COUNT(*) n FROM review_log'),
    bestStreak: streaks().best,
    level: levelOf(totalXp()).level,
    pets: pets.length,
    rarities: [...new Set(pets.map((r) => r.rarity ?? 'common'))],
    species: [...new Set(pets.map((r) => r.species ?? '').filter(Boolean))],
    weeklyWins: count('weekly'),
    coinsSpent: -sum("SELECT SUM(coins) n FROM profile_events WHERE kind = 'buy'"),
    shares: count('share'),
    downloads: [...paidDownloads().values()].reduce((a, b) => a + b, 0),
    customised: p.avatar !== DEFAULT_PREFS.avatar && p.banner !== DEFAULT_PREFS.banner,
    nightOwl: earned.has('night_owl') || !!extra.nightOwl,
    earlyBird: earned.has('early_bird') || !!extra.earlyBird,
    found: earned.has('cheat_code') || !!extra.found
  }
}

function multiplier(p = getPrefs()): number {
  if (!p.activePet) return 1
  const r = getDb().prepare("SELECT rarity FROM profile_items WHERE id = ? AND kind = 'pet'").get(p.activePet) as { rarity: Rarity } | undefined
  return r ? RARITY_INFO[r.rarity].multiplier : 1
}

/** Eggs in the order they'll hatch, with how far along the warming one is. */
function eggs(): Egg[] {
  // The warming one first: it hatches next even if another was bought in the same instant.
  return items()
    .filter((r) => r.kind === 'egg')
    .sort((a, b) => Number(!a.started_at) - Number(!b.started_at))
    .map((r) => ({ id: r.id, kind: r.egg, created_at: r.created_at, started_at: r.started_at, progress: r.started_at ? Math.min(HATCH_REVIEWS, reviewsSince(r.started_at)) : 0 }))
}

export function getState(): ProfileState {
  const prefs = getPrefs()
  const xp = totalXp()
  const lv = levelOf(xp)
  const t = new Date()
  const ws = weekStart(t)
  return {
    prefs,
    xp,
    level: lv.level,
    into: lv.into,
    need: lv.need,
    coins: coinBalance(),
    weekXp: xpBetween(ws, new Date(ws.getTime() + 7 * 86_400_000)),
    streak: streaks().streak,
    stats: stats(),
    achievements: (getDb().prepare("SELECT id, at FROM profile_events WHERE kind = 'achievement' ORDER BY at").all() as { id: string; at: string }[]).map((r) => ({ id: r.id.slice('achievement:'.length), at: r.at })),
    eggs: eggs(),
    pets: items()
      .filter((r) => r.kind === 'pet')
      .map(toPet),
    multiplier: multiplier(prefs),
    // A day's card coins (ten cards at a time) and experience (a card at a time) are one row for the day here.
    recent: getDb()
      .prepare(
        `SELECT id, kind, label, xp, coins, at FROM profile_events WHERE kind NOT IN ('cards', 'learnt')
         UNION ALL
         SELECT 'cards:' || day, 'cards', 'Flashcards', SUM(xp), SUM(coins), MAX(at)
           FROM (SELECT substr(id, instr(id, ':') + 1, 10) day, xp, coins, at FROM profile_events WHERE kind IN ('cards', 'learnt')) GROUP BY day
         ORDER BY at DESC LIMIT 40`
      )
      .all() as ProfileEvent[]
  }
}

// ---------------------------------------------------------------------------
// Earning

/**
 * Pays a reward once: nothing happens if a row with this id is there already.
 * `boost` multiplies the coins by your active pet's multiplier.
 */
function award(id: string, kind: ProfileEvent['kind'], label: string, xp: number, coins: number, boost: boolean, at = now()): ProfileGain | null {
  const c = boost && coins > 0 ? Math.round(coins * multiplier()) : coins
  const r = getDb().prepare('INSERT OR IGNORE INTO profile_events (id, kind, label, xp, coins, at) VALUES (?, ?, ?, ?, ?, ?)').run(id, kind, label, xp, c, at)
  return r.changes ? { kind, label, xp, coins: c } : null
}

/** Levels reached that haven't paid out yet. */
function levelUps(): ProfileGain[] {
  const { level } = levelOf(totalXp())
  const out: ProfileGain[] = []
  for (let l = 2; l <= level; l++) {
    const g = award(`level:${l}`, 'level', `Reached level ${l}`, 0, levelCoins(l), true)
    if (g) out.push({ ...g, level: l })
  }
  return out
}

function achievementsDue(extra: Extra = {}): ProfileGain[] {
  const s = stats(extra)
  const earned = earnedIds()
  const out: ProfileGain[] = []
  for (const a of ACHIEVEMENTS) {
    if (earned.has(a.id) || !achievementDone(a, s)) continue
    const g = award(`achievement:${a.id}`, 'achievement', a.name, 0, a.coins, false)
    if (g) out.push({ ...g, achievement: a.id })
  }
  return out
}

/** Hatches the warming egg once it has had its reviews, and starts the next one. */
function warmEggs(): ProfileGain[] {
  const d = getDb()
  const out: ProfileGain[] = []
  for (;;) {
    const list = items().filter((r) => r.kind === 'egg')
    if (!list.length) break
    const warming = list.find((r) => r.started_at)
    if (!warming) {
      d.prepare('UPDATE profile_items SET started_at = ? WHERE id = ?').run(now(), list[0].id)
      break
    }
    if (reviewsSince(warming.started_at!) < HATCH_REVIEWS) break
    const { rarity, species } = hatch(warming.id, warming.egg)
    const sp = speciesOf(species)!
    const at = now()
    d.prepare("UPDATE profile_items SET kind = 'pet', species = ?, rarity = ?, name = ?, hatched_at = ? WHERE id = ?").run(species, rarity, sp.name, at, warming.id)
    const next = list.find((r) => r.id !== warming.id)
    if (next) d.prepare('UPDATE profile_items SET started_at = ? WHERE id = ?').run(at, next.id)
    award(`hatch:${warming.id}`, 'hatch', `Hatched ${aOrAn(RARITY_INFO[rarity].name)} ${RARITY_INFO[rarity].name.toLowerCase()} ${sp.name.toLowerCase()}`, 0, 0, false, at)
    // Your first pet goes straight in the top bar (after that, you choose).
    const p = getPrefs()
    if (!p.activePet || !d.prepare("SELECT 1 FROM profile_items WHERE id = ? AND kind = 'pet'").get(p.activePet)) savePrefs({ ...p, activePet: warming.id })
    out.push({ kind: 'hatch', label: `Hatched ${aOrAn(RARITY_INFO[rarity].name)} ${RARITY_INFO[rarity].name.toLowerCase()} ${sp.name.toLowerCase()}`, xp: 0, coins: 0, egg: warming.egg, pet: toPet({ ...warming, kind: 'pet', species, rarity, name: sp.name, hatched_at: at }) })
    if (!next) break
  }
  return out
}

/** Levels, eggs and achievements after something changed. */
function settle(extra: Extra = {}): ProfileGain[] {
  return [...levelUps(), ...warmEggs(), ...achievementsDue(extra)]
}

interface TopicRow {
  id: string
  week_id: string
  plan: string
  progress: string
}
// A topic marked complete from its week (without going through it) doesn't pay.
const isDone = (t: TopicRow) => {
  try {
    const p = JSON.parse(t.progress || '{}')
    return !!p.done && !p.marked
  } catch {
    return false
  }
}
const topicTitle = (t: TopicRow) => {
  try {
    return String(JSON.parse(t.plan).title || 'a topic')
  } catch {
    return 'a topic'
  }
}

/** Rewards for finished topics, and for weeks with every topic finished. With weekIds, only those weeks. */
function topicRewards(weekIds?: string[]): ProfileGain[] {
  const d = getDb()
  const rows = (weekIds ? weekIds.flatMap((w) => d.prepare('SELECT id, week_id, plan, progress FROM topics WHERE week_id = ?').all(w)) : d.prepare('SELECT id, week_id, plan, progress FROM topics').all()) as TopicRow[]
  const byWeek = new Map<string, TopicRow[]>()
  for (const t of rows) byWeek.set(t.week_id, [...(byWeek.get(t.week_id) ?? []), t])
  const out: ProfileGain[] = []
  for (const t of rows) {
    if (!isDone(t)) continue
    const g = award(`topic:${t.id}`, 'topic', `Finished ${topicTitle(t)}`, XP.topic, 0, false)
    if (g) out.push(g)
  }
  for (const [weekId, topics] of byWeek) {
    if (!topics.length || !topics.every(isDone)) continue
    const w = d.prepare('SELECT w.label, c.name FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = ?').get(weekId) as { label: string; name: string } | undefined
    const g = award(`week:${weekId}`, 'week', `Completed ${w ? `${w.name} · ${w.label}` : 'a week'}`, XP.week, COINS.week, true)
    if (g) out.push(g)
  }
  return out
}

const on = () => getPrefs().enabled

/** A topic's progress was saved: pay for it (and its week) if it's now finished. */
export function topicProgressed(topicId: string): ProfileGain[] {
  if (!on()) return []
  const t = getDb().prepare('SELECT week_id FROM topics WHERE id = ?').get(topicId) as { week_id: string } | undefined
  if (!t) return []
  const gains = topicRewards([t.week_id])
  return tell(gains.length ? [...gains, ...settle()] : gains)
}

/**
 * Coins for the cards rated today: one payment for every CARD_BATCH, up to the
 * day's cap. Counted from the review log, so cards that came in from another
 * device count too, and a batch is never paid twice (its id is the day and number).
 */
function cardCoins(at: Date): ProfileGain[] {
  const today = localDay(at)
  const midnight = new Date(at.getFullYear(), at.getMonth(), at.getDate()).toISOString()
  const batches = Math.floor(Math.min(reviewsSince(midnight), CARD_COINS_DAILY_MAX) / CARD_BATCH)
  const paid = sum("SELECT COUNT(*) n FROM profile_events WHERE kind = 'cards' AND id LIKE ?", `cards:${today}:%`)
  const out: ProfileGain[] = []
  for (let k = paid + 1; k <= batches; k++) {
    const g = award(`cards:${today}:${k}`, 'cards', `${k * CARD_BATCH} cards today`, 0, CARD_COINS, true, at.toISOString())
    if (g) out.push(g)
  }
  return out
}

/** Experience for a card going dark green (learnt, or green on review): once a card a day, up to the day's cap. */
function cardXp(at: Date, rated: Rated): ProfileGain[] {
  if (rated.rating < 3 || !rated.learnt) return []
  const today = localDay(at)
  if (sum("SELECT COUNT(*) n FROM profile_events WHERE kind = 'learnt' AND id LIKE ?", `learnt:${today}:%`) >= CARD_XP_DAILY_MAX) return []
  const g = award(`learnt:${today}:${rated.cardId}`, 'learnt', 'Card learnt', CARD_XP, 0, false, at.toISOString())
  return g ? [g] : []
}

/** A card was rated: coins and experience for the cards, eggs warm up, and review achievements. */
function reviewed(at: Date, rated: Rated): void {
  if (!on()) return
  const h = at.getHours()
  tell([...cardCoins(at), ...cardXp(at, rated), ...settle({ nightOwl: h < 4, earlyBird: h >= 5 && h < 7 })])
}

const courseName = (id: string) => (getDb().prepare('SELECT name FROM courses WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? 'Course'

/**
 * Finished a mock test (a week's or a course's): experience that scales with
 * its size (see testXp) and coins, both more for a better score, once a day per
 * test. `id` is the week, or the course; `testId` tells a course's tests apart.
 */
export function testDone(kind: 'week' | 'course', id: string, score: number, total: number, size = total, testId?: string): ProfileGain[] {
  if (!on()) return []
  const pct = Math.round((score / Math.max(1, total)) * 100)
  const name = kind === 'week' ? weekName(id) : courseName(id)
  const g = award(`${kind}test:${testId ?? id}:${localDay(new Date())}`, 'test', `${name} test · ${pct}%`, testXp(size, score, total), testCoins(kind, score, total), true)
  return g ? tell([g, ...settle()]) : []
}

/** Finished a cram paper: paid like a course's test (it's as big as one), once a day per paper. */
export function cramDone(courseId: string, paperId: string, paperName: string, size: number, score: number, total: number): ProfileGain[] {
  if (!on()) return []
  const pct = Math.round((score / Math.max(1, total)) * 100)
  const g = award(`cram:${paperId}:${localDay(new Date())}`, 'test', `${courseName(courseId)} · ${paperName} · ${pct}%`, testXp(size, score, total), testCoins('course', score, total), true)
  return g ? tell([g, ...settle()]) : []
}

/** Took a topic's test (its check questions) again: experience for its size and score, once a day per topic. */
export function topicTestDone(topicId: string, score: number, total: number): ProfileGain[] {
  if (!on() || total < 1) return []
  const t = getDb().prepare('SELECT id, week_id, plan, progress FROM topics WHERE id = ?').get(topicId) as TopicRow | undefined
  if (!t) return []
  const pct = Math.round((score / Math.max(1, total)) * 100)
  const g = award(`topictest:${topicId}:${localDay(new Date())}`, 'test', `${topicTitle(t)} test · ${pct}%`, testXp(total, score, total), 0, false)
  return g ? tell([g, ...settle()]) : []
}
onReview(reviewed)

/** Found the secret on Home. */
export function found(): ProfileGain[] {
  if (!on()) return []
  return tell(settle({ found: true }))
}

/**
 * Steps of a coding walkthrough got right for the first time, and the whole
 * walkthrough once every step is. `key` names the walkthrough as written
 * (writing it again makes a new one); going through it again pays nothing more.
 */
export function walkDone(key: string, name: string, steps: { index: number; title: string }[], allDone: boolean): ProfileGain[] {
  if (!on()) return []
  const out = payWalk(key, name, steps, allDone)
  return out.length ? tell([...out, ...settle()]) : []
}

function payWalk(key: string, name: string, steps: { index: number; title: string }[], allDone: boolean, at = now()): ProfileGain[] {
  const out: ProfileGain[] = []
  for (const s of steps) {
    const g = award(`walkstep:${key}:${s.index}`, 'walk', `${name}: ${s.title}`, XP.walkStep, 0, false, at)
    if (g) out.push(g)
  }
  if (allDone) {
    const g = award(`walk:${key}`, 'walk', `Finished the ${name} walkthrough`, XP.walk, COINS.walk, true, at)
    if (g) out.push(g)
  }
  return out
}

/**
 * Steps of coding walkthroughs done before they earned experience (or on a
 * device with profiles off): paid now, undated, so they don't fill this
 * week's leaderboard. Safe on every launch: each is paid once.
 */
function walkRewards(): ProfileGain[] {
  const d = getDb()
  const read = (s: string | null) => {
    try {
      const w = JSON.parse(s ?? 'null') as { written_at?: string; steps?: { title?: string }[]; progress?: { done?: number[] } } | null
      return w?.steps?.length && w.progress?.done?.length ? w : null
    } catch {
      return null
    }
  }
  const out: ProfileGain[] = []
  const pay = (id: string, name: string, raw: string | null) => {
    const w = read(raw)
    if (!w) return
    const n = w.steps!.length
    const done = [...new Set(w.progress!.done!.filter((i) => Number.isInteger(i) && i >= 0 && i < n))]
    out.push(...payWalk(`${id}:${w.written_at ?? ''}`, name, done.map((i) => ({ index: i, title: String(w.steps![i].title ?? `Step ${i + 1}`) })), done.length === n, UNDATED))
  }
  for (const r of d.prepare('SELECT id, label, walkthrough FROM weeks WHERE walkthrough IS NOT NULL').all() as { id: string; label: string; walkthrough: string }[]) pay(r.id, r.label, r.walkthrough)
  for (const r of d.prepare('SELECT id, week_id, plan, progress, walkthrough FROM topics WHERE walkthrough IS NOT NULL').all() as (TopicRow & { walkthrough: string })[]) pay(r.id, topicTitle(r), r.walkthrough)
  return out
}

/** Got through a whole flashcard review. key names the deck (deck:<id>, course:<id>, picked). */
export function deckDone(key: string, name: string, cardsReviewed: number): { gains: ProfileGain[]; why?: string } {
  if (!on()) return { gains: [] }
  if (cardsReviewed < DECK_MIN_REVIEWS) return { gains: [], why: `Reviews of ${DECK_MIN_REVIEWS} cards or more earn experience.` }
  const today = localDay(new Date())
  if (deckRewardsToday(today) >= DECK_REWARDS_PER_DAY) return { gains: [], why: 'That’s all the deck rewards for today.' }
  // More cards, more experience (see deckXp).
  const g = award(`deck:${key}:${today}`, 'deck', `Reviewed ${name} (${cardsReviewed} cards)`, deckXp(cardsReviewed), COINS.deck, true)
  if (!g) return { gains: [], why: 'You’ve had today’s reward for this deck.' }
  return { gains: tell([g, ...settle()]) }
}

/** Deck reviews and Learn sessions paid today: they share DECK_REWARDS_PER_DAY. */
const deckRewardsToday = (today: string) => sum("SELECT COUNT(*) n FROM profile_events WHERE kind = 'deck' AND (id LIKE ? OR id LIKE ?)", `deck:%:${today}`, `learn:%:${today}`)

/** Finished a Learn session: experience for each question answered (more for right ones, see learnXp) and coins, once a day per deck. */
export function learnDone(deckId: string, answered: number, right: number): ProfileGain[] {
  if (!on() || answered < LEARN_MIN_ANSWERS) return []
  const today = localDay(new Date())
  if (deckRewardsToday(today) >= DECK_REWARDS_PER_DAY) return []
  const name = (getDb().prepare('SELECT name FROM decks WHERE id = ?').get(deckId) as { name: string } | undefined)?.name ?? 'a deck'
  const g = award(`learn:${deckId}:${today}`, 'deck', `Learnt from ${name} (${answered} questions)`, learnXp(answered, right), COINS.deck, true)
  return g ? tell([g, ...settle()]) : []
}

/** When a caught-up reward has no date yet: before any real one. */
const UNDATED = '2000-01-01T00:00:00.000Z'

/**
 * Gives caught-up rewards (topics and weeks finished before profiles existed)
 * the time you actually finished them: a topic's last study, a week's latest
 * topic. So a topic finished earlier this week counts towards this week's
 * leaderboard, and older ones go in their own weeks. Ones with no time stay
 * undated. Safe to run every launch: it only touches undated rewards.
 */
function datePastRewards(): void {
  const d = getDb()
  const undated = d.prepare("SELECT id, kind FROM profile_events WHERE at = ? AND kind IN ('topic', 'week')").all(UNDATED) as { id: string; kind: 'topic' | 'week' }[]
  if (!undated.length) return
  const studied = (t: TopicRow) => {
    try {
      const at = JSON.parse(t.progress || '{}').lastStudied
      return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null
    } catch {
      return null
    }
  }
  const set = d.prepare('UPDATE profile_events SET at = ? WHERE id = ?')
  d.transaction(() => {
    for (const e of undated) {
      const ref = e.id.slice(e.kind.length + 1)
      const rows = d.prepare(`SELECT id, week_id, plan, progress FROM topics WHERE ${e.kind === 'topic' ? 'id' : 'week_id'} = ?`).all(ref) as TopicRow[]
      const times = rows.map(studied).filter((x): x is string => !!x).sort()
      if (times.length) set.run(times[times.length - 1], e.id)
    }
  })()
}

/**
 * Opening the app: today's login coins, and anything owed. The first time on
 * a device it also catches up on topics and weeks finished before profiles
 * existed, quietly, and says how much that came to.
 */
export function checkIn(): { gains: ProfileGain[]; caughtUp: { xp: number; coins: number } | null } {
  if (!on()) return { gains: [], caughtUp: null }
  let caughtUp: { xp: number; coins: number } | null = null
  if (!getSetting<boolean>(CAUGHT_UP_SETTING, false)) {
    // Dated when you actually finished them (see datePastRewards), not now, so old work doesn't fill this week's leaderboard.
    const back = [...topicRewards(), ...shareRewards(), ...walkRewards()]
    getDb().prepare(`UPDATE profile_events SET at = '${UNDATED}' WHERE kind IN ('topic', 'week') AND at >= ?`).run(new Date(Date.now() - 60_000).toISOString())
    const more = settle()
    setSetting(CAUGHT_UP_SETTING, true)
    const all = [...back, ...more]
    if (all.length) caughtUp = { xp: all.reduce((n, g) => n + g.xp, 0), coins: all.reduce((n, g) => n + g.coins, 0) }
  }
  datePastRewards()
  const today = localDay(new Date())
  const { streak } = streaks(today)
  const run = loginDays().includes(dayBefore(today)) ? streak + 1 : 1
  const gains: ProfileGain[] = []
  const g = award(`login:${today}`, 'login', run > 1 ? `Day ${run} in a row` : 'Daily login', 0, loginCoins(run), true)
  if (g) gains.push({ ...g, streak: run })
  // Topics finished on another device and synced here, weeks shared before profiles existed, and walkthroughs done before they paid.
  gains.push(...topicRewards(), ...shareRewards(), ...walkRewards(), ...settle())
  return { gains: tell(gains), caughtUp }
}

/** The marketplace's record of which of your weeks are published: {localWeekId: remoteWeekId}. Synced. */
const PUBLISHED_SETTING = 'market.published'

function weekName(weekId: string): string {
  const w = getDb().prepare('SELECT w.label, c.name FROM weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = ?').get(weekId) as { label: string; name: string } | undefined
  return w ? `${w.name} · ${w.label}` : 'a week'
}

/** You published a week to the marketplace (once per week, however often it's updated). */
export function weekShared(weekId: string, at = now()): ProfileGain[] {
  if (!on()) return []
  const g = award(`share:${weekId}`, 'share', `Shared ${weekName(weekId)}`, XP.share, COINS.share, true, at)
  return g ? tell([g, ...settle()]) : []
}

/** Downloads already paid for, by marketplace week (rewards are download:<remoteWeekId>:<total so far>). */
function paidDownloads(): Map<string, number> {
  const paid = new Map<string, number>()
  for (const { id } of getDb().prepare("SELECT id FROM profile_events WHERE kind = 'download'").all() as { id: string }[]) {
    const [, week, total] = id.split(':')
    paid.set(week, Math.max(paid.get(week) ?? 0, Number(total) || 0))
  }
  return paid
}

/** How many times each of your shared weeks has been added (from the marketplace): coins for the new ones. */
export function payDownloads(weeks: { id: string; label: string; course: string; downloads: number }[]): ProfileGain[] {
  if (!on()) return []
  const paid = paidDownloads()
  const gains: ProfileGain[] = []
  for (const w of weeks) {
    const more = Math.max(0, Math.floor(w.downloads) - (paid.get(w.id) ?? 0))
    if (!more) continue
    const g = award(`download:${w.id}:${Math.floor(w.downloads)}`, 'download', `${more} ${more === 1 ? 'person' : 'people'} added ${w.course} · ${w.label}`, 0, more * COINS.download, true)
    if (g) gains.push(g)
  }
  return tell(gains.length ? [...gains, ...settle()] : gains)
}

/** Weeks shared before profiles existed: rewarded once, undated (so not this week's leaderboard). */
function shareRewards(): ProfileGain[] {
  const published = getSetting<Record<string, string>>(PUBLISHED_SETTING, {})
  const out: ProfileGain[] = []
  for (const weekId of Object.keys(published)) {
    if (!getDb().prepare('SELECT 1 FROM weeks WHERE id = ?').get(weekId)) continue
    const g = award(`share:${weekId}`, 'share', `Shared ${weekName(weekId)}`, XP.share, COINS.share, true, UNDATED)
    if (g) out.push(g)
  }
  return out
}

/** Topped last week's leaderboard. */
export function claimWeekly(week: string): number {
  if (!on()) return 0
  const g = award(`weekly:${week}`, 'weekly', '👑 Topped last week’s leaderboard', 0, COINS.weeklyWin, false)
  if (!g) return 0
  tell([g, ...settle()])
  return g.coins
}

// ---------------------------------------------------------------------------
// Spending and choosing

export function buyEgg(kind: EggKind): ProfileState {
  if (!on()) throw new Error('Rewards are turned off. Turn them on in your profile first.')
  const egg = EGGS[kind]
  if (coinBalance() < egg.price) throw new Error(`${aOrAn(egg.name) === 'an' ? 'An' : 'A'} ${egg.name.toLowerCase()} costs ${egg.price} coins.`)
  const d = getDb()
  const id = uid()
  const at = now()
  const warming = d.prepare("SELECT 1 FROM profile_items WHERE kind = 'egg' AND started_at IS NOT NULL").get()
  d.transaction(() => {
    d.prepare("INSERT INTO profile_items (id, kind, egg, name, started_at, created_at) VALUES (?, 'egg', ?, '', ?, ?)").run(id, kind, warming ? null : at, at)
    award(`buy:${id}`, 'buy', `Bought ${aOrAn(egg.name)} ${egg.name.toLowerCase()}`, 0, -egg.price, false, at)
  })()
  tell(settle())
  return getState()
}

export function renamePet(petId: string, name: string): ProfileState {
  const clean = name.trim().slice(0, 24)
  if (!clean) throw new Error('Give your pet a name.')
  const r = getDb().prepare("UPDATE profile_items SET name = ? WHERE id = ? AND kind = 'pet'").run(clean, petId)
  if (!r.changes) throw new Error('That pet isn’t yours.')
  return getState()
}

/** Change your picture, banner, name style, active pet, or turn rewards and the leaderboard on or off. */
export function setPrefs(patch: Partial<Omit<ProfilePrefs, 'marketName'>>): ProfileState {
  const cur = getPrefs()
  const next = { ...cur, ...patch }
  const s = stats()
  const earned = earnedIds()
  // A banner you uploaded is yours to wear at any level, like an uploaded picture.
  if (patch.banner !== undefined && !isUploadedPicture(patch.banner)) {
    const b = BANNERS.find((x) => x.id === patch.banner)
    if (!b) throw new Error('There’s no banner called that.')
    if (!isUnlocked(b, s.level, earned)) throw new Error(b.achievement ? 'Earn its achievement to unlock that banner.' : `That banner unlocks at level ${b.level}.`)
  }
  if (patch.nameStyle !== undefined) {
    const n = NAME_STYLES.find((x) => x.id === patch.nameStyle)
    if (!n) throw new Error('There’s no name style called that.')
    if (!isUnlocked(n, s.level, earned)) throw new Error(n.achievement ? 'Earn its achievement to unlock that style.' : `That style unlocks at level ${n.level}.`)
  }
  const ownsPet = (id: string) => !!getDb().prepare("SELECT 1 FROM profile_items WHERE id = ? AND kind = 'pet'").get(id)
  if (patch.avatar !== undefined) {
    const a = patch.avatar
    const ok = AVATARS.some((x) => x.id === a) || (a.startsWith('pet:') && ownsPet(a.slice(4))) || isUploadedPicture(a)
    if (!ok) throw new Error('That picture can’t be used.')
  }
  if (patch.activePet !== undefined && patch.activePet !== null && !ownsPet(patch.activePet)) throw new Error('That pet isn’t yours.')
  savePrefs(next)
  if (next.enabled) tell(next.enabled && !cur.enabled ? [...topicRewards(), ...shareRewards(), ...walkRewards(), ...settle()] : achievementsDue())
  return getState()
}

/** Your marketplace name, kept so the profile shows it when the server can't be reached. */
export function rememberName(name: string | null): void {
  const p = getPrefs()
  if (p.marketName !== name) savePrefs({ ...p, marketName: name })
}

/** Everything the Stats tab shows: the last 12 weeks, where XP and coins came from, records and level dates. */
export function getStats(now = new Date()): ProfileStatsView {
  const d = getDb()
  const WEEK = 7 * 86_400_000
  const thisWeek = weekStart(now).getTime()
  const starts = Array.from({ length: 12 }, (_, i) => thisWeek - (11 - i) * WEEK)
  const bucket = (ms: number) => {
    const i = Math.floor((ms - starts[0]) / WEEK)
    return i >= 0 && i < 12 ? i : -1
  }
  const weeks = starts.map((ms) => ({ week: weekKey(new Date(ms)), start: new Date(ms).toISOString(), xp: 0, reviews: 0, seconds: 0 }))
  const from = new Date(starts[0]).toISOString()
  for (const r of d.prepare('SELECT xp, at FROM profile_events WHERE at >= ? AND xp > 0').all(from) as { xp: number; at: string }[]) {
    const i = bucket(Date.parse(r.at))
    if (i >= 0) weeks[i].xp += r.xp
  }
  for (const r of d.prepare('SELECT at FROM review_log WHERE at >= ?').all(from) as { at: string }[]) {
    const i = bucket(Date.parse(r.at))
    if (i >= 0) weeks[i].reviews++
  }
  // Time studied is kept by local day: counted in the week its midday falls in.
  for (const r of d.prepare('SELECT day, SUM(seconds) s FROM study_time GROUP BY day').all() as { day: string; s: number }[]) {
    const i = bucket(Date.parse(`${r.day}T12:00:00Z`))
    if (i >= 0) weeks[i].seconds += r.s
  }

  const bySource = (kind: string, col: 'xp' | 'coins') => sum(`SELECT SUM(${col}) n FROM profile_events WHERE kind = ? AND ${col} > 0`, kind)

  // Records, from every dated reward (not the undated catch-up ones).
  const dated = d.prepare('SELECT xp, at FROM profile_events WHERE at > ? AND xp > 0').all(UNDATED) as { xp: number; at: string }[]
  const perWeek = new Map<string, number>()
  const perDay = new Map<string, number>()
  for (const r of dated) {
    const t = new Date(r.at)
    const ws = weekStart(t).toISOString()
    perWeek.set(ws, (perWeek.get(ws) ?? 0) + r.xp)
    perDay.set(localDay(t), (perDay.get(localDay(t)) ?? 0) + r.xp)
  }
  const top = (m: Map<string, number>) => [...m].reduce<[string, number] | null>((best, e) => (!best || e[1] > best[1] ? e : best), null)
  const bw = top(perWeek)
  const bd = top(perDay)

  const active = new Set<string>()
  for (const r of d.prepare('SELECT at FROM review_log').all() as { at: string }[]) active.add(localDay(new Date(r.at)))
  for (const r of d.prepare('SELECT day FROM study_time WHERE seconds >= 60').all() as { day: string }[]) active.add(r.day)
  for (const day of loginDays()) active.add(day)

  return {
    weeks,
    xpBySource: { topic: bySource('topic', 'xp'), week: bySource('week', 'xp'), deck: bySource('deck', 'xp'), cards: bySource('learnt', 'xp'), test: bySource('test', 'xp'), walk: bySource('walk', 'xp'), share: bySource('share', 'xp') },
    coinsBySource: {
      week: bySource('week', 'coins'),
      deck: bySource('deck', 'coins'),
      cards: bySource('cards', 'coins'),
      test: bySource('test', 'coins'),
      login: bySource('login', 'coins'),
      level: bySource('level', 'coins'),
      achievement: bySource('achievement', 'coins'),
      weekly: bySource('weekly', 'coins'),
      share: bySource('share', 'coins'),
      download: bySource('download', 'coins')
    },
    coinsSpent: -sum("SELECT SUM(coins) n FROM profile_events WHERE kind = 'buy'"),
    eggsBought: sum("SELECT COUNT(*) n FROM profile_events WHERE kind = 'buy'"),
    bestWeek: bw ? { week: weekKey(new Date(bw[0])), start: bw[0], xp: bw[1] } : null,
    bestDay: bd ? { day: bd[0], xp: bd[1] } : null,
    daysActive: active.size,
    levels: (d.prepare("SELECT id, at FROM profile_events WHERE kind = 'level' ORDER BY at DESC, id DESC").all() as { id: string; at: string }[])
      .map((r) => ({ level: Number(r.id.slice('level:'.length)), at: r.at }))
      .sort((a, b) => b.level - a.level),
    since: (d.prepare('SELECT MIN(at) n FROM profile_events WHERE at > ?').get(UNDATED) as { n: string | null }).n
  }
}
