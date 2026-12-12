import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CRAM_COIN_PAPERS_PER_DAY, CARD_XP, CARD_BATCH, CARD_COINS, CARD_COINS_DAILY_MAX, testCoins, testXp, ACHIEVEMENTS, EGG_SPECIES, shownAchievements, HATCH_REVIEWS, RARITIES, RARITY_INFO, SPECIES, XP, COINS, eggOfSpecies, hatch, levelCoins, levelOf, publicBanner, weekKey, weekStart, xpForLevel } from '@shared/profile'

let dir: string
let profile: typeof import('../../src/main/services/profile')
let course: typeof import('../../src/main/services/course')
let repo: typeof import('../../src/main/db/repo')
let db: typeof import('../../src/main/db')

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sw-profile-'))
  process.env.STUDYWISE_DATA_DIR = dir
  db = await import('../../src/main/db')
  db.openDb(join(dir, 't.db'))
  repo = await import('../../src/main/db/repo')
  course = await import('../../src/main/services/course')
  profile = await import('../../src/main/services/profile')
})
afterAll(() => {
  db.closeDb()
  rmSync(dir, { recursive: true, force: true })
})

const at = '2026-01-01T00:00:00.000Z'
function addWeek(weekId: string, topicIds: string[]): void {
  const d = db.getDb()
  d.prepare("INSERT OR IGNORE INTO courses (id, name, created_at, updated_at) VALUES ('c1', 'Physics', ?, ?)").run(at, at)
  d.prepare('INSERT INTO weeks (id, course_id, position, label, created_at) VALUES (?, ?, 0, ?, ?)').run(weekId, 'c1', `Week ${weekId}`, at)
  topicIds.forEach((t, i) => d.prepare("INSERT INTO topics (id, course_id, week_id, key, position, plan, status, updated_at) VALUES (?, 'c1', ?, ?, ?, ?, 'ready', ?)").run(t, weekId, t, i, JSON.stringify({ title: `Topic ${t}` }), at))
}
const finish = (topicId: string) => course.saveProgress(topicId, { section: 1, done: true, answered: 0, correct: 0, checkScore: null, checkTotal: null, lastStudied: null })
function review(n: number): void {
  const deck = repo.createDeck({ name: `d${Math.random()}` })
  const cards = repo.createCards(Array.from({ length: n }, (_, i) => ({ deck_id: deck.id, front: `q${i}`, back: `a${i}` })) as never)
  for (const c of cards) repo.applyReview(c.id, 3, 'flashcard')
}

describe('a course’s mock test', () => {
  it('pays 15–60: the score coins only on a first go, in full only for a test of 20+ marks', () => {
    expect(testCoins('course', 0, 20)).toBe(15)
    expect(testCoins('course', 20, 20)).toBe(60)
    expect(testCoins('course', 30, 30)).toBe(60)
    expect(testCoins('course', 10, 20)).toBe(38)
    // A tiny test pays little more than the base.
    expect(testCoins('course', 4, 4)).toBe(24)
    // A retake has answers you've seen: just the base.
    expect(testCoins('course', 20, 20, { retake: true })).toBe(15)
  })
})

describe('levels and weeks', () => {
  it('each level takes 25 XP more than the last', () => {
    expect(xpForLevel(1)).toBe(0)
    expect(xpForLevel(2)).toBe(100)
    expect(xpForLevel(3)).toBe(225)
    expect(levelOf(99)).toEqual({ level: 1, into: 99, need: 100 })
    expect(levelOf(100)).toEqual({ level: 2, into: 0, need: 125 })
    expect(levelOf(230).level).toBe(3)
  })
  it('names ISO weeks the way the server does', () => {
    expect(weekKey(new Date('2026-12-03T10:00:00Z'))).toBe('2026-W49')
    expect(weekKey(new Date('2027-01-01T10:00:00Z'))).toBe('2026-W53')
    expect(weekKey(new Date('2026-01-01T00:00:00Z'))).toBe('2026-W01')
    expect(weekStart(new Date('2026-12-03T10:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z')
    expect(weekStart(new Date('2026-11-29T23:00:00Z')).toISOString()).toBe('2026-11-23T00:00:00.000Z')
  })
  it('hatches an egg into the same pet every time, roughly at its odds', () => {
    expect(hatch('egg-1', 'basic')).toEqual(hatch('egg-1', 'basic'))
    const tally = { common: 0, rare: 0, epic: 0, legendary: 0, mythical: 0 }
    for (let i = 0; i < 4000; i++) tally[hatch(`e${i}`, 'basic').rarity]++
    expect(tally.common / 4000).toBeGreaterThan(0.55)
    expect(tally.common / 4000).toBeLessThan(0.69)
    expect(tally.legendary).toBeGreaterThan(40)
    const golden = { common: 0, rare: 0, epic: 0, legendary: 0, mythical: 0 }
    for (let i = 0; i < 4000; i++) golden[hatch(`e${i}`, 'golden').rarity]++
    expect(golden.legendary).toBeGreaterThan(tally.legendary)
  })
  it('hatches ocean and woodland eggs into their own pets, and an egg kind it doesn’t know as a plain egg', () => {
    for (const kind of ['ocean', 'woodland'] as const) {
      const own = new Set(RARITIES.flatMap((r) => EGG_SPECIES[kind][r].map((x) => x.id)))
      for (let i = 0; i < 300; i++) {
        const h = hatch(`${kind}${i}`, kind)
        if (h.rarity !== 'mythical') expect(own.has(h.species)).toBe(true)
        if (h.rarity !== 'mythical') expect(eggOfSpecies(h.species)).toBe(kind)
      }
    }
    expect(hatch('x1', 'from-the-future')).toEqual(hatch('x1', 'basic'))
    // Every species is in the collection once.
    const all = Object.values(SPECIES).flat().map((x) => x.id)
    expect(new Set(all).size).toBe(all.length)
    expect(all).toContain('narwhal')
  })
  it('gives the egg achievements for a pet from that egg', () => {
    const deep = ACHIEVEMENTS.find((a) => a.id === 'ocean_pet')!
    const base = { topics: 0, weeks: 0, decks: 0, reviews: 0, bestStreak: 0, level: 1, pets: 1, rarities: [], weeklyWins: 0, coinsSpent: 0, shares: 0, downloads: 0, customised: false, nightOwl: false, earlyBird: false }
    expect(deep.progress({ ...base, species: ['cat'] })).toEqual([0, 1])
    expect(deep.progress({ ...base, species: ['crab'] })).toEqual([1, 1])
    // Stats from an older version have no species list.
    expect(deep.progress(base)).toEqual([0, 1])
  })
  it('keeps the hidden achievements out of the list until they are earned', () => {
    const base = { topics: 0, weeks: 0, decks: 0, reviews: 0, bestStreak: 0, level: 1, pets: 1, rarities: [], weeklyWins: 0, coinsSpent: 0, shares: 0, downloads: 0, customised: false, nightOwl: false, earlyBird: false }
    const cow = ACHIEVEMENTS.find((a) => a.id === 'holy_cow')!
    expect(cow.progress({ ...base, rarities: ['legendary'] })).toEqual([0, 1])
    expect(cow.progress({ ...base, rarities: ['common', 'mythical'] })).toEqual([1, 1])
    const shown = shownAchievements(new Set())
    expect(shown.some((a) => a.hidden)).toBe(false)
    expect(shown.length).toBe(ACHIEVEMENTS.length - ACHIEVEMENTS.filter((a) => a.hidden).length)
    expect(shownAchievements(new Set(['holy_cow'])).map((a) => a.id)).toContain('holy_cow')
  })
  it('very rarely hatches the unlisted one, from either egg', () => {
    let found = 0
    let first = ''
    for (let i = 0; i < 40_000; i++) {
      const h = hatch(`m${i}`, i % 2 ? 'golden' : 'basic')
      if (h.rarity === 'mythical') {
        found++
        first ||= h.species
      }
    }
    // About 1 in 1000.
    expect(found).toBeGreaterThan(15)
    expect(found).toBeLessThan(80)
    expect(first).toBe('holycow')
    expect(RARITIES).not.toContain('mythical')
  })
})

describe('earning', () => {
  it('logs in once a day, and catches up quietly the first time', () => {
    addWeek('w0', ['old'])
    // Finished before profiles: saved without the reward, as an older version would have.
    db.getDb().prepare("UPDATE topics SET progress = ? WHERE id = 'old'").run(JSON.stringify({ done: true }))
    const first = profile.checkIn()
    expect(first.caughtUp?.xp).toBe(XP.topic + XP.week)
    expect(first.gains.find((g) => g.kind === 'login')?.streak).toBe(1)
    // A caught-up topic with no study date doesn't count towards this week's leaderboard.
    expect(profile.getState().weekXp).toBe(0)
    const again = profile.checkIn()
    expect(again.caughtUp).toBeNull()
    expect(again.gains.some((g) => g.kind === 'login')).toBe(false)
  })
  it('pays for finding the secret on Home once', () => {
    expect(profile.found().map((g) => g.achievement)).toEqual(['cheat_code'])
    expect(profile.found()).toEqual([])
    expect(profile.getState().achievements.map((a) => a.id)).toContain('cheat_code')
  })

  it('dates caught-up topics by when they were studied, so this week’s count this week', () => {
    const d = db.getDb()
    addWeek('wr', ['recent', 'ancient'])
    const progress = (at: string) => JSON.stringify({ done: true, lastStudied: at })
    const thisWeek = new Date(Math.max(weekStart(new Date()).getTime(), Date.now() - 3600_000)).toISOString()
    d.prepare("UPDATE topics SET progress = ? WHERE id = 'recent'").run(progress(thisWeek))
    d.prepare("UPDATE topics SET progress = ? WHERE id = 'ancient'").run(progress('2025-03-01T10:00:00.000Z'))
    // As a version that dated every caught-up reward 2000-01-01 left them.
    for (const [id, kind, xp] of [['topic:recent', 'topic', XP.topic], ['topic:ancient', 'topic', XP.topic], ['week:wr', 'week', XP.week]] as const)
      d.prepare("INSERT INTO profile_events (id, kind, label, xp, coins, at) VALUES (?, ?, '', ?, 0, '2000-01-01T00:00:00.000Z')").run(id, kind, xp)
    const before = profile.getState().weekXp
    profile.checkIn()
    const at = (id: string) => (d.prepare('SELECT at FROM profile_events WHERE id = ?').get(id) as { at: string }).at
    expect(at('topic:recent')).toBe(thisWeek)
    expect(at('topic:ancient')).toBe('2025-03-01T10:00:00.000Z')
    expect(at('week:wr')).toBe(thisWeek)
    expect(profile.getState().weekXp).toBe(before + XP.topic + XP.week)
  })

  it('pays for a topic once, and for a week when every topic is done', () => {
    addWeek('w1', ['t1', 't2'])
    const before = profile.getState()
    finish('t1')
    let s = profile.getState()
    expect(s.xp).toBe(before.xp + XP.topic)
    finish('t1')
    expect(profile.getState().xp).toBe(s.xp)
    finish('t2')
    s = profile.getState()
    expect(s.xp).toBe(before.xp + 2 * XP.topic + XP.week)
    expect(s.recent.some((e) => e.id === 'week:w1' && e.coins === COINS.week)).toBe(true)
    expect(s.weekXp).toBe(before.weekXp + 2 * XP.topic + XP.week)
    // Level ups pay coins.
    expect(s.level).toBeGreaterThanOrEqual(3)
    expect(s.recent.find((e) => e.id === 'level:2')?.coins).toBe(levelCoins(2))
    expect(s.achievements.map((a) => a.id)).toEqual(expect.arrayContaining(['first_topic', 'first_week']))
  })

  it('pays for a deck review of enough cards, once a day per deck', () => {
    expect(profile.deckDone('deck:a', 'A', 14).gains).toEqual([])
    const g = profile.deckDone('deck:a', 'A', 20).gains
    expect(g[0]).toMatchObject({ kind: 'deck', xp: XP.deck, coins: COINS.deck })
    expect(profile.deckDone('deck:a', 'A', 20).gains).toEqual([])
    expect(profile.deckDone('deck:b', 'B', 20).gains.length).toBeGreaterThan(0)
  })
})

describe('eggs and pets', () => {
  it('needs the coins, then hatches after enough reviews and multiplies coins', () => {
    const d = db.getDb()
    const coins = profile.getState().coins
    if (coins > 10) d.prepare("INSERT INTO profile_events (id, kind, xp, coins, at) VALUES ('test:drain', 'buy', 0, ?, ?)").run(-(coins - 10), at)
    expect(() => profile.buyEgg('basic')).toThrow(/costs/)
    d.prepare("INSERT INTO profile_events (id, kind, xp, coins, at) VALUES ('test:gift', 'level', 0, 1000, ?)").run(at)
    let s = profile.buyEgg('basic')
    s = profile.buyEgg('golden')
    expect(s.eggs).toHaveLength(2)
    expect(s.eggs[0].started_at).not.toBeNull()
    expect(s.eggs[1].started_at).toBeNull()
    review(HATCH_REVIEWS - 1)
    expect(profile.getState().pets).toHaveLength(0)
    expect(profile.getState().eggs[0].progress).toBe(HATCH_REVIEWS - 1)
    review(1)
    s = profile.getState()
    expect(s.pets).toHaveLength(1)
    expect(s.eggs).toHaveLength(1)
    expect(s.eggs[0].started_at).not.toBeNull()
    expect(s.prefs.activePet).toBe(s.pets[0].id)
    const mult = RARITY_INFO[s.pets[0].rarity].multiplier
    expect(s.multiplier).toBe(mult)
    const g = profile.deckDone('deck:c', 'C', 20).gains
    expect(g[0].coins).toBe(Math.round(COINS.deck * mult))
  })
})

describe('prefs', () => {
  it('only lets you wear what you’ve unlocked', () => {
    expect(() => profile.setPrefs({ banner: 'prism' })).toThrow(/level 40/)
    expect(() => profile.setPrefs({ banner: 'champion' })).toThrow(/achievement/)
    expect(profile.setPrefs({ banner: 'dawn' }).prefs.banner).toBe('dawn')
    expect(() => profile.setPrefs({ avatar: 'pet:nope' })).toThrow()
    expect(() => profile.setPrefs({ avatar: 'https://example.com/x.png' })).toThrow()
    const s = profile.setPrefs({ avatar: 'fox' })
    expect(s.achievements.map((a) => a.id)).toContain('make_it_yours')
  })

  it('lets you wear a banner you uploaded at any level, and only your own', () => {
    const mine = 'studywise-file://attachments/0f3c2a9e-banner.jpg'
    expect(profile.setPrefs({ banner: mine }).prefs.banner).toBe(mine)
    expect(() => profile.setPrefs({ banner: 'https://example.com/x.png' })).toThrow(/no banner/)
    expect(() => profile.setPrefs({ banner: 'studywise-file://courses/c1/figures/x.png' })).toThrow(/no banner/)
    expect(() => profile.setPrefs({ banner: 'studywise-file://attachments/../secret' })).toThrow(/no banner/)
    // Back to a built-in one.
    expect(profile.setPrefs({ banner: 'plain' }).prefs.banner).toBe('plain')
  })

  it('shows the leaderboard Plain for an uploaded banner (the server only knows the built-in ones)', () => {
    expect(publicBanner('dawn')).toBe('dawn')
    expect(publicBanner('studywise-file://attachments/b.jpg')).toBe('plain')
    expect(publicBanner('made-up')).toBe('plain')
  })

  it('earns nothing while rewards are off', () => {
    addWeek('w2', ['t3'])
    profile.setPrefs({ enabled: false })
    const xp = profile.getState().xp
    finish('t3')
    expect(profile.deckDone('deck:z', 'Z', 20).gains).toEqual([])
    expect(profile.getState().xp).toBe(xp)
    // Turning them back on catches up on topics finished meanwhile.
    profile.setPrefs({ enabled: true })
    expect(profile.getState().xp).toBe(xp + XP.topic + XP.week)
  })
})

describe('sharing', () => {
  it('pays once for each week you share, and for each new time it’s added', () => {
    addWeek('ws1', ['s1'])
    const coins = profile.getState().coins
    const g = profile.weekShared('ws1')
    expect(g[0]).toMatchObject({ kind: 'share', xp: XP.share })
    expect(g.some((x) => x.achievement === 'first_share')).toBe(true)
    // Updating the same week doesn't pay again.
    expect(profile.weekShared('ws1')).toEqual([])
    const mult = profile.getState().multiplier
    // (Plus a level's coins, if the share's experience reached one.)
    const levels = g.filter((x) => x.kind === 'level').reduce((n, x) => n + x.coins, 0)
    expect(profile.getState().coins).toBe(coins + Math.round(COINS.share * mult) + 30 + levels)
    // Downloads: only the new ones are paid, each time.
    const before = profile.getState().coins
    const d1 = profile.payDownloads([{ id: 'r1', label: 'Week 1', course: 'Physics', downloads: 3 }])
    expect(d1[0]).toMatchObject({ kind: 'download', coins: Math.round(3 * COINS.download * mult) })
    expect(profile.payDownloads([{ id: 'r1', label: 'Week 1', course: 'Physics', downloads: 3 }])).toEqual([])
    const d2 = profile.payDownloads([{ id: 'r1', label: 'Week 1', course: 'Physics', downloads: 10 }])
    expect(d2[0].coins).toBe(Math.round(7 * COINS.download * mult))
    expect(d2.some((x) => x.achievement === 'downloads_10')).toBe(true)
    expect(profile.getState().stats.downloads).toBe(10)
    expect(profile.getState().coins).toBeGreaterThan(before)
  })

  it('catches up on weeks shared before profiles, undated', () => {
    addWeek('ws2', ['s2'])
    repo.setSetting('market.published', { ws2: 'remote-2' })
    profile.checkIn()
    const e = db.getDb().prepare("SELECT at, xp FROM profile_events WHERE id = 'share:ws2'").get() as { at: string; xp: number }
    expect(e).toEqual({ at: '2000-01-01T00:00:00.000Z', xp: XP.share })
    expect(profile.getStats().xpBySource.share).toBe(2 * XP.share)
  })
})

describe('stats', () => {
  it('buckets the last 12 weeks and adds up where XP and coins came from', () => {
    const d = db.getDb()
    const now = new Date()
    const ws = weekStart(now).getTime()
    const at = (ms: number) => new Date(ms).toISOString()
    d.prepare("INSERT INTO profile_events (id, kind, label, xp, coins, at) VALUES ('stat:a', 'topic', '', 40, 0, ?)").run(at(ws - 7 * 86_400_000 + 3600_000))
    d.prepare("INSERT INTO profile_events (id, kind, label, xp, coins, at) VALUES ('stat:old', 'topic', '', 999, 0, ?)").run(at(ws - 20 * 7 * 86_400_000))
    profile.checkIn() // pays the levels that XP reached
    const before = profile.getStats(now)
    expect(before.weeks).toHaveLength(12)
    expect(before.weeks[11].start).toBe(at(ws))
    expect(before.weeks[11].week).toBe(weekKey(now))
    // Last week has the 40 (and the 20-weeks-ago one is outside the chart).
    expect(before.weeks[10].xp).toBeGreaterThanOrEqual(40)
    expect(before.weeks.reduce((a, w) => a + w.xp, 0)).toBeLessThan(profile.getState().xp)
    const st = profile.getState()
    expect(before.xpBySource.topic + before.xpBySource.week + before.xpBySource.deck + before.xpBySource.share).toBe(st.xp)
    const earned = Object.values(before.coinsBySource).reduce((a, b) => a + b, 0)
    expect(earned - before.coinsSpent).toBe(st.coins)
    expect(before.levels[0].level).toBe(st.level)
    expect(before.bestWeek?.xp).toBeGreaterThanOrEqual(before.weeks[11].xp)
    expect(before.daysActive).toBeGreaterThan(0)
  })
})

describe('cards and mock tests', () => {
  const cardCoins = () => (db.getDb().prepare("SELECT COUNT(*) n, SUM(coins) c FROM profile_events WHERE kind = 'cards'").get() as { n: number; c: number | null })
  it('pays for every batch of cards rated today, once each, up to the daily cap', () => {
    const d = db.getDb()
    d.prepare("DELETE FROM profile_events WHERE kind = 'cards'").run()
    const midnight = new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
    const already = (d.prepare('SELECT COUNT(*) n FROM review_log WHERE at >= ?').get(midnight) as { n: number }).n
    review(CARD_BATCH * 2 - (already % CARD_BATCH))
    const batches = Math.floor(Math.min(already + CARD_BATCH * 2 - (already % CARD_BATCH), CARD_COINS_DAILY_MAX) / CARD_BATCH)
    expect(cardCoins().n).toBe(batches)
    // Multiplied by the pet that's out (hatched above).
    expect(cardCoins().c).toBe(batches * Math.round(CARD_COINS * profile.getState().multiplier))
    review(CARD_COINS_DAILY_MAX)
    expect(cardCoins().n).toBe(CARD_COINS_DAILY_MAX / CARD_BATCH)
    // Recent activity shows the day as one row.
    const rows = profile.getState().recent.filter((e) => e.kind === 'cards')
    expect(rows).toHaveLength(1)
    expect(rows[0].label).toBe('Flashcards')
  })
  it('gives experience when a card goes dark green, once a card a day', () => {
    const xp = () => (db.getDb().prepare("SELECT COALESCE(SUM(xp), 0) n FROM profile_events WHERE kind = 'learnt'").get() as { n: number }).n
    const before = xp()
    const deck = repo.createDeck({ name: 'learnt' })
    const [c] = repo.createCards([{ deck_id: deck.id, front: 'q', back: 'a' }] as never)
    repo.applyReview(c.id, 3, 'flashcard') // light green: nothing yet
    expect(xp()).toBe(before)
    repo.applyReview(c.id, 3, 'flashcard') // dark green
    expect(xp()).toBe(before + CARD_XP)
    repo.applyReview(c.id, 1, 'flashcard')
    repo.applyReview(c.id, 3, 'flashcard')
    repo.applyReview(c.id, 3, 'flashcard')
    repo.applyReview(c.id, 3, 'flashcard') // learnt again, same day: no more
    expect(xp()).toBe(before + CARD_XP)
    expect(profile.getStats().xpBySource.cards).toBe(before + CARD_XP)
  })
  it('pays for a mock test by score, once a day per test', () => {
    addWeek('wt', ['wt1'])
    const d = db.getDb()
    d.prepare('UPDATE weeks SET test = ? WHERE id = ?').run(JSON.stringify({ questions: [], last: null, best: null }), 'wt')
    course.saveWeekTestScore('wt', 8, 10)
    const e = d.prepare("SELECT coins, xp, label FROM profile_events WHERE id LIKE 'weektest:wt:%'").get() as { coins: number; xp: number; label: string }
    expect(e.coins).toBe(Math.round(testCoins('week', 8, 10) * profile.getState().multiplier))
    expect(e.xp).toBe(testXp('week', 8, 10))
    expect(e.label).toBe('Physics · Week wt test · 80%')
    course.saveWeekTestScore('wt', 10, 10)
    expect((d.prepare("SELECT COUNT(*) n FROM profile_events WHERE kind = 'test'").get() as { n: number }).n).toBe(1)
    expect(testCoins('week', 0, 10)).toBe(10)
    expect(testCoins('week', 10, 10)).toBe(40)
    expect(testCoins('course', 20, 20)).toBe(60)
    expect(testXp('week', 0, 10)).toBe(5)
    expect(testXp('course', 10, 10)).toBe(75)
  })
  it('pays for a cram paper by score, once a day per paper', async () => {
    const cram = await import('../../src/main/services/cram')
    const d = db.getDb()
    d.prepare("INSERT OR IGNORE INTO courses (id, name, created_at, updated_at) VALUES ('c1', 'Physics', ?, ?)").run(at, at)
    const q = { type: 'mcq', q: 'Why?', options: ['a', 'b', 'c', 'd'], answer: 0, hint: '', why: '' }
    const paper = (id: string) => ({ id, minutes: 30, answerMinutes: 21, day: null, questions: [q, q], written_at: at, result: null })
    d.prepare('UPDATE courses SET cram = ? WHERE id = ?').run(JSON.stringify({ setup: null, plan: null, papers: [paper('p1'), paper('p2')] }), 'c1')
    const result = (got: number) => ({ score: 0, total: 0, at, seconds: 60, answers: [{ got, of: 1, answer: 'a', feedback: '' }, { got: 1, of: 1, answer: 'a', feedback: '' }] })
    const xpBefore = profile.getStats().xpBySource.test
    cram.saveCramResult('c1', 'p1', result(0))
    const e = d.prepare("SELECT coins, xp, label FROM profile_events WHERE id LIKE 'cramtest:p1:%'").get() as { coins: number; xp: number; label: string }
    expect(e.label).toBe('Physics cram paper · 50%')
    expect(e.xp).toBe(testXp('cram', 1, 2))
    expect(e.coins).toBe(Math.round(testCoins('cram', 1, 2) * profile.getState().multiplier))
    // Taking it again today: no more. Another paper: paid.
    cram.saveCramResult('c1', 'p1', result(1))
    cram.saveCramResult('c1', 'p2', result(1))
    expect((d.prepare("SELECT COUNT(*) n FROM profile_events WHERE id LIKE 'cramtest:%'").get() as { n: number }).n).toBe(2)
    expect(profile.getStats().xpBySource.test).toBe(xpBefore + testXp('cram', 1, 2) + testXp('cram', 2, 2))
  })
  it('pays coins for only the first few cram papers a day, and experience for the rest', async () => {
    const cram = await import('../../src/main/services/cram')
    const d = db.getDb()
    d.prepare("INSERT OR IGNORE INTO courses (id, name, created_at, updated_at) VALUES ('c2', 'Maths', ?, ?)").run(at, at)
    const q = { type: 'mcq', q: 'Why?', options: ['a', 'b', 'c', 'd'], answer: 0, hint: '', why: '' }
    const ids = Array.from({ length: CRAM_COIN_PAPERS_PER_DAY + 2 }, (_, i) => `q${i}`)
    const paper = (id: string) => ({ id, minutes: 30, answerMinutes: 21, day: null, questions: [q], written_at: at, result: null })
    d.prepare('UPDATE courses SET cram = ? WHERE id = ?').run(JSON.stringify({ setup: null, plan: null, papers: ids.map(paper) }), 'c2')
    const result = { score: 0, total: 0, at, seconds: 60, answers: [{ got: 1, of: 1, answer: 'a', feedback: '' }] }
    // Papers already paid today (from the test before) count towards the day's.
    const before = (d.prepare("SELECT COUNT(*) n FROM profile_events WHERE id LIKE 'cramtest:%' AND coins > 0").get() as { n: number }).n
    for (const id of ids) cram.saveCramResult('c2', id, result)
    const rows = ids.map((id) => d.prepare('SELECT coins, xp FROM profile_events WHERE id LIKE ?').get(`cramtest:${id}:%`) as { coins: number; xp: number })
    const paid = rows.filter((r) => r.coins > 0).length
    expect(paid).toBe(Math.max(0, CRAM_COIN_PAPERS_PER_DAY - before))
    for (const r of rows) expect(r.xp).toBe(testXp('cram', 1, 1))
  })
})
