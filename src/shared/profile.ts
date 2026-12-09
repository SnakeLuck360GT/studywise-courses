// Your profile: a picture, your marketplace name, experience and levels,
// coins, pets that hatch from eggs, achievements, and the cosmetics levels
// unlock. Everything here is pure (no database), so the desktop, the phone and
// the tests share it. The bookkeeping is in src/main/services/profile.ts.

/** Prefs that sync between your devices (a synced settings map, see SYNCED_SETTINGS). */
export const PROFILE_PREFS_SETTING = 'profile.prefs'
/** This device only: the pet in the top bar is asleep. */
export const PET_ASLEEP_SETTING = 'profile.petAsleep'

// ---------------------------------------------------------------------------
// Rewards

/** walkStep: each step of a coding walkthrough, the first time you get it right; walk: the whole walkthrough. */
export const XP = { topic: 50, week: 150, share: 75, walkStep: 5, walk: 40 } as const
/** share: publishing a week to the marketplace; download: each time someone adds one you shared. */
export const COINS = { week: 50, deck: 15, login: 10, weeklyWin: 300, share: 50, download: 5, walk: 25 } as const
/** Rating flashcards (in a review or in Learn): CARD_COINS for every CARD_BATCH cards, for up to CARD_COINS_DAILY_MAX cards a day. */
export const CARD_BATCH = 10
export const CARD_COINS = 5
export const CARD_COINS_DAILY_MAX = 500
/** A card turning dark green (green twice while learning it, or green when reviewing a learnt one): CARD_XP, once a card a day, up to CARD_XP_DAILY_MAX cards a day. */
export const CARD_XP = 1
export const CARD_XP_DAILY_MAX = 500
/** Finishing a mock test: a base plus more for the score, once a day per test. A course's test covers more, so pays more. */
export const TEST_COINS = { week: { base: 10, score: 30 }, course: { base: 25, score: 75 } } as const
export const testCoins = (kind: 'week' | 'course', score: number, total: number) =>
  TEST_COINS[kind].base + Math.round(TEST_COINS[kind].score * Math.min(1, Math.max(0, score / Math.max(1, total))))
/**
 * Experience for finishing a test or paper (a week's or a course's test, a cram
 * paper, a topic's test): it scales with how big it is and how well you did.
 * `size` counts each multiple-choice question as 1 and each essay as ESSAY_SIZE.
 * Half the experience is for finishing, half for the score; at least TEST_XP.min,
 * at most TEST_XP.max. Paid once a day per test.
 */
export const TEST_XP = { perQuestion: 2, min: 5, max: 100 } as const
export const ESSAY_SIZE = 3
/** For the list of ways to earn. */
export const XP_WALK_RANGE = `${XP.walkStep} a step, ${XP.walk} at the end`
const ratio = (score: number, total: number) => Math.min(1, Math.max(0, score / Math.max(1, total)))
export const testXp = (size: number, score: number, total: number) =>
  Math.max(TEST_XP.min, Math.min(TEST_XP.max, Math.round(TEST_XP.perQuestion * Math.max(0, size) * (0.5 + 0.5 * ratio(score, total)))))
/** How big a test is, for testXp: questions, with essays counting more. */
export const testSize = (questions: { type: string }[]) => questions.reduce((n, q) => n + (q.type === 'explain' ? ESSAY_SIZE : 1), 0)

/** Finishing a deck review: DECK_XP.base at DECK_MIN_REVIEWS cards, one more for every DECK_XP.per cards, up to DECK_XP.max. */
export const DECK_XP = { base: 10, per: 3, max: 40 } as const
export const deckXp = (cardsReviewed: number) => Math.min(DECK_XP.max, DECK_XP.base + Math.floor(Math.max(0, cardsReviewed) / DECK_XP.per))

/** Finishing a Learn session of at least LEARN_MIN_ANSWERS questions: a point a question (half for finishing, half for getting it right), up to LEARN_XP_MAX; coins like a deck review. Shares the day's deck rewards. */
export const LEARN_MIN_ANSWERS = 5
export const LEARN_XP_MAX = 40
export const learnXp = (answered: number, right: number) => Math.min(LEARN_XP_MAX, Math.round(Math.max(0, answered) * (0.5 + 0.5 * ratio(right, answered))))

/** Fewer cards than this and finishing a deck review doesn't count (no farming a one-card deck). */
export const DECK_MIN_REVIEWS = 15
/** At most this many deck rewards a day, across every deck. */
export const DECK_REWARDS_PER_DAY = 10
/** Logging in on consecutive days adds this many coins a day, up to LOGIN_STREAK_MAX extra. */
export const LOGIN_STREAK_BONUS = 2
export const LOGIN_STREAK_MAX = 20
export const loginCoins = (streak: number) => COINS.login + Math.min(LOGIN_STREAK_MAX, Math.max(0, streak - 1) * LOGIN_STREAK_BONUS)
/** Coins for reaching a level. */
export const levelCoins = (level: number) => 20 + 5 * level

// ---------------------------------------------------------------------------
// Levels: each one takes 25 XP more than the last (100 to reach level 2).

const stepFor = (level: number) => 100 + 25 * (level - 1)
/** Total XP needed to reach a level (level 1 is 0). */
export function xpForLevel(level: number): number {
  let total = 0
  for (let l = 1; l < level; l++) total += stepFor(l)
  return total
}
export function levelOf(xp: number): { level: number; into: number; need: number } {
  let level = 1
  let base = 0
  while (xp >= base + stepFor(level)) {
    base += stepFor(level)
    level++
  }
  return { level, into: xp - base, need: stepFor(level) }
}

// ---------------------------------------------------------------------------
// Cosmetics

export interface Cosmetic {
  id: string
  name: string
  /** Reached at this level, or (with `achievement`) by earning that achievement. */
  level?: number
  achievement?: string
}

/** Banners behind your name on the profile page and the leaderboard. CSS in styles.css (.banner-<id>). */
export const BANNERS: Cosmetic[] = [
  { id: 'plain', name: 'Plain', level: 1 },
  { id: 'dawn', name: 'Dawn', level: 2 },
  { id: 'sakura', name: 'Sakura', level: 3 },
  { id: 'meadow', name: 'Meadow', level: 4 },
  { id: 'ocean', name: 'Ocean', level: 6 },
  { id: 'lagoon', name: 'Lagoon', level: 7 },
  { id: 'sunset', name: 'Sunset', level: 8 },
  { id: 'aurora', name: 'Aurora', level: 10 },
  { id: 'midnight', name: 'Midnight', level: 11 },
  { id: 'grid', name: 'Blueprint', level: 13 },
  { id: 'candy', name: 'Candy', level: 14 },
  { id: 'nebula', name: 'Nebula', level: 16 },
  { id: 'forest', name: 'Deep forest', level: 18 },
  { id: 'ember', name: 'Ember', level: 20 },
  { id: 'gold', name: 'Molten gold', level: 25 },
  { id: 'cosmos', name: 'Cosmos', level: 32 },
  { id: 'prism', name: 'Prism', level: 40 },
  { id: 'reef', name: 'Coral reef', achievement: 'ocean_pet' },
  { id: 'grove', name: 'Fox grove', achievement: 'woodland_pet' },
  { id: 'champion', name: 'Champion', achievement: 'champion' },
  { id: 'dragon', name: 'Dragon’s hoard', achievement: 'legendary_pet' }
]

/**
 * A picture you uploaded (a profile picture or a banner), kept with your
 * attachments so it syncs to your other devices.
 */
export const isUploadedPicture = (v: string) => /^studywise-file:\/\/attachments\/[\w.-]+$/.test(v)

/** Banners you upload are cropped to this (3:1, the shape of the banner on the profile page). */
export const BANNER_UPLOAD = { width: 1200, height: 400 } as const

/**
 * The banner others see on the leaderboard. The server only knows the built-in
 * ones, so a banner you uploaded shows there as Plain.
 */
export const publicBanner = (banner: string) => (BANNERS.some((b) => b.id === banner) ? banner : 'plain')

/** How your name is written. CSS in styles.css (.name-<id>). */
export const NAME_STYLES: Cosmetic[] = [
  { id: 'plain', name: 'Plain', level: 1 },
  { id: 'accent', name: 'Accent', level: 3 },
  { id: 'ice', name: 'Ice', level: 4 },
  { id: 'mint', name: 'Mint', level: 5 },
  { id: 'sakura', name: 'Sakura', level: 6 },
  { id: 'ocean', name: 'Ocean', level: 7 },
  { id: 'sunset', name: 'Sunset', level: 9 },
  { id: 'lime', name: 'Toxic', level: 10 },
  { id: 'glow', name: 'Neon glow', level: 12 },
  { id: 'gold', name: 'Gold', level: 15 },
  { id: 'rainbow', name: 'Rainbow', level: 18 },
  { id: 'royal', name: 'Royal', level: 21 },
  { id: 'galaxy', name: 'Galaxy', level: 24 },
  { id: 'holo', name: 'Hologram', level: 27 },
  { id: 'shimmer', name: 'Shimmer', level: 30 },
  { id: 'inferno', name: 'Inferno', level: 38 },
  { id: 'crown', name: 'Champion', achievement: 'champion' }
]

/** Pictures to pick from (or upload your own, or show a pet you've hatched). */
export const AVATARS: { id: string; emoji: string; bg: string }[] = [
  { id: 'owl', emoji: '🦉', bg: '#e9defc' },
  { id: 'fox', emoji: '🦊', bg: '#ffe4cc' },
  { id: 'cat', emoji: '🐱', bg: '#fdf0c4' },
  { id: 'frog', emoji: '🐸', bg: '#d8f5d0' },
  { id: 'panda', emoji: '🐼', bg: '#e6e8ec' },
  { id: 'penguin', emoji: '🐧', bg: '#d4e9fb' },
  { id: 'bee', emoji: '🐝', bg: '#fff1b8' },
  { id: 'octopus', emoji: '🐙', bg: '#ffd9e2' },
  { id: 'books', emoji: '📚', bg: '#dce6ff' },
  { id: 'rocket', emoji: '🚀', bg: '#e0e7ff' },
  { id: 'brain', emoji: '🧠', bg: '#ffe0ea' },
  { id: 'star', emoji: '⭐', bg: '#fff3c4' },
  { id: 'cactus', emoji: '🌵', bg: '#dcf3dc' },
  { id: 'robot', emoji: '🤖', bg: '#e3e8ef' },
  { id: 'alien', emoji: '👾', bg: '#ece0ff' },
  { id: 'flame', emoji: '🔥', bg: '#ffe2d1' },
  { id: 'whale', emoji: '🐳', bg: '#d4ecfb' },
  { id: 'hedgehog', emoji: '🦔', bg: '#f1e4d6' },
  { id: 'bear', emoji: '🐻', bg: '#efdccb' },
  { id: 'unicorn', emoji: '🦄', bg: '#f7defc' },
  { id: 'butterfly', emoji: '🦋', bg: '#dbe9ff' },
  { id: 'blossom', emoji: '🌸', bg: '#ffe1ec' },
  { id: 'mushroom', emoji: '🍄', bg: '#ffe0dc' },
  { id: 'moon', emoji: '🌙', bg: '#e4e2fb' },
  { id: 'coffee', emoji: '☕', bg: '#efe2d2' },
  { id: 'headphones', emoji: '🎧', bg: '#e2e6ef' },
  { id: 'game', emoji: '🎮', bg: '#e6e0fb' },
  { id: 'sparkles', emoji: '✨', bg: '#fff4cc' }
]

export function isUnlocked(c: Cosmetic, level: number, achievements: Set<string>): boolean {
  return c.achievement ? achievements.has(c.achievement) : level >= (c.level ?? 1)
}

// ---------------------------------------------------------------------------
// Pets

/** The rarities the shop and the collection list. */
export type ListedRarity = 'common' | 'rare' | 'epic' | 'legendary'
/** One more is never listed: it only shows once someone has hatched it. */
export type Rarity = ListedRarity | 'mythical'
export const RARITIES: ListedRarity[] = ['common', 'rare', 'epic', 'legendary']
export const RARITY_INFO: Record<Rarity, { name: string; multiplier: number }> = {
  common: { name: 'Common', multiplier: 1.1 },
  rare: { name: 'Rare', multiplier: 1.25 },
  epic: { name: 'Epic', multiplier: 1.5 },
  legendary: { name: 'Legendary', multiplier: 2 },
  mythical: { name: 'Mythical', multiplier: 3 }
}
/** Rarest first sorts by this (highest is rarest). */
export const rarityRank = (r: Rarity) => (r === 'mythical' ? RARITIES.length : RARITIES.indexOf(r))
/** Any egg's chance of the unlisted one, rolled before its rarity. */
export const MYTHICAL_CHANCE = 0.001

export const EGG_KINDS = ['basic', 'golden', 'ocean', 'woodland'] as const
export type EggKind = (typeof EGG_KINDS)[number]
export const isEggKind = (v: unknown): v is EggKind => typeof v === 'string' && (EGG_KINDS as readonly string[]).includes(v)
export const EGGS: Record<EggKind, { name: string; price: number; odds: Record<ListedRarity, number>; blurb: string }> = {
  basic: { name: 'Egg', price: 150, odds: { common: 62, rare: 26, epic: 9, legendary: 3 }, blurb: 'Could be anything. Probably a common.' },
  golden: { name: 'Golden egg', price: 400, odds: { common: 30, rare: 40, epic: 22, legendary: 8 }, blurb: 'Much better odds of something rare.' },
  ocean: { name: 'Ocean egg', price: 250, odds: { common: 50, rare: 32, epic: 13, legendary: 5 }, blurb: 'Hatches something from the sea.' },
  woodland: { name: 'Woodland egg', price: 250, odds: { common: 50, rare: 32, epic: 13, legendary: 5 }, blurb: 'Hatches something from the woods.' }
}
/** Card reviews an egg needs before it hatches. */
export const HATCH_REVIEWS = 25

export interface Species {
  id: string
  name: string
  emoji: string
}

/**
 * What the plain and golden eggs hatch into. Each egg's own list, in this
 * order, decides its pet (hatch), so these lists never change: a new pet goes
 * in a new egg's list, and an egg bought before still hatches the same on
 * every device.
 */
const FIRST_SPECIES: Record<Rarity, Species[]> = {
  common: [
    { id: 'chick', name: 'Chick', emoji: '🐤' },
    { id: 'cat', name: 'Cat', emoji: '🐈' },
    { id: 'dog', name: 'Pup', emoji: '🐕' },
    { id: 'rabbit', name: 'Bunny', emoji: '🐇' },
    { id: 'hamster', name: 'Hamster', emoji: '🐹' },
    { id: 'turtle', name: 'Turtle', emoji: '🐢' }
  ],
  rare: [
    { id: 'fox', name: 'Fox', emoji: '🦊' },
    { id: 'panda', name: 'Panda', emoji: '🐼' },
    { id: 'koala', name: 'Koala', emoji: '🐨' },
    { id: 'otter', name: 'Otter', emoji: '🦦' },
    { id: 'penguin', name: 'Penguin', emoji: '🐧' }
  ],
  epic: [
    { id: 'owl', name: 'Owl', emoji: '🦉' },
    { id: 'octopus', name: 'Octopus', emoji: '🐙' },
    { id: 'peacock', name: 'Peacock', emoji: '🦚' },
    { id: 'sloth', name: 'Sloth', emoji: '🦥' }
  ],
  legendary: [
    { id: 'dragon', name: 'Dragon', emoji: '🐉' },
    { id: 'unicorn', name: 'Unicorn', emoji: '🦄' },
    { id: 'trex', name: 'T. rex', emoji: '🦖' }
  ],
  mythical: [{ id: 'holycow', name: 'Holy Cow', emoji: '🐄' }]
}

const OCEAN_SPECIES: Record<ListedRarity, Species[]> = {
  common: [
    { id: 'crab', name: 'Crab', emoji: '🦀' },
    { id: 'clownfish', name: 'Clownfish', emoji: '🐠' }
  ],
  rare: [
    { id: 'seal', name: 'Seal', emoji: '🦭' },
    { id: 'jellyfish', name: 'Jellyfish', emoji: '🪼' }
  ],
  epic: [{ id: 'whale', name: 'Whale', emoji: '🐳' }],
  legendary: [{ id: 'narwhal', name: 'Narwhal', emoji: '🦄' }]
}

const WOODLAND_SPECIES: Record<ListedRarity, Species[]> = {
  common: [
    { id: 'hedgehog', name: 'Hedgehog', emoji: '🦔' },
    { id: 'frog', name: 'Frog', emoji: '🐸' }
  ],
  rare: [
    { id: 'deer', name: 'Deer', emoji: '🦌' },
    { id: 'raccoon', name: 'Raccoon', emoji: '🦝' }
  ],
  epic: [{ id: 'bear', name: 'Bear', emoji: '🐻' }],
  legendary: [{ id: 'kitsune', name: 'Kitsune', emoji: '🦊' }]
}

/** The pets each egg can hatch into, by rarity. */
export const EGG_SPECIES: Record<EggKind, Record<ListedRarity, Species[]>> = {
  basic: FIRST_SPECIES,
  golden: FIRST_SPECIES,
  ocean: OCEAN_SPECIES,
  woodland: WOODLAND_SPECIES
}

/** Every species, by rarity (the collection). Every one is drawn as an SVG sprite (renderer components/PetArt.tsx); the emoji is a fallback, and for text. */
export const SPECIES: Record<Rarity, Species[]> = {
  common: [...FIRST_SPECIES.common, ...OCEAN_SPECIES.common, ...WOODLAND_SPECIES.common],
  rare: [...FIRST_SPECIES.rare, ...OCEAN_SPECIES.rare, ...WOODLAND_SPECIES.rare],
  epic: [...FIRST_SPECIES.epic, ...OCEAN_SPECIES.epic, ...WOODLAND_SPECIES.epic],
  legendary: [...FIRST_SPECIES.legendary, ...OCEAN_SPECIES.legendary, ...WOODLAND_SPECIES.legendary],
  mythical: FIRST_SPECIES.mythical
}
/** Which egg a species comes from. */
export const eggOfSpecies = (id: string): EggKind | null => (['ocean', 'woodland'] as const).find((k) => RARITIES.some((r) => EGG_SPECIES[k][r].some((s) => s.id === id))) ?? (speciesOf(id) ? 'basic' : null)
/** "a" or "an" for a word: an octopus, an epic owl, a unicorn. */
export const aOrAn = (word: string) => (/^[aeio]/i.test(word) || /^u(?!ni)/i.test(word) ? 'an' : 'a')
export const speciesOf = (id: string) => Object.values(SPECIES).flat().find((s) => s.id === id)

/** A number from 0 to 1 that's always the same for the same text, so every device hatches an egg into the same pet. */
export function seeded(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  // One round of mixing so nearby ids land far apart.
  h ^= h >>> 15
  h = Math.imul(h, 2246822507)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

/** What an egg hatches into: decided by its id, so it's the same on every device. */
export function hatch(eggId: string, kindIn: string): { rarity: Rarity; species: string } {
  // An egg from a newer version this one doesn't know hatches as a plain egg.
  const kind: EggKind = isEggKind(kindIn) ? kindIn : 'basic'
  if (seeded(`${eggId}:mythical`) < MYTHICAL_CHANCE) return { rarity: 'mythical', species: SPECIES.mythical[0].id }
  const odds = EGGS[kind].odds
  const total = RARITIES.reduce((n, r) => n + odds[r], 0)
  let roll = seeded(`${eggId}:rarity`) * total
  let rarity: ListedRarity = 'common'
  for (const r of RARITIES) {
    if (roll < odds[r]) {
      rarity = r
      break
    }
    roll -= odds[r]
  }
  const list = EGG_SPECIES[kind][rarity]
  return { rarity, species: list[Math.floor(seeded(`${eggId}:species`) * list.length)].id }
}

// ---------------------------------------------------------------------------
// Achievements

export interface ProfileStats {
  topics: number
  weeks: number
  decks: number
  reviews: number
  /** Longest run of days logged in. */
  bestStreak: number
  level: number
  pets: number
  /** Rarities hatched. */
  rarities: Rarity[]
  /** Species hatched (optional: stats from an older version have none). */
  species?: string[]
  weeklyWins: number
  coinsSpent: number
  /** Weeks you've shared on the marketplace, and how many times people have added them. */
  shares: number
  downloads: number
  customised: boolean
  nightOwl: boolean
  earlyBird: boolean
  /** Optional: stats from an older version have none. */
  found?: boolean
}

export interface AchievementDef {
  id: string
  name: string
  description: string
  emoji: string
  coins: number
  /** How far along you are, for a progress bar: [have, need]. */
  progress: (s: ProfileStats) => [number, number]
  /** Not listed (or counted) until it's earned. */
  hidden?: boolean
}

const count = (key: keyof ProfileStats, need: number) => (s: ProfileStats) => [Math.min(Number(s[key]), need), need] as [number, number]
const flag = (test: (s: ProfileStats) => boolean) => (s: ProfileStats) => [test(s) ? 1 : 0, 1] as [number, number]

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_topic', name: 'First steps', description: 'Finish your first topic', emoji: '👣', coins: 20, progress: count('topics', 1) },
  { id: 'topics_10', name: 'Getting into it', description: 'Finish 10 topics', emoji: '📖', coins: 50, progress: count('topics', 10) },
  { id: 'topics_50', name: 'Bookworm', description: 'Finish 50 topics', emoji: '🐛', coins: 150, progress: count('topics', 50) },
  { id: 'topics_100', name: 'Walking library', description: 'Finish 100 topics', emoji: '🏛️', coins: 300, progress: count('topics', 100) },
  { id: 'first_week', name: 'Week one, done', description: 'Complete every topic in a week', emoji: '📅', coins: 50, progress: count('weeks', 1) },
  { id: 'weeks_5', name: 'On a roll', description: 'Complete 5 weeks', emoji: '🎳', coins: 100, progress: count('weeks', 5) },
  { id: 'weeks_10', name: 'Half a module', description: 'Complete 10 weeks', emoji: '🧭', coins: 200, progress: count('weeks', 10) },
  { id: 'weeks_25', name: 'Semester slayer', description: 'Complete 25 weeks', emoji: '⚔️', coins: 500, progress: count('weeks', 25) },
  { id: 'first_deck', name: 'Shuffled', description: 'Get through a whole flashcard review', emoji: '🃏', coins: 20, progress: count('decks', 1) },
  { id: 'decks_10', name: 'Card shark', description: 'Get through 10 flashcard reviews', emoji: '🦈', coins: 75, progress: count('decks', 10) },
  { id: 'decks_50', name: 'Deck master', description: 'Get through 50 flashcard reviews', emoji: '🎴', coins: 250, progress: count('decks', 50) },
  { id: 'reviews_100', name: 'Hundred cards', description: 'Review 100 cards', emoji: '💯', coins: 30, progress: count('reviews', 100) },
  { id: 'reviews_500', name: 'Recall machine', description: 'Review 500 cards', emoji: '⚙️', coins: 100, progress: count('reviews', 500) },
  { id: 'reviews_1000', name: 'Memory palace', description: 'Review 1,000 cards', emoji: '🏰', coins: 200, progress: count('reviews', 1000) },
  { id: 'reviews_5000', name: 'Total recall', description: 'Review 5,000 cards', emoji: '🧠', coins: 600, progress: count('reviews', 5000) },
  { id: 'streak_3', name: 'Habit forming', description: 'Open Studywise 3 days in a row', emoji: '🌱', coins: 25, progress: count('bestStreak', 3) },
  { id: 'streak_7', name: 'A full week', description: 'Open Studywise 7 days in a row', emoji: '🔥', coins: 75, progress: count('bestStreak', 7) },
  { id: 'streak_14', name: 'Fortnight', description: 'Open Studywise 14 days in a row', emoji: '🌟', coins: 150, progress: count('bestStreak', 14) },
  { id: 'streak_30', name: 'Unstoppable', description: 'Open Studywise 30 days in a row', emoji: '🚀', coins: 400, progress: count('bestStreak', 30) },
  { id: 'streak_100', name: 'Centurion', description: 'Open Studywise 100 days in a row', emoji: '🏆', coins: 1000, progress: count('bestStreak', 100) },
  { id: 'level_5', name: 'Level 5', description: 'Reach level 5', emoji: '🥉', coins: 50, progress: count('level', 5) },
  { id: 'level_10', name: 'Level 10', description: 'Reach level 10', emoji: '🥈', coins: 150, progress: count('level', 10) },
  { id: 'level_25', name: 'Level 25', description: 'Reach level 25', emoji: '🥇', coins: 500, progress: count('level', 25) },
  { id: 'first_pet', name: 'It’s hatching!', description: 'Hatch your first pet', emoji: '🐣', coins: 40, progress: count('pets', 1) },
  { id: 'rare_pet', name: 'Rare find', description: 'Hatch a rare pet or better', emoji: '💎', coins: 75, progress: flag((s) => s.rarities.some((r) => r !== 'common')) },
  { id: 'legendary_pet', name: 'Legendary', description: 'Hatch a legendary pet', emoji: '🐉', coins: 300, progress: flag((s) => s.rarities.includes('legendary')) },
  { id: 'ocean_pet', name: 'Deep diver', description: 'Hatch a pet from an ocean egg', emoji: '🌊', coins: 40, progress: flag((s) => (s.species ?? []).some((x) => eggOfSpecies(x) === 'ocean')) },
  { id: 'woodland_pet', name: 'Into the woods', description: 'Hatch a pet from a woodland egg', emoji: '🌲', coins: 40, progress: flag((s) => (s.species ?? []).some((x) => eggOfSpecies(x) === 'woodland')) },
  { id: 'collector_12', name: 'Collector', description: 'Hatch 12 different kinds of pet', emoji: '📒', coins: 300, progress: (s) => [Math.min(new Set(s.species ?? []).size, 12), 12] },
  { id: 'pets_5', name: 'Menagerie', description: 'Own 5 pets', emoji: '🏡', coins: 150, progress: count('pets', 5) },
  { id: 'night_owl', name: 'Night owl', description: 'Review a card between midnight and 4am', emoji: '🌙', coins: 25, progress: flag((s) => s.nightOwl) },
  { id: 'early_bird', name: 'Early bird', description: 'Review a card between 5am and 7am', emoji: '🌅', coins: 25, progress: flag((s) => s.earlyBird) },
  { id: 'first_share', name: 'Sharing is caring', description: 'Share a week on the marketplace', emoji: '📤', coins: 30, progress: count('shares', 1) },
  { id: 'shares_5', name: 'Contributor', description: 'Share 5 weeks on the marketplace', emoji: '🤝', coins: 100, progress: count('shares', 5) },
  { id: 'shares_25', name: 'Course builder', description: 'Share 25 weeks on the marketplace', emoji: '🏗️', coins: 400, progress: count('shares', 25) },
  { id: 'downloads_10', name: 'Helping hand', description: 'Have weeks you shared added 10 times', emoji: '🙌', coins: 75, progress: count('downloads', 10) },
  { id: 'downloads_100', name: 'Crowd favourite', description: 'Have weeks you shared added 100 times', emoji: '🌍', coins: 300, progress: count('downloads', 100) },
  { id: 'big_spender', name: 'Big spender', description: 'Spend 500 coins', emoji: '🛍️', coins: 50, progress: count('coinsSpent', 500) },
  { id: 'make_it_yours', name: 'Make it yours', description: 'Pick a profile picture and a banner', emoji: '🎨', coins: 15, progress: flag((s) => s.customised) },
  { id: 'champion', name: 'Weekly champion', description: 'Top the weekly leaderboard', emoji: '👑', coins: 200, progress: count('weeklyWins', 1) },
  { id: 'holy_cow', name: 'Holy cow!', description: 'Hatch the Holy Cow', emoji: '🐄', coins: 500, hidden: true, progress: flag((s) => s.rarities.includes('mythical')) },
  { id: 'cheat_code', name: 'Cheat code', description: 'Find the secret on Home', emoji: '🕹️', coins: 100, hidden: true, progress: flag((s) => !!s.found) }
]

/** The achievements to show: every one that isn't hidden, and hidden ones once earned. */
export const shownAchievements = (earned: { has(id: string): boolean }) => ACHIEVEMENTS.filter((a) => !a.hidden || earned.has(a.id))

export const achievementDone = (a: AchievementDef, s: ProfileStats) => {
  const [have, need] = a.progress(s)
  return have >= need
}

// ---------------------------------------------------------------------------
// Weeks, for the weekly leaderboard: ISO weeks in UTC, starting Monday. The server uses the same.

export function weekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const year = t.getUTCFullYear()
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7)
  return `${year}-W${String(week).padStart(2, '0')}`
}
/** Monday 00:00 UTC of the week `d` is in. */
export function weekStart(d: Date): Date {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() || 7) - 1))
  return t
}

// ---------------------------------------------------------------------------
// What the page gets

export interface ProfilePrefs {
  /** Off: no experience, coins, pets or achievements, and none of it shows. */
  enabled: boolean
  /** One of AVATARS, `pet:<id>` for a pet you own, or a picture you uploaded (studywise-file://…). */
  avatar: string
  /** One of BANNERS, or a picture you uploaded (studywise-file://…). */
  banner: string
  nameStyle: string
  /** The pet in the top bar (its coin multiplier counts). */
  activePet: string | null
  /** Show up on the marketplace's leaderboards. */
  leaderboard: boolean
  /** Your marketplace name, kept for when the computer or server can't be reached. */
  marketName: string | null
}
export const DEFAULT_PREFS: ProfilePrefs = { enabled: true, avatar: 'owl', banner: 'plain', nameStyle: 'plain', activePet: null, leaderboard: true, marketName: null }

export interface ProfileEvent {
  id: string
  kind: 'topic' | 'week' | 'deck' | 'cards' | 'learnt' | 'test' | 'login' | 'level' | 'achievement' | 'buy' | 'hatch' | 'weekly' | 'share' | 'download' | 'walk'
  label: string
  xp: number
  coins: number
  at: string
}

export interface Egg {
  id: string
  kind: EggKind
  created_at: string
  /** When it started warming (null: waiting for the egg before it to hatch). */
  started_at: string | null
  /** Reviews towards hatching. */
  progress: number
}
export interface Pet {
  id: string
  species: string
  rarity: Rarity
  name: string
  hatched_at: string
}

export interface ProfileState {
  prefs: ProfilePrefs
  xp: number
  level: number
  into: number
  need: number
  coins: number
  /** XP earned this week (for the weekly leaderboard). */
  weekXp: number
  streak: number
  stats: ProfileStats
  achievements: { id: string; at: string }[]
  eggs: Egg[]
  pets: Pet[]
  /** The active pet's coin multiplier (1 with none). */
  multiplier: number
  recent: ProfileEvent[]
}

/** Something you just earned, for the toast or the celebration. */
export interface ProfileGain {
  kind: ProfileEvent['kind']
  label: string
  xp: number
  coins: number
  /** For a level: the new level. For a hatch: the pet. For an achievement: its id. */
  level?: number
  /** Several levels at once (shown as one): the first of them. */
  fromLevel?: number
  /** For a hatch: which egg it came out of. */
  egg?: EggKind
  pet?: Pet
  achievement?: string
  /** For a daily login: the days in a row, today included. */
  streak?: number
}

/** The largest profile picture the server takes (it checks too). */
export const MAX_PICTURE_BYTES = 5_000_000

export interface LeaderboardPerson {
  name: string
  me: boolean
  xp: number
  level: number
  weekXp: number
  avatar: string
  /** Their own uploaded picture (a data URL), when they use one. */
  picture?: string | null
  banner: string
  nameStyle: string
  pet: { species: string; rarity: Rarity } | null
}
export interface Leaderboard {
  week: string
  all: LeaderboardPerson[]
  weekly: LeaderboardPerson[]
  /** Who topped last week (more than one on a tie). */
  lastWeek: { week: string; winners: string[] } | null
  /** Coins you got just now for topping last week. */
  claimed: number
}

/** The Stats tab: your profile over time. */
export interface ProfileStatsView {
  /** The last 12 weeks, oldest first (ISO weeks, UTC, like the leaderboard). */
  weeks: { week: string; start: string; xp: number; reviews: number; seconds: number }[]
  xpBySource: { topic: number; week: number; deck: number; cards: number; test: number; walk: number; share: number }
  coinsBySource: { week: number; deck: number; cards: number; test: number; login: number; level: number; achievement: number; weekly: number; share: number; download: number }
  coinsSpent: number
  eggsBought: number
  bestWeek: { week: string; start: string; xp: number } | null
  bestDay: { day: string; xp: number } | null
  /** Days with any studying: a review, time studied, or opening the app. */
  daysActive: number
  /** When you reached each level, newest first. */
  levels: { level: number; at: string }[]
  /** Your first dated reward. */
  since: string | null
}

/** What others see of your studying when they open your profile from the leaderboard (no time studied or coins). */
export interface PublicStats {
  topics: number
  weeks: number
  decks: number
  reviews: number
  bestStreak: number
  weeklyWins: number
  shares: number
  downloads: number
  achievements: string[]
  pets: { species: string; rarity: Rarity; count: number }[]
  /** The last 12 weeks, oldest first. */
  history: { week: string; start: string | null; xp: number; reviews: number }[]
}

/** Someone's profile, opened from the leaderboard. */
export interface PlayerProfile {
  name: string
  me: boolean
  joined: string | null
  xp: number
  level: number
  weekXp: number
  avatar: string
  /** Their uploaded picture as a data URL, when they use one. */
  picture: string | null
  banner: string
  nameStyle: string
  pet: { species: string; rarity: Rarity } | null
  /** Null when their app hasn't sent it yet (an older version). */
  stats: PublicStats | null
}
