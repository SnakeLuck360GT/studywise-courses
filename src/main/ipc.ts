import { app, BrowserWindow, dialog, ipcMain, shell, type WebContents } from 'electron'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, extname, basename, dirname, normalize, sep } from 'node:path'
import JSZip from 'jszip'
import { exportObsidian, exportNotion } from '@shared/noteFormats'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import * as repo from './db/repo'
import * as presets from './ai/presets'
import * as models from './ai/models'
import { runAI, renderPrompt, friendlyError, aiQueue, isMock } from './ai'
import { detectClaude, getClaudeStatus, setOverridePath } from './ai/claudePath'
import * as ollama from './ai/ollama'
import * as anki from './anki'
import { startJob, cancelJob, listJobs, clearFinishedJobs, getJob } from './jobs'
import * as gen from './services/generate'
import * as learn from './services/learn'
import * as updates from './updater'
import * as explain from './services/explain'
import * as course from './services/course'
import * as dedupe from './services/dedupe'
import * as cram from './services/cram'
import * as worksheets from './services/worksheets'
import { markWaiting, startMarking, startWorksheet } from './services/worksheetMarking'
import { cookedMeters } from './services/cooked'
import { MAX_PAGES, MAX_PAGE_CHARS, MAX_TYPED_CHARS, WORKSHEET_COUNT, WORKSHEET_MARKS_MAX, WORKSHEET_STYLES } from '@shared/worksheet'
import * as mastery from './services/mastery'
import * as courseTests from './services/courseTests'
import * as examples from './services/examples'
import { CRAM_DAYS_MAX, CRAM_MINUTES, CRAM_SURE, MAX_EXAMPLE_IMAGES, MAX_EXAMPLE_IMAGE_CHARS, MAX_EXAMPLE_TEXT } from '@shared/cram'
import { EGG_KINDS } from '@shared/profile'
import { COURSE_TESTS_SETTING } from '@shared/market'
import * as noteOrder from './services/noteOrder'
import * as weekShare from './services/weekShare'
import * as market from './services/market'
import * as voice from './services/voice'
import { assertCanMerge } from './services/contentCombine'
import * as marketTasks from './services/marketTasks'
import * as marketFill from './services/marketFill'
import * as deadlines from './services/deadlines'
import * as usageEstimate from './services/usageEstimate'
import * as walk from './services/walkthrough'
import * as codeTests from './services/codeTests'
import * as codeAddons from './services/codeAddons'
import * as profile from './services/profile'
import * as profileBoard from './services/profileBoard'
import * as refactor from './services/refactor'
import { REFACTOR_REQUEST_MAX } from '@shared/refactor'
import { runCode } from './codeRun'
import { CODE_ADDON_IDS, addonFor } from '@shared/codeAddons'
import { CARD_CUTS, COURSE_FOCUSES, COURSE_TEST_KINDS, COURSE_TEST_LEVELS, COURSE_TEST_MAX, CourseQuestion, NOTE_LEVELS, QUICK_MINUTES, WEEK_TEST_LEVELS } from '@shared/course'
import { CODE_TEST_KINDS, CODE_TEST_LEVELS, CODE_TEST_SIZES, CODE_TEST_TIMES } from '@shared/codeTest'
import * as io from './importexport'
import { backupLibrary, restoreLibrary } from './backup'
import * as library from './library'
import { paths } from './paths'
import { getUsage } from './usage'
import * as syncServer from './sync/server'
import * as handouts from './services/handouts'
import * as handins from './services/handins'
import * as syncLink from './sync/link'
import * as syncCloud from './sync/cloud'
import {
  CardInput,
  CardFormat,
  CardKind,
  McOption,
  CardSource,
  ModelChoice,
  AiProvider,
  LearnSettings,
  Thresholds,
  CustomAction,
  OutputMode
} from '@shared/types'
import { TASKS, TASK_INFO, type TaskId } from '@shared/tasks'
import { validateCards } from '@shared/ssText'
import type { LearnQuestion, LearnAnswer } from '@shared/questions'

// ---------------------------------------------------------------------------
// Handler helper: every IPC payload goes through a zod schema.

interface Ctx {
  sender: WebContents
  stream: (streamId: string | undefined) => ((t: string) => void) | undefined
}
// In = what callers send (zod input type), P = what the handler gets after parsing.
interface Handler<In, P, O> {
  input: z.ZodType<P>
  fn: (input: P, ctx: Ctx) => Promise<O> | O
  _in?: In
}
function h<S extends z.ZodType, O>(input: S, fn: (input: z.output<S>, ctx: Ctx) => Promise<O> | O): Handler<z.input<S>, z.output<S>, O> {
  return { input: input as unknown as z.ZodType<z.output<S>>, fn }
}
const none = z.undefined().or(z.null()).or(z.object({}).strict()).optional()
const id = z.string().min(1)
/** The model picked for writing one exam; none: the task's usual one. */
const examModel = z.enum(['opus', 'sonnet']).optional()
/** What's being handed in: a question of a topic's handout (block), all of it (null), or a worksheet. */
const handInFor = z.object({ kind: z.enum(['handout', 'worksheet']), id, block: z.number().int().min(0).max(1000).nullable() })
/** What you pick for an end-of-course test, and Claude's plan for it (as you've changed it). */
const courseTestSetup = z.object({
  kinds: z.array(z.enum(COURSE_TEST_KINDS)).max(3),
  mcqCount: z.number().int().min(0).max(COURSE_TEST_MAX.mcq),
  essayCount: z.number().int().min(0).max(COURSE_TEST_MAX.essay),
  codeCount: z.number().int().min(0).max(COURSE_TEST_MAX.code).optional(),
  difficulty: z.enum(COURSE_TEST_LEVELS),
  weekIds: z.array(id).max(200),
  examples: z.string().max(200_000),
  exampleFiles: z.array(z.object({ name: z.string().max(300), text: z.string().max(200_000) })).max(30),
  instructions: z.string().max(4000)
})
const courseTestPlan = z.object({
  style: z.object({ mcq: z.string().max(4000), essay: z.string().max(4000) }),
  questions: z
    .array(z.object({ kind: z.enum(COURSE_TEST_KINDS), topic: z.string().max(500), focus: z.string().max(2000), marks: z.number().int().min(1).max(COURSE_TEST_MAX.marks) }))
    .max(COURSE_TEST_MAX.mcq + COURSE_TEST_MAX.essay),
  planned_at: z.string()
})
const courseTestDraft = z.object({ setup: courseTestSetup, plan: courseTestPlan.nullable() })
/** A go at an end-of-course test in progress: the order dealt, where you are, and each question's answer, mark and whether you guessed. */
const testProgress = z
  .object({
    started_at: z.string().max(40),
    saved_at: z.string().max(40).default(''),
    order: z.array(z.object({ i: z.number().int().min(0), options: z.array(z.number().int().min(0)).max(26).optional() })).max(COURSE_TEST_MAX.mcq + COURSE_TEST_MAX.essay + COURSE_TEST_MAX.code),
    at: z.number().int().min(-1),
    slots: z.record(z.string(), z.object({ answer: z.any().nullable(), mark: z.any().nullable(), hint: z.boolean().default(false), guessed: z.boolean().default(false) }))
  })
  .refine((p) => JSON.stringify(p).length < 2_000_000, 'That go is too big to save.')
/** What a coding test is written from: the weeks, kinds, size, time and difficulty, and whether to copy your coding examples. */
const codeTestSetup = z.object({
  weekIds: z.array(id).max(200),
  kinds: z.array(z.enum(CODE_TEST_KINDS)).min(1).max(CODE_TEST_KINDS.length),
  count: z.number().int().min(1).max(CODE_TEST_SIZES.at(-1)!),
  minutes: z.number().int().min(0).max(CODE_TEST_TIMES.at(-1)!),
  difficulty: z.enum(CODE_TEST_LEVELS),
  examples: z.boolean().default(false),
  instructions: z.string().max(4000).default('')
})
const codeAnswer = z.object({ code: z.string().max(50_000), blanks: z.array(z.string().max(2000)).max(20), output: z.string().max(20_000) })
/** A go at a coding test in progress: your answers, the example data each runs on, where you are and the time used. */
const codeTestProgress = z
  .object({
    answers: z.array(codeAnswer).max(CODE_TEST_SIZES.at(-1)!),
    variants: z.array(z.number().int().min(0).max(100)).max(CODE_TEST_SIZES.at(-1)!),
    at: z.number().int().min(0),
    started_at: z.string().max(40),
    used: z.number().min(0).max(30 * 86_400),
    saved_at: z.string().max(40).default('')
  })
  .refine((p) => JSON.stringify(p).length < 2_000_000, 'That go is too big to save.')
/** A finished go at a coding test, marked on the device. */
const codeTestAttempt = z.object({
  started_at: z.string().max(40),
  at: z.string().max(40),
  score: z.number().int().min(0).max(1000),
  total: z.number().int().min(1).max(1000),
  seconds: z.number().min(0).max(30 * 86_400),
  ran: z.boolean(),
  answers: z.array(codeAnswer).max(CODE_TEST_SIZES.at(-1)!),
  results: z.array(z.object({ ok: z.boolean(), message: z.string().max(2000), ran: z.boolean() })).max(CODE_TEST_SIZES.at(-1)!)
})
/** An example question source to keep with a course: text, or a screenshot as a data URL. */
const exampleItem = z.object({ kind: z.enum(['text', 'image']), name: z.string().max(300), data: z.string().max(MAX_EXAMPLE_IMAGE_CHARS) })
const cramSetup = z.object({
  weekIds: z.array(id).max(200),
  mode: z.enum(['now', 'plan']),
  minutes: z.number().min(CRAM_MINUTES.min).max(CRAM_MINUTES.max),
  days: z.number().int().min(1).max(CRAM_DAYS_MAX),
  dailyMinutes: z.number().min(CRAM_MINUTES.min).max(CRAM_MINUTES.max),
  wholeClock: z.boolean().optional(),
  kinds: z.array(z.enum(COURSE_TEST_KINDS)).min(1).max(3),
  difficulty: z.enum(COURSE_TEST_LEVELS),
  instructions: z.string().max(4000)
})
const worksheetSetup = z.object({
  weekIds: z.array(id).max(200),
  count: z.number().int().min(WORKSHEET_COUNT.min).max(WORKSHEET_COUNT.max),
  style: z.enum(WORKSHEET_STYLES),
  difficulty: z.enum(COURSE_TEST_LEVELS),
  instructions: z.string().max(4000)
})
const cramResult = z.object({
  score: z.number().min(0),
  total: z.number().min(0),
  at: z.string(),
  seconds: z.number().min(0),
  answers: z
    .array(z.object({ got: z.number().min(0), of: z.number().min(0), answer: z.string().max(20_000), feedback: z.string().max(4000), sure: z.enum(CRAM_SURE).optional() }))
    .max(COURSE_TEST_MAX.mcq + COURSE_TEST_MAX.essay + COURSE_TEST_MAX.code)
})
/** Marketplace courses to download, each into one of your courses (null: a new one). */
const addCourses = z.object({
  targets: z.array(z.object({ marketCourseId: id, courseId: z.string().nullable() })).min(1).max(500),
  mode: z.enum(['all', 'missing']),
  onlyMine: z.boolean().optional(),
  /** Levels of detail to download (quick, standard, deep, simple); every level when missing. */
  levels: z.array(z.enum(NOTE_LEVELS)).min(1).optional()
})
const streamId = z.string().optional()

const CardPatch = CardInput.partial().extend({
  format: CardFormat.optional(),
  kind: CardKind.optional(),
  options: z.array(McOption).optional(),
  source: CardSource.nullable().optional()
})

const ExplainCtx = z.object({
  cardId: z.string().nullable().optional(),
  noteId: z.string().nullable().optional(),
  selection: z.string().nullable().optional(),
  question: z.string().nullable().optional(),
  userAnswer: z.string().nullable().optional(),
  expectedAnswer: z.string().nullable().optional(),
  deckId: z.string().nullable().optional()
})

// Learn questions/answers are produced by us; validate the outer shape.
const LearnQuestionSchema = z.object({
  id: z.string(),
  type: z.enum(['read_understand', 'multiple_choice', 'free_answer', 'true_false', 'match_pairs', 'categorize', 'fill_blank', 'choice_blank']),
  card_id: z.string(),
  card_ids: z.array(z.string()),
  payload: z.record(z.string(), z.unknown()),
  cached: z.boolean()
}) as unknown as z.ZodType<LearnQuestion>
const LearnAnswerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('read_understand') }),
  z.object({ type: z.literal('multiple_choice'), index: z.number().int() }),
  z.object({ type: z.literal('true_false'), value: z.boolean() }),
  z.object({ type: z.literal('free_answer'), text: z.string().max(20000) }),
  z.object({ type: z.literal('match_pairs'), mapping: z.record(z.string(), z.number()) }),
  z.object({ type: z.literal('categorize'), assignments: z.record(z.string(), z.string()) }),
  z.object({ type: z.literal('fill_blank'), values: z.array(z.string()) }),
  z.object({ type: z.literal('choice_blank'), values: z.array(z.string()) })
]) as unknown as z.ZodType<LearnAnswer>

const PreviewCardSchema = z.object({
  key: z.string().optional(),
  format: CardFormat.default('term_definition'),
  kind: CardKind.default('regular'),
  front: z.string(),
  back: z.string(),
  language: z.string().nullable().optional(),
  options: z.array(McOption).default([]),
  cloze_answers: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  hints: z.array(z.string()).default([]),
  explanation: z.string().default(''),
  source: CardSource.nullable().optional(),
  required_points: z.number().nullable().optional()
})

async function pickFiles(win: BrowserWindow | null, filters: Electron.FileFilter[], multi = true): Promise<string[]> {
  const opts: Electron.OpenDialogOptions = { properties: multi ? ['openFile', 'multiSelections'] : ['openFile'], filters }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? [] : r.filePaths
}
async function pickSave(win: BrowserWindow | null, defaultPath: string, filters: Electron.FileFilter[]): Promise<string | null> {
  const opts: Electron.SaveDialogOptions = { defaultPath, filters }
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  return r.canceled || !r.filePath ? null : r.filePath
}
const winOf = (ctx: Ctx) => BrowserWindow.fromWebContents(ctx.sender)
/** What the window has laid out to print, as an A4 PDF. */
async function paperPdf(ctx: Ctx, footer: string): Promise<Buffer> {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  // The page margins show the window's own colour: white while this is made (it's behind everything on screen).
  const win = winOf(ctx)
  const colour = win?.getBackgroundColor()
  win?.setBackgroundColor('#ffffff')
  return ctx.sender.printToPDF({
    pageSize: 'A4',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: `<div style="width:100%;margin:0 0.7in;display:flex;justify-content:space-between;font:9px Arial,sans-serif;color:#000"><i>${esc(footer)}</i><span class="pageNumber"></span></div>`,
    margins: { top: 0.6, bottom: 0.75, left: 0.7, right: 0.7 }
  }).finally(() => colour && win && !win.isDestroyed() && win.setBackgroundColor(colour))
}
async function savePdf(ctx: Ctx, name: string, pdf: Buffer): Promise<{ file: string } | null> {
  const file = await pickSave(winOf(ctx), `${safeName(name)}.pdf`, [{ name: 'PDF', extensions: ['pdf'] }])
  if (!file) return null
  writeFileSync(file, pdf)
  return { file }
}
const safeName = (s: string) => s.replace(/[/\\:*?"<>|]+/g, '-').trim() || 'export'

function saveImportedImage(name: string, data: Buffer): string {
  mkdirSync(paths.attachments, { recursive: true })
  const fname = `${randomUUID()}${extname(name).toLowerCase() || '.png'}`
  writeFileSync(join(paths.attachments, fname), data)
  return `studywise-file://attachments/${fname}`
}

/** Anki package → decks. With intoDeckId everything goes into that deck; otherwise
 * one deck per Anki deck (in a folder named after the file when there are several). */
async function importAnki(file: string, intoDeckId: string | null): Promise<{ deckIds: string[]; cards: number; skipped: number }> {
  const pkg = await anki.readAnkiPackage(file, { keepSchedule: repo.getSetting<boolean>('anki.keepSchedule', true), saveImage: saveImportedImage })
  if (!pkg.decks.length) throw new Error(`No cards found in ${basename(file)}${pkg.skipped ? ` (${pkg.skipped} couldn’t be converted)` : ''}`)
  const folder = !intoDeckId && pkg.decks.length > 1 ? repo.createFolder(anki.ankiStem(file), 'deck') : null
  const deckIds: string[] = []
  let total = 0
  for (const d of pkg.decks) {
    const deckId = intoDeckId ?? repo.createDeck({ name: d.name, folder_id: folder?.id ?? null }).id
    if (!deckIds.includes(deckId)) deckIds.push(deckId)
    const created = repo.createCards(d.cards.map((c) => ({ ...c.input, deck_id: deckId })))
    created.forEach((card, i) => {
      const s = d.cards[i].schedule
      if (s) repo.writeReviewState({ ...s, card_id: card.id })
    })
    total += created.length
  }
  if (pkg.skipped) console.warn(`[anki] ${basename(file)}: skipped ${pkg.skipped} cards that couldn't be converted`)
  return { deckIds, cards: total, skipped: pkg.skipped }
}

const CARD_EXTENSIONS = ['txt', 'xlsx', 'csv', 'json', 'apkg', 'colpkg']

async function importCardsFromFile(file: string, deckId: string): Promise<number> {
  const ext = extname(file).toLowerCase()
  if (anki.isAnkiFile(file)) return (await importAnki(file, deckId)).cards
  let cards: z.input<typeof CardInput>[]
  if (ext === '.xlsx') cards = await io.cardsFromXlsx(file, deckId)
  else if (ext === '.csv') cards = io.cardsFromCsv(readFileSync(file, 'utf8'), deckId)
  else if (ext === '.json') {
    const j = io.DeckJson.parse(JSON.parse(readFileSync(file, 'utf8')))
    cards = j.cards.map((c) => ({ ...c, deck_id: deckId }))
  } else cards = io.cardsFromStudySmarterText(readFileSync(file, 'utf8'), deckId)
  return repo.createCards(cards).length
}

// ---------------------------------------------------------------------------

export const handlers = {
  /** Code add-ons: the downloads that run walkthrough code on this device. */
  code: {
    addons: h(none, () => codeAddons.addonStates()),
    wanted: h(none, () => codeAddons.addonsWanted()),
    install: h(z.object({ addon: z.enum(CODE_ADDON_IDS) }), (i) => codeAddons.installAddon(i.addon, (fraction) => broadcast({ type: 'code:install', addon: i.addon, fraction }))),
    remove: h(z.object({ addon: z.enum(CODE_ADDON_IDS) }), (i) => codeAddons.removeAddon(i.addon)),
    run: h(z.object({ language: z.string().max(100), code: z.string().max(100_000), setup: z.string().max(200_000).optional(), test: z.string().max(50_000).optional(), stdin: z.string().max(20_000).optional() }), (i) => runCode(i))
  },
  updates: {
    status: h(none, () => updates.updateStatus()),
    check: h(none, () => updates.checkForUpdate()),
    apply: h(none, () => updates.applyUpdate())
  },
  app: {
    info: h(none, () => ({
      version: app.getVersion(),
      name: app.getName(),
      userData: paths.userData,
      electron: process.versions.electron,
      mock: isMock(),
      platform: process.platform
    })),
    showDataFolder: h(none, () => shell.openPath(paths.userData).then(() => true)),
    openExternal: h(z.object({ url: z.string().url() }), ({ url }) => {
      if (!/^https:\/\//.test(url)) throw new Error('Only https links can be opened')
      return shell.openExternal(url).then(() => true)
    }),
    backup: h(none, async (_i, ctx) => {
      const file = await pickSave(winOf(ctx), `Studywise backup ${new Date().toISOString().slice(0, 10)}.zip`, [{ name: 'Zip', extensions: ['zip'] }])
      if (!file) return null
      await backupLibrary(file)
      return file
    }),
    restore: h(none, async (_i, ctx) => {
      const [file] = await pickFiles(winOf(ctx), [{ name: 'Studywise backup', extensions: ['zip'] }], false)
      if (!file) return false
      const win = winOf(ctx)
      const ok = await dialog.showMessageBox(win!, {
        type: 'warning',
        buttons: ['Restore and Relaunch', 'Cancel'],
        defaultId: 1,
        message: 'Replace your whole library with this backup?',
        detail: 'Your current decks, notes and settings will be replaced. Studywise will relaunch.'
      })
      if (ok.response !== 0) return false
      await restoreLibrary(file)
      app.relaunch()
      app.exit(0)
      return true
    }),
    saveAttachment: h(z.object({ name: z.string(), data: z.instanceof(Uint8Array) }), ({ name, data }) => {
      mkdirSync(paths.attachments, { recursive: true })
      const fname = `${randomUUID()}${extname(name).toLowerCase() || '.png'}`
      writeFileSync(join(paths.attachments, fname), data)
      return `studywise-file://attachments/${fname}`
    }),
    pickFiles: h(z.object({ kind: z.enum(['sources', 'cards', 'notes', 'course']) }), ({ kind }, ctx) => {
      const filters: Record<string, Electron.FileFilter[]> = {
        sources: [{ name: 'Documents', extensions: ['pdf', 'docx', 'pptx', 'txt', 'md', 'markdown'] }],
        course: [{ name: 'Slides, transcripts and readings', extensions: course.COURSE_SOURCE_EXT.map((e) => e.slice(1)) }],
        cards: [{ name: 'Cards', extensions: CARD_EXTENSIONS }],
        notes: [{ name: 'Notes', extensions: ['md', 'markdown', 'txt', 'zip', 'pdf'] }]
      }
      return pickFiles(winOf(ctx), filters[kind])
    })
  },

  settings: {
    // secret.* (the Ollama key) never goes to the page.
    all: h(none, () => Object.fromEntries(Object.entries(repo.allSettings()).filter(([k]) => !k.startsWith('secret.')))),
    set: h(z.object({ key: z.string().regex(/^[\w.]+$/).refine((k) => !k.startsWith('secret.'), 'reserved key'), value: z.unknown() }), ({ key, value }) => {
      repo.setSetting(key, value)
      if (key === 'ai.concurrency') aiQueue.setLimit(Number(value) || 3)
      // End-of-course tests on the marketplace turned on or off: put them up, or take them off, with your weeks.
      if (key === COURSE_TESTS_SETTING) market.queueAllCourseTests()
      return true
    })
  },

  claude: {
    status: h(none, () => getClaudeStatus()),
    recheck: h(none, () => detectClaude({ force: true })),
    choose: h(none, async (_i, ctx) => {
      const [file] = await pickFiles(winOf(ctx), [], false)
      if (!file) return getClaudeStatus()
      repo.setSetting('claude.overridePath', file)
      setOverridePath(file)
      return detectClaude()
    }),
    clearOverride: h(none, () => {
      repo.setSetting('claude.overridePath', null)
      setOverridePath(null)
      return detectClaude()
    })
  },

  folders: {
    list: h(z.object({ kind: z.enum(['deck', 'note']).optional() }).optional(), (i) => repo.listFolders(i?.kind)),
    create: h(z.object({ name: z.string().min(1), kind: z.enum(['deck', 'note']), parent_id: z.string().nullable().optional() }), (i) => repo.createFolder(i.name, i.kind, i.parent_id ?? null)),
    rename: h(z.object({ id, name: z.string().min(1) }), (i) => repo.renameFolder(i.id, i.name)),
    delete: h(z.object({ id }), (i) => repo.deleteFolder(i.id))
  },

  decks: {
    list: h(none, () => repo.listDecks()),
    get: h(z.object({ id }), (i) => repo.getDeck(i.id)),
    create: h(z.object({ name: z.string().min(1), folder_id: z.string().nullable().optional(), description: z.string().optional() }), (i) => repo.createDeck(i)),
    update: h(
      z.object({
        id,
        patch: z.object({
          name: z.string().min(1).optional(),
          folder_id: z.string().nullable().optional(),
          description: z.string().optional(),
          extra_instructions: z.string().optional(),
          model_overrides: z.record(z.string(), ModelChoice).optional(),
          learn_settings: LearnSettings.nullable().optional(),
          thresholds: Thresholds.nullable().optional()
        })
      }),
      (i) => repo.updateDeck(i.id, i.patch)
    ),
    delete: h(z.object({ id }), (i) => repo.deleteDeck(i.id)),
    stats: h(z.object({ id }), (i) => repo.deckStats(i.id)),
    overview: h(none, () => repo.overview()),
    due: h(z.object({ id }), (i) => repo.dueCards(i.id)),
    /** Cards that are the same card twice (identical content): which would stay and which would go. Changes nothing. */
    duplicates: h(z.object({ deckId: id }), (i) => dedupe.findDuplicates(i.deckId)),
    /** Removes them, merging each copy's study progress into the card that stays. */
    removeDuplicates: h(z.object({ deckId: id }), (i) => dedupe.removeDuplicates(i.deckId)),
    // Refactor: Claude suggests changes to the cards for a request you type; you pick which to apply.
    suggestRefactor: h(z.object({ deckId: id, request: z.string().min(1).max(REFACTOR_REQUEST_MAX) }), (i) => refactor.suggestRefactor(i)),
    applyRefactor: h(
      z.object({
        deckId: id,
        edits: z.array(z.object({ cardId: id, front: z.string(), back: z.string() })).max(5000),
        removeIds: z.array(id).max(5000),
        adds: z.array(z.object({ afterCardId: z.string().nullable(), front: z.string(), back: z.string() })).max(5000)
      }),
      (i) => refactor.applyRefactor(i)
    )
  },

  cards: {
    list: h(z.object({ deckId: id }), (i) => repo.listCards(i.deckId)),
    // Cards you got wrong: in one deck, or (with courseId) every week of a course.
    wrong: h(z.object({ deckId: id.optional(), courseId: id.optional() }), (i) => (i.courseId ? course.wrongCards(i.courseId) : i.deckId ? repo.wrongCards([i.deckId]) : [])),
    get: h(z.object({ id }), (i) => repo.getCard(i.id)),
    create: h(z.object({ cards: z.array(CardInput).max(5000) }), (i) => repo.createCards(i.cards)),
    update: h(z.object({ id, patch: CardPatch }), (i) => repo.updateCard(i.id, i.patch)),
    delete: h(z.object({ ids: z.array(id) }), (i) => repo.deleteCards(i.ids)),
    move: h(z.object({ ids: z.array(id), deckId: id }), (i) => repo.moveCards(i.ids, i.deckId)),
    search: h(z.object({ q: z.string(), deckId: z.string().optional() }), (i) => repo.searchCards(i.q, i.deckId)),
    review: h(z.object({ cardId: id, rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) }), (i) => repo.applyReview(i.cardId, i.rating, 'flashcard')),
    reviewState: h(z.object({ cardId: id }), (i) => repo.getReviewState(i.cardId)),
    restoreReview: h(
      z.object({
        cardId: id,
        state: z
          .object({ ease: z.number(), interval: z.number(), repetitions: z.number(), lapses: z.number(), due: z.string(), last_reviewed: z.string().nullable(), difficulty: z.number().optional(), sr_state: z.number().optional(), good_count: z.number().optional(), stability: z.number().optional() })
          .nullable()
      }),
      async (i) => {
        const { getDb } = await import('./db')
        const d = getDb()
        if (i.state) repo.writeReviewState({ difficulty: 0.6, sr_state: 0, good_count: 0, ...i.state, card_id: i.cardId })
        else d.prepare('DELETE FROM review_state WHERE card_id = ?').run(i.cardId)
        d.prepare("DELETE FROM review_log WHERE id = (SELECT MAX(id) FROM review_log WHERE card_id = ? AND source = 'flashcard')").run(i.cardId)
        return true
      }
    ),
    validate: h(z.object({ cards: z.array(z.object({ front: z.string(), back: z.string() })) }), (i) => validateCards(i.cards))
  },

  notes: {
    list: h(none, () => repo.listNotes()),
    get: h(z.object({ id }), (i) => repo.getNote(i.id)),
    create: h(
      z.object({ title: z.string().optional(), module: z.string().optional(), type: z.string().optional(), week: z.string().optional(), content: z.string().optional(), folder_id: z.string().nullable().optional() }),
      (i) => repo.createNote(i)
    ),
    update: h(
      z.object({
        id,
        patch: z.object({ title: z.string().optional(), module: z.string().optional(), type: z.string().optional(), week: z.string().optional(), content: z.string().optional(), folder_id: z.string().nullable().optional() })
      }),
      (i) => {
        const before = repo.getNote(i.id).folder_id
        const n = repo.updateNote(i.id, i.patch)
        // Moved to another folder: its place there, in revision order.
        if (i.patch.folder_id !== undefined && i.patch.folder_id !== before && n.position !== null) noteOrder.placeNote(i.id)
        return n
      }
    ),
    delete: h(z.object({ id }), (i) => repo.deleteNote(i.id)),
    linkDeck: h(z.object({ noteId: id, deckId: id, linked: z.boolean() }), (i) => repo.linkNoteDeck(i.noteId, i.deckId, i.linked)),
    forDeck: h(z.object({ deckId: id }), (i) => repo.notesForDeck(i.deckId)),
    /** Put a folder's notes (and the folders inside it), or every note, in revision order. */
    revisionOrder: h(z.object({ folderId: z.string().nullable().default(null) }), (i) => ({ ordered: noteOrder.putInRevisionOrder(i.folderId) })),
    ai: h(
      z.object({ kind: z.enum(['simplify', 'shorten', 'fix_formatting', 'expand']), text: z.string().min(1), noteId: z.string().nullable(), streamId }),
      (i, ctx) => explain.noteAction(i.kind, i.text, i.noteId, ctx.stream(i.streamId) ?? (() => {}))
    ),
    /** "Quiz me on this": make a few cards from the selection into a quiz deck. */
    quiz: h(z.object({ noteId: id, text: z.string().min(1) }), async (i) => {
      const note = repo.getNote(i.noteId)
      const name = `Quiz: ${note.title}`
      const deck = repo.listDecks().find((d) => d.name === name) ?? repo.createDeck({ name })
      repo.linkNoteDeck(note.id, deck.id, true)
      const job = await gen.generateCards(
        { sources: { files: [], topic: '', text: i.text, noteIds: [] }, deckId: deck.id, presetId: presets.getPresetByKey('cards.standard')?.id, format: 'question_answer', cardType: 'regular', language: '', instructions: 'Make 3–6 cards that test the key ideas.', count: 5 },
        { signal: new AbortController().signal, progress: () => {}, delta: () => {}, meta: () => {} }
      )
      const created = repo.createCards(job.cards.map(({ key: _k, ...c }) => ({ ...c, deck_id: deck.id, source: { type: 'note' as const, noteId: note.id, section: gen.bestSection(note.content, i.text) } })))
      return { deckId: deck.id, cardIds: created.map((c) => c.id) }
    })
  },

  gen: {
    notes: h(gen.GenerateNotesInput, (i) =>
      startJob('generate_notes', `Notes: ${i.title || i.sources.topic || (i.sources.files[0] ? basename(i.sources.files[0]) : 'from notes')}`, (ctx) => gen.generateNotes(i, ctx))
    ),
    cards: h(gen.GenerateCardsInput, (i) =>
      startJob('generate_cards', `Flashcards: ${i.sources.topic || (i.sources.files[0] ? basename(i.sources.files[0]) : i.sources.noteIds.length ? 'from notes' : 'from text')}`, (ctx) => gen.generateCards(i, ctx))
    ),
    fixCard: h(z.object({ front: z.string(), back: z.string(), problem: z.string().default(''), deckId: z.string().nullable().optional(), regenerate: z.boolean().optional(), format: CardFormat.optional() }), (i) => gen.fixCard(i)),
    save: h(z.object({ deckId: id, cards: z.array(PreviewCardSchema).max(5000) }), (i) =>
      repo.createCards(i.cards.map(({ key: _k, ...c }) => ({ ...c, deck_id: i.deckId, required_points: c.required_points ?? null, source: c.source ?? null, language: c.language ?? null }))).length
    )
  },

  courses: {
    list: h(none, () => course.listCourses()),
    get: h(z.object({ id }), (i) => course.getCourse(i.id)),
    // Files are only added here; planning waits until you say so (courses.plan).
    // Public unless made private: private courses and weeks never go on the marketplace.
    create: h(
      z.object({
        name: z.string().min(1).max(200),
        level: z.string().max(200).default(''),
        weekLabel: z.string().max(100).default(''),
        files: z.array(z.string()).max(200).default([]),
        note: z.string().max(4000).default(''),
        focus: z.array(z.enum(COURSE_FOCUSES)).max(COURSE_FOCUSES.length).default([]),
        private: z.boolean().default(false),
        weekPrivate: z.boolean().optional()
      }),
      async (i) => {
      const c = course.createCourse(i)
      if (i.note.trim()) course.setCourseNote(c.id, i.note)
      if (i.focus.length) course.setCourseFocus(c.id, i.focus)
      const w = course.addWeek(c.id, i.weekLabel, { private: i.weekPrivate })
      if (i.files.length) await course.addFiles(w.id, i.files)
      return { ...course.getCourse(c.id), firstWeekId: w.id }
      }
    ),
    /** No `private`: the week is like its course. */
    addWeek: h(z.object({ courseId: id, label: z.string().max(100).default(''), files: z.array(z.string()).max(200).default([]), private: z.boolean().optional() }), async (i) => {
      const w = course.addWeek(i.courseId, i.label, { private: i.private })
      if (i.files.length) await course.addFiles(w.id, i.files)
      return w
    }),
    renameWeek: h(z.object({ weekId: id, label: z.string().min(1).max(100) }), (i) => course.renameWeek(i.weekId, i.label)),
    /** A failure warning's ✕: a week whose planning failed, or a topic that failed to write, is back as it was. */
    dismissError: h(z.union([z.object({ weekId: id }), z.object({ topicId: id })]), (i) => course.dismissError(i)),
    deleteWeek: h(z.object({ weekId: id }), (i) => course.deleteWeek(i.weekId)),
    /** Merge duplicate weeks of a course into one (nothing generated or cut; the AI only spots repeated questions); the others are removed. */
    mergeWeeks: h(z.object({ weekId: id, otherIds: z.array(id).min(1).max(30) }), async (i) => {
      // The AI checks for questions that ask the same thing; without AI it merges as before.
      const r = await course.mergeWeeksChecked(i.weekId, i.otherIds)
      market.recordWeeksMerged(i.weekId, i.otherIds)
      return r
    }),
    /** Courses that are in the library more than once (e.g. two devices that each had them, synced together), the copy to keep first. */
    duplicates: h(none, () => course.duplicateCourses()),
    /** Merge copies of a course into one: weeks move over, the same week merges (nothing dropped), the copies go. */
    mergeCourses: h(z.object({ courseId: id, otherIds: z.array(id).min(1).max(30) }), async (i) => {
      const r = await course.mergeCourses(i.courseId, i.otherIds)
      for (const [into, gone] of r.mergedWeeks) market.recordWeeksMerged(into, [gone])
      market.recordCoursesMerged(i.courseId, i.otherIds)
      return r
    }),
    addFiles: h(z.object({ weekId: id, files: z.array(z.string()).min(1).max(200) }), (i) => course.addFiles(i.weekId, i.files)),
    removeFile: h(z.object({ fileId: id }), (i) => course.removeFile(i.fileId)),
    // Opens the course's copy of a file in its default app, or shows it in Explorer/Finder.
    openFile: h(z.object({ fileId: id, reveal: z.boolean().default(false) }), async (i) => {
      const p = course.courseFilePath(i.fileId)
      if (i.reveal) shell.showItemInFolder(p)
      else {
        const err = await shell.openPath(p)
        if (err) throw new Error(err)
      }
      return true
    }),
    /** Plan a week's topics; `test`: also write an end-of-week test at that difficulty, once the topics are planned. */
    plan: h(z.object({ weekId: id, instructions: z.string().max(4000).default(''), test: z.enum(WEEK_TEST_LEVELS).nullable().default(null) }), (i) => {
      const c = course.getCourse(course.getCourseIdForWeek(i.weekId))
      const w = c.weeks.find((x) => x.id === i.weekId)!
      return startJob('course_outline', `Plan: ${c.name} · ${w.label}`, async (ctx) => {
        const r: { topics: number; test?: number; testError?: string } = await course.planWeek(i.weekId, ctx, i.instructions)
        // Not started writing a minute from now: asked for help on the marketplace (when automatic requests are on).
        setTimeout(() => void marketTasks.autoAskPlanned().catch(() => 0), marketTasks.PLANNED_GRACE_MS + 2_000)
        if (!i.test) return r
        // The topics are in either way: a test that doesn't work out is reported, not a failed plan.
        try {
          r.test = (await course.writeWeekTest(i.weekId, ctx, i.test)).questions
          market.queueAutoPublish(i.weekId, { ifPublished: true })
        } catch (e) {
          if (ctx.signal.aborted) throw e
          r.testError = (e as Error).message
        }
        return r
      })
    }),
    /** Write (or write again) a week's end-of-week test: multiple choice, at a difficulty. */
    writeWeekTest: h(z.object({ weekId: id, difficulty: z.enum(WEEK_TEST_LEVELS), instructions: z.string().max(4000).default(''), model: examModel }), (i) => {
      const c = course.getCourse(course.getCourseIdForWeek(i.weekId))
      const w = c.weeks.find((x) => x.id === i.weekId)!
      // Published with the week (and on the marketplace's list of tests): straight away if the week is up already.
      return startJob('course_week_test', `Test: ${c.name} · ${w.label}`, async (ctx) => {
        const r = await course.writeWeekTest(i.weekId, ctx, i.difficulty, i.instructions, i.model)
        market.queueAutoPublish(i.weekId, { ifPublished: true })
        return r
      })
    }),
    /** Save a go at a week's test (the last score, and the best). */
    weekTestScore: h(z.object({ weekId: id, score: z.number().min(0), total: z.number().int().min(1) }), (i) => course.saveWeekTestScore(i.weekId, i.score, i.total)),
    deleteWeekTest: h(z.object({ weekId: id }), (i) => {
      const r = course.deleteWeekTest(i.weekId)
      market.queueAutoPublish(i.weekId, { ifPublished: true })
      return r
    }),
    /** Keep what you've picked for an end-of-course test, and the plan as you change it. */
    saveCourseTestDraft: h(z.object({ courseId: id, draft: courseTestDraft }), (i) => course.saveCourseTestDraft(i.courseId, i.draft)),
    /** Plan an end-of-course test (Claude reads your examples and the topics); the plan is saved for you to change. */
    planCourseTest: h(z.object({ courseId: id, setup: courseTestSetup }), (i) => {
      const c = course.getCourse(i.courseId)
      return startJob('course_test_plan', `Plan test: ${c.name}`, (ctx) => course.planCourseTest(i.courseId, i.setup, ctx))
    }),
    /** Write the end-of-course test to the plan. */
    writeCourseTest: h(z.object({ courseId: id, draft: courseTestDraft, model: examModel }), (i) => {
      const c = course.getCourse(i.courseId)
      return startJob('course_test', `Course test: ${c.name}`, async (ctx) => {
        const r = await course.writeCourseTest(i.courseId, i.draft, ctx, i.model)
        // Up on the marketplace with the course's weeks (Settings → Marketplace).
        market.queueCourseTests(i.courseId)
        return r
      })
    }),
    /** The course's end-of-course tests (every one written is kept), newest first, with your goes at each. */
    tests: h(z.object({ courseId: id }), (i) => courseTests.listCourseTests(i.courseId)),
    /** The course's end-of-week tests, taken, kept and revised from like the end-of-course ones (ids from weekTestId). */
    weekTests: h(z.object({ courseId: id }), (i) => courseTests.listCourseWeekTests(i.courseId)),
    /** One test: end-of-course, or a week's (weekTestId). */
    courseTest: h(z.object({ testId: id }), (i) => courseTests.getCourseTest(i.testId)),
    renameCourseTest: h(z.object({ testId: id, name: z.string().max(200) }), (i) => {
      const t = courseTests.renameCourseTest(i.testId, i.name)
      market.queueCourseTests(t.course_id)
      return t
    }),
    deleteCourseTest: h(z.object({ testId: id }), (i) => {
      const courseId = courseTests.getCourseTest(i.testId).course_id
      courseTests.deleteCourseTest(i.testId)
      market.queueCourseTests(courseId)
    }),
    /** Save a go in progress as you answer, so you can leave and carry on (null: drop it). */
    saveTestProgress: h(z.object({ testId: id, progress: testProgress.nullable() }), (i) => courseTests.saveTestProgress(i.testId, i.progress)),
    /** Finish a go: kept with what you put and what you guessed. */
    finishCourseTest: h(z.object({ testId: id, progress: testProgress }), (i) => courseTests.finishCourseTest(i.testId, i.progress)),
    /** Say you guessed a question of a finished go (or didn't). */
    setGuessed: h(z.object({ testId: id, attemptId: id, i: z.number().int().min(0), guessed: z.boolean() }), (i) => courseTests.setGuessed(i.testId, i.attemptId, i.i, i.guessed)),
    /** Write a revision guide (a note) from the questions you got wrong or guessed: these ones, or all you haven't since got right. */
    writeRevisionGuide: h(z.object({ courseId: id, keys: z.array(z.string().max(200)).max(500).default([]), testId: id.nullable().default(null), instructions: z.string().max(4000).default('') }), (i) => {
      const c = course.getCourse(i.courseId)
      return startJob('course_revision_guide', `Revision guide: ${c.name}`, (ctx) => courseTests.writeRevisionGuide(i.courseId, { keys: i.keys, testId: i.testId, instructions: i.instructions }, ctx))
    }),
    revisionGuides: h(z.object({ courseId: id }), (i) => courseTests.revisionGuides(i.courseId)),
    deleteRevisionGuide: h(z.object({ courseId: id, guideId: id }), (i) => courseTests.deleteRevisionGuide(i.courseId, i.guideId)),
    /** Example questions kept with the course (text, files and screenshots), for its test and cram papers. */
    examples: h(z.object({ courseId: id }), (i) => examples.listExamples(i.courseId)),
    addExamples: h(z.object({ courseId: id, items: z.array(exampleItem).min(1).max(MAX_EXAMPLE_IMAGES + 30), group: z.enum(['exam', 'code']).optional() }), (i) => examples.addExamples(i.courseId, i.items, i.group)),
    pdfPages: h(z.object({ data: z.string().max(MAX_PAGE_CHARS), max: z.number().int().min(1).max(MAX_EXAMPLE_IMAGES) }), (i) => examples.pdfPages(i.data, i.max)),
    removeExample: h(z.object({ id }), (i) => examples.removeExample(i.id)),
    setTypedExamples: h(z.object({ courseId: id, text: z.string().max(MAX_EXAMPLE_TEXT), group: z.enum(['exam', 'code']).optional() }), (i) => examples.setTypedExamples(i.courseId, i.text, i.group)),
    /** Cram mode: timed past papers, one sitting or a paper a day until the exam. */
    cram: h(z.object({ courseId: id }), (i) => cram.getCram(i.courseId)),
    topicMap: h(z.object({ courseId: id }), (i) => mastery.topicMap(i.courseId)),
    saveCramSetup: h(z.object({ courseId: id, setup: cramSetup }), (i) => cram.saveCramSetup(i.courseId, i.setup)),
    makeCramPlan: h(z.object({ courseId: id, setup: cramSetup }), (i) => cram.makeCramPlan(i.courseId, i.setup)),
    clearCramPlan: h(z.object({ courseId: id }), (i) => cram.clearCramPlan(i.courseId)),
    writeCramPaper: h(z.object({ courseId: id, minutes: z.number().min(CRAM_MINUTES.min).max(CRAM_MINUTES.max), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), diagnostic: z.boolean().optional(), model: examModel }), (i) => {
      const c = course.getCourse(i.courseId)
      return startJob('course_cram', `${i.diagnostic ? 'Diagnostic' : 'Cram paper'}: ${c.name}`, async (ctx) => {
        const r = await cram.writeCramPaper(i.courseId, { minutes: i.minutes, day: i.day, diagnostic: i.diagnostic, model: i.model }, ctx)
        // Up on the marketplace with the course's tests (Settings → Marketplace).
        market.queueCourseTests(i.courseId)
        return r
      })
    }),
    cramResult: h(z.object({ courseId: id, paperId: id, result: cramResult }), (i) => cram.saveCramResult(i.courseId, i.paperId, i.result)),
    deleteCramPaper: h(z.object({ courseId: id, paperId: id }), (i) => {
      const r = cram.deleteCramPaper(i.courseId, i.paperId)
      market.queueCourseTests(i.courseId)
      return r
    }),
    /** "How cooked am I": topics a day to reach your target, for each exam coming up (or one course's). */
    cooked: h(z.object({ courseId: id.optional() }).optional(), (i) => cookedMeters(i?.courseId)),
    /** Worksheets done on paper: photos or a PDF of your answers are handed in on any device, and marked here. */
    worksheets: h(z.object({ courseId: id }), (i) => worksheets.listWorksheets(i.courseId)),
    worksheet: h(z.object({ id }), (i) => worksheets.getWorksheet(i.id)),
    writeWorksheet: h(z.object({ courseId: id, setup: worksheetSetup, model: examModel }), (i) => startWorksheet(i.courseId, i.setup, i.model)),
    renameWorksheet: h(z.object({ id, name: z.string().max(200) }), (i) => {
      const w = worksheets.renameWorksheet(i.id, i.name)
      market.queueCourseTests(w.course_id)
      return w
    }),
    deleteWorksheet: h(z.object({ id }), (i) => {
      const courseId = worksheets.getWorksheet(i.id).course_id
      worksheets.deleteWorksheet(i.id)
      market.queueCourseTests(courseId)
    }),
    worksheetPages: h(z.object({ submissionId: id }), (i) => worksheets.submissionPages(i.submissionId)),
    /** Write a topic's handout (or several topics', a job each). */
    writeHandouts: h(z.object({ topicIds: z.array(id).min(1).max(60), instructions: z.string().max(4000).default('') }), (i) =>
      i.topicIds.map((topicId) => {
        const t = course.getTopic(topicId)
        return startJob('course_handout', `Handout: ${handouts.topicTitle(t)}`, async (ctx) => {
          const r = await handouts.writeHandout(topicId, ctx, i.instructions)
          // Into the same week on the marketplace, when its topic has none.
          void market.shareHandout(topicId).catch((e) => console.warn(`Couldn’t put the handout on the marketplace: ${(e as Error).message}`))
          return r
        })
      })
    ),
    deleteHandout: h(z.object({ topicId: id }), (i) => handouts.deleteHandout(i.topicId)),
    setHandoutMark: h(z.object({ topicId: id, block: z.number().int().min(0).max(1000), got: z.array(z.number().int().min(0)).max(WORKSHEET_MARKS_MAX), go: z.object({ read: z.string().max(MAX_TYPED_CHARS) }).optional() }), (i) => handouts.setHandoutMark(i.topicId, i.block, i.got, i.go)),
    tickHandoutExample: h(z.object({ topicId: id, block: z.number().int().min(0).max(1000), on: z.boolean() }), (i) => handouts.tickHandoutExample(i.topicId, i.block, i.on)),
    setHandoutKnown: h(z.object({ topicId: id, block: z.number().int().min(0).max(1000), on: z.boolean() }), (i) => handouts.setHandoutKnown(i.topicId, i.block, i.on)),
    resetHandout: h(z.object({ topicId: id }), (i) => handouts.resetHandout(i.topicId)),
    /** A tutor for one question of a handout or worksheet (a conversation, streamed). */
    questionHelp: h(
      z.object({
        kind: z.enum(['handout', 'worksheet']),
        id,
        index: z.number().int().min(0).max(1000),
        ask: z.string().min(1).max(4000),
        history: z.array(z.object({ role: z.enum(['me', 'tutor']), content: z.string().max(20_000) })).max(40).default([]),
        streamId
      }),
      (i, c) => handouts.questionHelp({ kind: i.kind, id: i.id, index: i.index }, i.ask, i.history, c.stream(i.streamId) ?? (() => {}))
    ),
    /** The temporary upload page for a question, a whole handout or a worksheet: what its QR code opens. */
    openHandIn: h(handInFor, (i) => handins.openDrop(i)),
    handInState: h(handInFor, (i) => handins.handInState(i)),
    /** Hand in photos or a PDF on this computer instead. */
    handIn: h(handInFor.extend({ note: z.string().max(2000).default(''), pages: z.array(z.object({ name: z.string().max(300), data: z.string().max(MAX_PAGE_CHARS) })).min(1).max(MAX_PAGES) }), (i) => handins.submitHandIn(i, i)),
    markHandIn: h(z.object({ id }), (i) => handins.startMarkingHandIn(i.id)),
    deleteHandIn: h(z.object({ id }), (i) => handins.deleteHandIn(i.id)),
    /** Each question's lasting code, for the handout's PDF. */
    handoutCodes: h(z.object({ topicId: id }), (i) => handins.printCodes(i.topicId)),
    /** What the window has laid out to print, as an A4 PDF: saved where you pick, or put on the upload page for an iPad to open. */
    handoutPdf: h(z.object({ topicId: id, name: z.string().min(1).max(200), footer: z.string().max(300), to: z.enum(['file', 'ipad']) }), async (i, ctx) => {
      const pdf = await paperPdf(ctx, i.footer)
      if (i.to === 'ipad') return handins.sendSheet({ kind: 'handout', id: i.topicId, block: null }, pdf)
      return savePdf(ctx, i.name, pdf)
    }),
    /** All of a week's handouts, laid out together, as one PDF. */
    weekHandoutsPdf: h(z.object({ name: z.string().min(1).max(200), footer: z.string().max(300) }), async (i, ctx) => savePdf(ctx, i.name, await paperPdf(ctx, i.footer))),
    /** Mark a go now: one written on another computer, one that failed, or again. */
    markWorksheet: h(z.object({ submissionId: id }), (i) => startMarking(i.submissionId)),
    setWorksheetMark: h(z.object({ submissionId: id, question: z.number().int().min(0).max(100), got: z.array(z.number().int().min(0)).max(WORKSHEET_MARKS_MAX) }), (i) => worksheets.setWorksheetMark(i.submissionId, i.question, i.got)),
    deleteWorksheetGo: h(z.object({ submissionId: id }), (i) => worksheets.deleteSubmission(i.submissionId)),
    /** A course's coding tests (written by Claude from the weeks picked), newest first. */
    codeTests: h(z.object({ courseId: id }), (i) => codeTests.listCodeTests(i.courseId)),
    codeTest: h(z.object({ testId: id }), (i) => codeTests.getCodeTest(i.testId)),
    /** Claude writes a coding test from the weeks picked, at a difficulty, optionally like your coding example questions. */
    writeCodeTest: h(z.object({ courseId: id, setup: codeTestSetup, model: examModel }), (i) => {
      const c = course.getCourse(i.courseId)
      return startJob('course_code_test', `Coding test: ${c.name}`, (ctx) => codeTests.writeCodeTest(i.courseId, i.setup, ctx, i.model))
    }),
    saveCodeTestProgress: h(z.object({ testId: id, progress: codeTestProgress.nullable() }), (i) => codeTests.saveCodeTestProgress(i.testId, i.progress)),
    finishCodeTest: h(z.object({ testId: id, attempt: codeTestAttempt }), (i) => codeTests.finishCodeTest(i.testId, i.attempt)),
    renameCodeTest: h(z.object({ testId: id, name: z.string().max(200) }), (i) => codeTests.renameCodeTest(i.testId, i.name)),
    deleteCodeTest: h(z.object({ testId: id }), (i) => codeTests.deleteCodeTest(i.testId)),
    /** Write (or write again) a week's coding walkthrough: explain, show, then you try. */
    writeWalkthrough: h(z.object({ weekId: id, topicId: id.optional(), instructions: z.string().max(4000).default('') }), (i) => {
      const c = course.getCourse(course.getCourseIdForWeek(i.weekId))
      const w = c.weeks.find((x) => x.id === i.weekId)!
      const t = i.topicId ? course.getTopic(i.topicId) : null
      return startJob('course_walkthrough', `Walkthrough: ${c.name} · ${t ? (t.content?.title ?? t.plan.title) : w.label}`, (ctx) => walk.writeWalkthrough(i.weekId, ctx, i.instructions, i.topicId))
    }),
    /** Where you've got to in a week's walkthrough. */
    walkProgress: h(z.object({ weekId: id, topicId: id.optional(), progress: z.object({ step: z.number().int().min(0).max(1000), done: z.array(z.number().int().min(0).max(1000)).max(1000) }) }), (i) => walk.saveWalkProgress(i.weekId, i.progress, i.topicId)),
    /** Claude reviews code you wrote for a walkthrough exercise. */
    reviewCode: h(z.object({ weekId: id, topicId: id.optional(), step: z.number().int().min(0), exercise: z.number().int().min(0).max(5), code: z.string().max(50_000) }), (i) => walk.reviewCode(i.weekId, i.step, i.exercise, i.code, i.topicId)),
    /** Ask Claude for help with a walkthrough step or exercise (a conversation, streamed). */
    walkHelp: h(
      z.object({
        weekId: id,
        topicId: id.optional(),
        step: z.number().int().min(0),
        exercise: z.number().int().min(0).max(20).nullable(),
        ask: z.string().min(1).max(4000),
        attempt: z.string().max(50_000).default(''),
        result: z.string().max(10_000).default(''),
        history: z.array(z.object({ role: z.enum(['me', 'tutor']), content: z.string().max(20_000) })).max(40).default([]),
        streamId
      }),
      (i, c) => walk.walkHelp(i.weekId, i.step, i.exercise, i.ask, { topicId: i.topicId, attempt: i.attempt, result: i.result, history: i.history }, c.stream(i.streamId) ?? (() => {}))
    ),
    deleteWalkthrough: h(z.object({ weekId: id, topicId: id.optional() }), (i) => walk.deleteWalkthrough(i.weekId, i.topicId)),
    /**
     * Add new notes to a planned week: files, and/or text you paste (saved as a
     * file in the week). Claude works what's new into the week's topics.
     */
    addNotes: h(z.object({ weekId: id, files: z.array(z.string()).max(200).default([]), text: z.string().max(500_000).default(''), instructions: z.string().max(4000).default('') }), async (i) => {
      const cid = course.getCourseIdForWeek(i.weekId)
      const c = course.getCourse(cid)
      const w = c.weeks.find((x) => x.id === i.weekId)!
      const paths = [...i.files]
      if (i.text.trim()) {
        const dir = mkdtempSync(join(tmpdir(), 'studywise-notes-'))
        const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')
        const file = join(dir, `Notes added ${stamp}.md`)
        writeFileSync(file, i.text)
        paths.push(file)
      }
      if (!paths.length) throw new Error('Paste some notes or add a file first.')
      const before = new Set(course.listFiles(cid).filter((f) => f.week_id === i.weekId).map((f) => f.id))
      const fresh = (await course.addFiles(i.weekId, paths)).filter((f) => !before.has(f.id)).map((f) => f.id)
      if (!fresh.length) throw new Error('None of those files can be added to a week.')
      return startJob('course_update', `Add notes: ${c.name} · ${w.label}`, (ctx) =>
        // Done or not, the week may be ready to publish again (Settings → Marketplace → automatically).
        course.addNotesToWeek(i.weekId, fresh, ctx, i.instructions).finally(() => market.queueAutoPublish(i.weekId))
      )
    }),
    /** Write topics at one or more levels of detail (all levels are kept). No levels: write the level shown again. */
    /** keepShown: written topics keep showing their current notes; the new levels go alongside (a quick review, say). minutes: quick revision's time per topic. */
    write: h(z.object({ topicIds: z.array(id).min(1).max(200), instructions: z.string().max(4000).default(''), levels: z.array(z.enum(NOTE_LEVELS)).max(NOTE_LEVELS.length).default([]), keepShown: z.boolean().default(false), minutes: z.number().int().min(QUICK_MINUTES.min).max(QUICK_MINUTES.max).optional() }), (i) => {
      const topics = i.topicIds.map((tid) => course.getTopic(tid)).filter((t) => t.status !== 'writing')
      return topics.map((t) =>
        startJob('course_topic', `Topic: ${t.plan.title}`, (ctx) =>
          // Done or not, the week may be ready to publish (Settings → Marketplace → automatically).
          course.writeTopic(t.id, ctx, i.instructions, i.levels, i.keepShown, i.minutes).finally(() => market.queueAutoPublish(t.week_id))
        )
      )
    }),
    /** Show a topic at another level of detail it's written at. */
    setLevel: h(z.object({ topicId: id, level: z.enum(NOTE_LEVELS) }), (i) => course.setTopicLevel(i.topicId, i.level)),
    /** Your note to the AI about the course, put into every prompt for it. */
    setNote: h(z.object({ courseId: id, note: z.string().max(4000) }), (i) => course.setCourseNote(i.courseId, i.note)),
    /** What kind of course it is (theory, practical/coding, formula/method heavy): every prompt tailors to it. */
    setFocus: h(z.object({ courseId: id, focus: z.array(z.enum(COURSE_FOCUSES)).max(COURSE_FOCUSES.length) }), (i) => course.setCourseFocus(i.courseId, i.focus)),
    topic: h(z.object({ id }), (i) => course.getTopic(i.id)),
    rateCard: h(z.object({ topicId: id, front: z.string().min(1), cardId: z.string().optional(), rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) }), (i) =>
      course.rateTopicCard(i.topicId, i.front, i.rating, i.cardId)
    ),
    figure: h(z.object({ fileId: id, page: z.number().int().min(1) }), (i) => course.figureUrl(i.fileId, i.page)),
    progress: h(
      z.object({
        topicId: id,
        progress: z.object({
          section: z.number().int().min(0),
          done: z.boolean(),
          answered: z.number().int().min(0),
          correct: z.number().min(0),
          checkScore: z.number().nullable(),
          checkTotal: z.number().nullable(),
          lastStudied: z.string().nullable(),
          step: z.object({ kind: z.enum(['notes', 'cards', 'q']), section: z.number().int().min(0), index: z.number().int().min(0).optional() }).nullable().optional(),
          marked: z.boolean().optional(),
          knowFailed: z.boolean().optional()
        })
      }),
      (i) => course.saveProgress(i.topicId, i.progress)
    ),
    resetProgress: h(z.object({ topicId: id }), (i) => course.resetTopicProgress(i.topicId)),
    mark: h(z.object({ courseId: id, question: CourseQuestion, answer: z.string().max(20000), topicId: z.string().optional() }), (i) => {
      if (i.question.type !== 'explain') throw new Error('Only explain questions are marked by Claude')
      return course.markExplain(i.courseId, i.question, i.answer, i.topicId)
    }),
    recall: h(z.object({ courseId: id, excludeTopicId: id, exclude: z.array(z.string()).max(500).default([]) }), (i) => course.recallCard(i.courseId, i.excludeTopicId, i.exclude)),
    recallReview: h(z.object({ cardId: id, knew: z.boolean() }), (i) => course.recallReview(i.cardId, i.knew)),
    saveNote: h(z.object({ topicId: id }), (i) => course.syncTopicNote(i.topicId)),
    rename: h(z.object({ id, name: z.string().min(1).max(200) }), (i) => course.renameCourse(i.id, i.name)),
    due: h(z.object({ courseId: id }), (i) => course.dueCards(i.courseId)),
    deckSettings: h(z.object({ courseId: id }), (i) => course.courseDeckSettings(i.courseId)),
    setDeckSettings: h(
      z.object({ courseId: id, extra_instructions: z.string().max(10000), model_overrides: z.record(z.string(), ModelChoice), thresholds: Thresholds.nullable() }),
      (i) => course.setCourseDeckSettings(i.courseId, { extra_instructions: i.extra_instructions, model_overrides: i.model_overrides, thresholds: i.thresholds })
    ),
    delete: h(z.object({ id, keepDeck: z.boolean().default(false) }), (i) => course.deleteCourse(i.id, i.keepDeck)),
    /** One week as a .studyweek file to send to someone. */
    exportWeek: h(z.object({ weekId: id }), async (i, ctx) => {
      const c = course.getCourse(course.getCourseIdForWeek(i.weekId))
      const w = c.weeks.find((x) => x.id === i.weekId)!
      const file = await pickSave(winOf(ctx), weekShare.weekFileName(c.name, w.label), [{ name: 'Shared Studywise week', extensions: [weekShare.WEEK_EXT] }])
      if (!file) return null
      return { file, ...(await weekShare.exportWeek(i.weekId, file)) }
    }),
    /** Pick a shared week (unless given) and say what's in it. */
    previewWeek: h(z.object({ file: z.string().optional() }).optional(), async (i, ctx) => {
      const [file] = i?.file ? [i.file] : await pickFiles(winOf(ctx), [{ name: 'Shared Studywise week', extensions: [weekShare.WEEK_EXT] }], false)
      if (!file) return null
      return { file, ...(await weekShare.previewWeek(file)) }
    }),
    /** Add a shared week to one of your courses, or to a new course. `market`: it's that marketplace week (to remember you have it). */
    importWeek: h(
      z.object({
        file: z.string().min(1),
        courseId: z.string().nullable(),
        weekId: z.string().optional(),
        market: z.object({ id, mine: z.boolean(), courseId: z.string().optional() }).optional(),
        /** Levels of detail to bring in (every level when missing). */
        levels: z.array(z.enum(NOTE_LEVELS)).min(1).optional()
      }),
      async (i) => {
        const r = await weekShare.importWeek(i.file, i.weekId ? { weekId: i.weekId } : i.courseId ? { courseId: i.courseId } : { newCourse: true }, { levels: i.levels })
        if (i.market) market.recordAdded(i.market.id, r.weekId, i.market.mine, i.market.courseId)
        return r
      }
    ),
    /** Which of a week's (or a topic's) recall cards aren't worth keeping. Only card text is sent. */
    /** `cut`: also cut the cards down to the key content, by that much. */
    /** `instructions`: text you pasted to steer it (e.g. the week's spec), sent with the cards and the week's material. */
    suggestTrim: h(
      z.union([
        z.object({ weekId: id, topicId: z.string().optional(), cut: z.enum(CARD_CUTS).optional(), instructions: z.string().max(course.TRIM_INSTRUCTIONS_MAX).optional() }),
        z.object({ courseId: id, cut: z.enum(CARD_CUTS).optional(), instructions: z.string().max(course.TRIM_INSTRUCTIONS_MAX).optional() })
      ]),
      (i) => course.suggestTrim(i)
    ),
    /** Remove recall cards you picked, from the deck and from their topics. */
    removeCards: h(z.object({ cardIds: z.array(id).max(2000) }), (i) => course.removeTopicCards(i.cardIds)),
    /** Turn a week's recall on or off (its cards stay). */
    setWeekRecall: h(z.object({ weekId: id, on: z.boolean() }), (i) => course.setWeekRecall(i.weekId, i.on)),
    /** Mark a week as a priority, learnt, revised, one you're struggling with, or how confident you are (1-5, null clears it). */
    setWeekTrack: h(
      z.object({ weekId: id, priority: z.boolean().optional(), learnt: z.boolean().optional(), revised: z.boolean().optional(), struggling: z.boolean().optional(), confidence: z.number().int().min(1).max(5).nullable().optional() }),
      ({ weekId, ...t }) => course.setWeekTrack(weekId, t)
    ),
    /** Mark a topic as one you're struggling with, or not. */
    setTopicStruggling: h(z.object({ topicId: id, on: z.boolean() }), (i) => course.setTopicStruggling(i.topicId, i.on)),
    /** Every course's weeks (with what you've marked and what's due), and the decks outside courses. */
    tracker: h(none, () => course.tracker()),
    /** Due cards from the decks you picked, priority weeks first. */
    reviewCards: h(z.object({ deckIds: z.array(id).max(2000) }), (i) => course.reviewCards(i.deckIds)),
    /** Public or private on the marketplace. Going private takes down what's published. */
    setVisibility: h(z.object({ courseId: id, private: z.boolean() }), (i) => market.setCourseVisibility(i.courseId, i.private)),
    setWeekVisibility: h(z.object({ weekId: id, private: z.boolean() }), (i) => market.setWeekVisibility(i.weekId, i.private)),
    /** Set or clear a course's exam date (YYYY-MM-DD). */
    setExamDate: h(z.object({ courseId: id, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }), (i) => course.setExamDate(i.courseId, i.date))
  },

  /** The course marketplace (a separate site): browse, publish, add, and the "already made" check. */
  market: {
    status: h(none, () => market.marketStatus()),
    configure: h(z.object({ url: z.string().max(500), key: z.string().max(500).nullable().optional() }), async (i) => {
      const r = await market.configure(i)
      profile.rememberName(r.user)
      return r
    }),
    disconnect: h(none, () => market.disconnect()),
    test: h(none, async () => {
      const r = await market.test()
      profile.rememberName(r.user)
      return r
    }),
    courses: h(z.object({ q: z.string().max(200).optional(), sort: z.enum(['recent', 'popular']).optional() }).optional(), (i) => market.listCourses(i ?? {})),
    course: h(z.object({ id }), (i) => market.getCourse(i.id)),
    /** Add a whole-course test from a marketplace course to one of your courses (once). */
    addCourseTest: h(z.object({ courseId: id, testId: id, into: id, author: z.string().max(100).optional() }), (i) => market.addCourseTest(i.courseId, i.testId, i.into, i.author)),
    mine: h(none, () => market.mine()),
    published: h(none, () => market.publishedWeeks()),
    /** Marketplace weeks you already have here (added or published from here), by marketplace week id. */
    copies: h(none, () => market.copies()),
    /** Which of your courses each marketplace course's weeks go into (remembered), by marketplace course id. */
    linkedCourses: h(z.object({ ids: z.array(id).max(500) }), (i) => market.linkedCourses(i.ids)),
    addedCourseTests: h(z.object({ courseId: id }), (i) => market.addedCourseTests(i.courseId)),
    /** What's new on the marketplace for courses you've added from it (the Marketplace badge). */
    news: h(none, () => market.news()),
    /** You opened a marketplace course: what's on it stops counting as new. */
    seeNews: h(z.object({ id }), async (i) => market.seeNews(await market.getCourse(i.id))),
    publish: h(z.object({ weekId: id }), (i) => market.publish(i.weekId)),
    /** Weeks that can be published (every course's, or one course's), and which are new, changed or already up to date. */
    publishable: h(z.object({ courseId: z.string().optional() }).optional(), (i) => market.publishPlan(i?.courseId)),
    /** Publish the new and changed ones as a job (it can take a while with slides to upload). Up-to-date weeks aren't uploaded again. */
    publishAll: h(z.object({ courseId: z.string().optional(), weekIds: z.array(id).max(2000).optional() }).optional(), async (i) => {
      // Just the weeks you picked, when you picked some.
      const picked = i?.weekIds ? new Set(i.weekIds) : null
      const weeks = (await market.publishPlan(i?.courseId)).filter((w) => w.state !== 'same' && (!picked || picked.has(w.weekId)))
      if (!weeks.length) throw new Error('Everything is already on the marketplace and up to date.')
      const title = i?.courseId ? `Publish ${weeks[0].course}` : `Publish ${weeks.length} week${weeks.length === 1 ? '' : 's'}`
      return startJob('other', title, (ctx) => market.publishMany(weeks, ctx))
    }),
    remove: h(z.object({ id }), (i) => market.remove(i.id)),
    report: h(z.object({ id, reason: z.enum(['wrong', 'copyright', 'spam', 'offensive', 'other']), note: z.string().max(1000).default('') }), (i) => market.report(i.id, i.reason, i.note)),
    announcement: h(none, () => market.announcement()),
    /** The server's terms of use, and whether you still have to accept them (it refuses everything else until you do). */
    terms: h(none, () => market.terms()),
    /** Accept them; cloud sync starts again straight away. */
    acceptTerms: h(z.object({ version: z.string().min(1).max(40) }), async (i) => {
      await market.acceptTerms(i.version)
      if (syncCloud.cloudStatus().on) void syncCloud.syncNow().catch(() => {})
    }),
    /** Merge several people's copies of the same week into one for everyone (a job: it downloads each copy). */
    merge: h(z.object({ ids: z.array(id).min(2).max(30), label: z.string().max(200) }), (i) => {
      // Merging needs Claude to combine the versions: not in offline mode.
      assertCanMerge()
      return startJob('other', `Merge ${i.label}`, (ctx) => market.mergeRemote(i.ids, ctx))
    }),
    /** Download a published week; returns a .studyweek file to preview and import. */
    download: h(z.object({ id }), async (i) => {
      const file = await market.download(i.id)
      return { file, ...(await weekShare.previewWeek(file)) }
    }),
    /** Bring a week you added up to date with its newer version, in place: your progress and card reviews stay. */
    update: h(
      z.object({ id, mine: z.boolean(), courseId: z.string().optional(), levels: z.array(z.enum(NOTE_LEVELS)).min(1).optional() }),
      (i) => market.updateFromMarket(i.id, { mine: i.mine, marketCourseId: i.courseId, levels: i.levels })
    ),
    similar: h(z.object({ weekId: id }), (i) => market.similar(i.weekId)),
    /** What downloading these courses (all their weeks, or the ones you don't have) would add, and where. */
    planAdd: h(addCourses, (i) => market.planAdds(i.targets, i.mode, !!i.onlyMine)),
    /** Download them as a job. */
    addMany: h(addCourses, async (i) => {
      const plans = await market.planAdds(i.targets, i.mode, !!i.onlyMine)
      const n = plans.reduce((s, p) => s + p.items.length, 0)
      if (!n) throw new Error('You already have every one of those weeks.')
      const title = plans.length === 1 ? `Download ${plans[0].name}` : `Download ${n} weeks`
      return startJob('other', title, (ctx) => market.addPlanned(plans, ctx, i.levels))
    }),

    // Requests for weeks nobody has made, and tasks: donating your AI usage to make them (services/marketTasks).
    requests: h(z.object({ courseId: z.string().optional() }).optional(), (i) => marketTasks.listRequests(i?.courseId)),
    /** Ask for a week (or vote for it, if someone already asked). */
    ask: h(
      z.object({ courseId: z.string().optional(), course: z.object({ name: z.string().min(1).max(200), module: z.string().max(200).optional(), level: z.string().max(200).optional() }).optional(), number: z.number().int() }),
      (i) => marketTasks.askForWeek(i)
    ),
    /** Ask for the rest of a published week to be written. */
    askFinish: h(z.object({ weekId: id }), (i) => marketTasks.askToFinish(i.weekId)),
    linkedWeek: h(z.object({ weekId: id }), (i) => market.linkedRemoteWeek(i.weekId)),
    shareWalkthrough: h(z.object({ weekId: id, remoteWeekId: id.optional() }), (i) => market.shareWalkthrough(i.weekId, i.remoteWeekId)),
    askWalk: h(z.object({ weekId: id }), (i) => marketTasks.askForWalkthrough(i.weekId)),
    /** Your weeks someone else could make or finish for you. */
    askable: h(none, () => marketTasks.askableWeeks()),
    /** Ask for help with one of your own weeks: its plan, files or published topics go up with the request. */
    askMine: h(z.object({ weekId: id }), (i) => marketTasks.askForMyWeek(i.weekId)),
    vote: h(z.object({ id, on: z.boolean() }), (i) => marketTasks.vote(i.id, i.on)),
    removeRequest: h(z.object({ id }), (i) => marketTasks.removeRequest(i.id)),
    /** Upload slides for a requested week (picked with app.pickFiles). */
    addRequestFiles: h(z.object({ id, files: z.array(z.string()).min(1).max(60) }), (i) => marketTasks.addRequestFiles(i.id, i.files)),
    removeRequestFile: h(z.object({ id, fileId: id }), (i) => marketTasks.removeRequestFile(i.id, i.fileId)),
    /** Admins: mark a week of a marketplace course as having no content (no lectures), so it's never asked for or handed out. */
    setNoContent: h(z.object({ courseId: id, number: z.number().int().min(1).max(12), on: z.boolean() }), (i) => market.setNoContent(i.courseId, i.number, i.on)),
    setHandouts: h(z.object({ courseId: id, on: z.boolean() }), (i) => market.setHandouts(i.courseId, i.on)),
    /** Your courses' missing weeks (asked for automatically unless that's off), and requests for your courses that need slides. */
    missing: h(none, () => marketTasks.missingWeeks()),
    setAutoRequest: h(z.object({ on: z.boolean() }), (i) => marketTasks.setAutoRequest(i.on)),
    /** Send the slides in one of your weeks with a request (asking for the week first if needed). */
    shareSlides: h(z.object({ weekId: id, requestId: z.string().optional() }), (i) => marketTasks.shareSlides(i)),
    /** Ask for one of your missing weeks with slides you picked. */
    askWithFiles: h(z.object({ courseId: id, number: z.number().int(), files: z.array(z.string()).max(60) }), (i) => marketTasks.askWithFiles(i)),
    /** Today's task (one a day at most), and whether you get tasks. */
    task: h(none, () => marketTasks.todayTask()),
    skipTask: h(z.object({ id }), (i) => marketTasks.skipTask(i.id)),
    setTasks: h(z.object({ on: z.boolean() }), (i) => marketTasks.setTasksOn(i.on)),
    /** Make a wanted week now (anyone's): it becomes your task, made with your AI and published (a job). */
    make: h(z.object({ id, title: z.string().max(300) }), async (i) => {
      const task = await marketTasks.takeRequest(i.id)
      return startJob('other', `Task: ${i.title}`, (ctx) => marketTasks.runTask(task.id, ctx))
    }),
    /** Make today's task with your AI and publish it (a job). */
    startTask: h(z.object({ id, title: z.string().max(300) }), (i) => startJob('other', `Task: ${i.title}`, (ctx) => marketTasks.runTask(i.id, ctx))),
    /** Add one week you asked for that's done (the "ready" card's Add): where it went. */
    addReady: h(z.object({ id }), (i) => marketTasks.addReady(i.id)),
    /** The card's Not now: added at the next sync instead. */
    notNow: h(z.object({ id }), (i) => marketTasks.notNow(i.id)),
    /** Add the weeks you asked for that are done now (it also runs after each cloud sync). */
    deliver: h(none, () => marketTasks.deliverRequested({ force: true })),
    /** Topics that failed to write (any level), or weeks whose planning failed: filled from someone's published copy, when there is one. Run when a course opens. */
    fillFailed: h(z.object({ courseId: id }), (i) => marketFill.fillFailed(i.courseId)),
    /** What writing a section takes of your 5-hour limit (null without one: Ollama). */
    usageRate: h(none, () => usageEstimate.usageRate())
  },
  /** Deadlines from a spreadsheet you upload, and your own tasks to tick off (Home, when Settings → Home says so). */
  deadlines: {
    list: h(none, () => deadlines.listDeadlines()),
    /** Pick a spreadsheet (unless given) and read its deadlines; null when nothing was picked. */
    import: h(z.object({ file: z.string().optional() }).optional(), async (i, ctx) => {
      const [file] = i?.file ? [i.file] : await pickFiles(winOf(ctx), [{ name: 'Spreadsheet of deadlines', extensions: ['xlsx', 'csv'] }], false)
      return file ? deadlines.importDeadlines(file) : null
    }),
    setDone: h(z.object({ id, done: z.boolean() }), (i) => deadlines.setDeadlineDone(i.id, i.done)),
    clear: h(none, () => deadlines.clearDeadlines()),
    addTask: h(z.object({ text: z.string().min(1).max(300) }), (i) => deadlines.addTask(i.text)),
    setTaskDone: h(z.object({ id, done: z.boolean() }), (i) => deadlines.setTaskDone(i.id, i.done)),
    removeTask: h(z.object({ id }), (i) => deadlines.removeTask(i.id)),
    clearDoneTasks: h(none, () => deadlines.clearDoneTasks())
  },
  /** Your profile: picture, name, experience, coins, pets, achievements and the leaderboards. */
  profile: {
    get: h(none, () => profile.getState()),
    /** The Stats tab: the last 12 weeks, where XP and coins came from, records, level dates. */
    stats: h(none, () => profile.getStats()),
    /** Opening the app: today's login coins, and anything owed. */
    checkIn: h(none, () => {
      // Walkthroughs gone through before they counted: their coding topics are done (once), and the experience comes with the check-in.
      walk.catchUpWalkthroughs()
      const r = profile.checkIn()
      // Then, in the background: coins for downloads of weeks you've shared since last time.
      void profileBoard.checkDownloads().catch(() => {})
      return r
    }),
    /** Got through a whole flashcard review. */
    deckDone: h(z.object({ key: z.string().min(1).max(300), name: z.string().max(300), reviewed: z.number().int().min(0).max(100_000) }), (i) => profile.deckDone(i.key, i.name, i.reviewed)),
    /** Finished a coding test. */
    codeTestDone: h(z.object({ courseId: id, score: z.number().int().min(0).max(1000), total: z.number().int().min(1).max(1000) }), (i) => profile.codeTestDone(i.courseId, i.score, i.total)),
    setPrefs: h(
      z.object({
        enabled: z.boolean().optional(),
        avatar: z.string().min(1).max(300).optional(),
        // A built-in banner's id, or a banner you uploaded (a studywise-file:// URL).
        banner: z.string().min(1).max(300).optional(),
        nameStyle: z.string().min(1).max(50).optional(),
        activePet: z.string().max(100).nullable().optional(),
        leaderboard: z.boolean().optional()
      }),
      (i) => {
        const state = profile.setPrefs(i)
        // A new picture or banner, or leaving or joining the leaderboards, shows there straight away.
        if (i.avatar !== undefined || i.banner !== undefined || i.leaderboard !== undefined || i.enabled !== undefined) profileBoard.pushNow()
        return state
      }
    ),
    buyEgg: h(z.object({ kind: z.enum(EGG_KINDS) }), (i) => profile.buyEgg(i.kind)),
    renamePet: h(z.object({ id, name: z.string().max(60) }), (i) => profile.renamePet(i.id, i.name)),
    found: h(none, () => profile.found()),
    /** Your marketplace name. */
    whoami: h(none, () => profileBoard.whoami()),
    leaderboard: h(none, () => profileBoard.leaderboard()),
    /** Someone's profile, opened from the leaderboard. */
    player: h(z.object({ name: z.string().regex(/^[a-z0-9_-]{2,32}$/) }), (i) => profileBoard.player(i.name))
  },
  stats: {
    /** Time studied, topics and card stats for the home page. */
    home: h(none, () => repo.homeStats()),
    /** Seconds spent studying since the last call (sent every minute or so while you study). */
    addTime: h(z.object({ seconds: z.number().min(0).max(600) }), (i) => repo.addStudyTime(i.seconds))
  },

  sync: {
    status: h(none, () => syncServer.syncStatus()),
    setEnabled: h(z.object({ enabled: z.boolean() }), (i) => syncServer.setSyncEnabled(i.enabled)),
    pairCode: h(none, () => syncServer.newPairCode()),
    unpair: h(z.object({ id }), (i) => syncServer.unpair(i.id)),
    // This computer syncing with another computer.
    linkStatus: h(none, () => syncLink.linkStatus()),
    link: h(z.object({ address: z.string().min(1).max(200), code: z.string().min(1).max(20) }), (i) => syncLink.link(i.address, i.code)),
    unlink: h(none, () => syncLink.unlink()),
    linkNow: h(none, () => syncLink.syncNow()),
    // Syncing and backing up through the cloud (the marketplace server).
    cloudStatus: h(none, () => syncCloud.cloudStatus()),
    cloudSet: h(z.object({ on: z.boolean() }), (i) => syncCloud.setCloud(i.on)),
    cloudNow: h(none, () => syncCloud.syncNow()),
    cloudInfo: h(none, () => syncCloud.cloudInfo()),
    cloudDelete: h(none, () => syncCloud.deleteCloudCopy()),
    /** For a paired phone (through /rpc): the cloud's address and key, so it syncs through the cloud too. */
    cloudCredentials: h(none, () => syncCloud.cloudCredentials())
  },

  jobs: {
    list: h(none, () => listJobs()),
    get: h(z.object({ id }), (i) => getJob(i.id)),
    cancel: h(z.object({ id }), (i) => cancelJob(i.id)),
    cancelAll: h(none, () => listJobs().forEach((j) => j.status === 'running' && cancelJob(j.id))),
    clear: h(none, () => clearFinishedJobs())
  },

  learn: {
    settings: h(z.object({ deckId: id }), (i) => learn.settingsFor(i.deckId)),
    saveSettings: h(z.object({ deckId: id, settings: LearnSettings }), (i) => repo.updateDeck(i.deckId, { learn_settings: i.settings }).learn_settings),
    start: h(z.object({ deckId: id, cardIds: z.array(z.string()).optional() }), (i) => learn.startSession(i.deckId, i.cardIds)),
    batch: h(z.object({ sessionId: id, batch: z.number().int().min(0) }), (i) => learn.getBatch(i.sessionId, i.batch)),
    submit: h(z.object({ sessionId: z.string().nullable(), deckId: id, question: LearnQuestionSchema, answer: LearnAnswerSchema, retry: z.boolean().optional() }), (i) => learn.submitAnswer(i.sessionId, i.deckId, i.question, i.answer, i.retry)),
    override: h(z.object({ attemptId: id }), (i) => learn.overrideAttempt(i.attemptId)),
    undoOverride: h(z.object({ attemptId: id }), (i) => learn.undoOverride(i.attemptId)),
    feedback: h(z.object({ attemptId: id }), (i) => learn.feedbackFor(i.attemptId)),
    hint: h(z.object({ cardId: id, question: LearnQuestionSchema, index: z.number().int().min(0).max(1), previous: z.array(z.string()) }), (i) => learn.hintFor(i.cardId, i.question, i.index, i.previous)),
    regenerate: h(z.object({ deckId: id, question: LearnQuestionSchema }), (i) => learn.regenerateQuestion(i.deckId, i.question)),
    end: h(z.object({ sessionId: id }), (i) => learn.endSession(i.sessionId)),
    texts: h(z.object({ question: LearnQuestionSchema, answer: LearnAnswerSchema.optional() }), (i) => ({
      question: learn.questionText(i.question),
      expected: learn.expectedText(i.question),
      answer: i.answer ? learn.answerText(i.question, i.answer) : null
    }))
  },

  explain: {
    run: h(z.object({ ctx: ExplainCtx, mode: z.string(), explanationId: z.string().nullable(), streamId }), (i, c) => explain.explain(i.ctx, i.mode, i.explanationId, c.stream(i.streamId) ?? (() => {}))),
    chat: h(z.object({ explanationId: id, message: z.string().min(1), streamId }), (i, c) => explain.chat(i.explanationId, i.message, c.stream(i.streamId) ?? (() => {}))),
    history: h(z.object({ cardId: id }), (i) => explain.historyForCard(i.cardId)),
    saveToCard: h(z.object({ cardId: id, text: z.string() }), (i) => repo.updateCard(i.cardId, { explanation: i.text }))
  },

  actions: {
    list: h(none, () => presets.listActions()),
    save: h(CustomAction.partial().extend({ name: z.string().min(1), prompt: z.string().min(1) }), (i) => presets.saveAction(i)),
    delete: h(z.object({ id }), (i) => presets.deleteAction(i.id)),
    run: h(z.object({ actionId: id, ctx: ExplainCtx, streamId }), (i, c) => explain.runAction(i.actionId, i.ctx, c.stream(i.streamId) ?? (() => {})))
  },

  presets: {
    tasks: h(none, () => TASKS.map((t) => TASK_INFO[t])),
    list: h(z.object({ task: z.string().optional() }).optional(), (i) => presets.listPresets(i?.task)),
    get: h(z.object({ id }), (i) => presets.getPreset(i.id)),
    update: h(z.object({ id, patch: z.object({ name: z.string().optional(), system: z.string().optional(), user_template: z.string().optional(), output_mode: OutputMode.optional() }) }), (i) =>
      presets.updatePreset(i.id, i.patch)
    ),
    duplicate: h(z.object({ id, name: z.string().optional() }), (i) => presets.duplicatePreset(i.id, i.name)),
    setDefault: h(z.object({ id }), (i) => presets.setDefaultPreset(i.id)),
    delete: h(z.object({ id }), (i) => presets.deletePreset(i.id)),
    reset: h(z.object({ id }), (i) => presets.resetPreset(i.id)),
    versions: h(z.object({ id }), (i) => presets.presetVersions(i.id)),
    preview: h(
      z.object({ id, vars: z.record(z.string(), z.unknown()), override: z.object({ system: z.string(), user_template: z.string(), output_mode: OutputMode }).optional() }),
      (i) => {
        const p = presets.getPreset(i.id)
        const r = renderPrompt({ task: p.task as TaskId, presetId: p.id, vars: i.vars, presetOverride: i.override })
        return { system: r.system, prompt: r.prompt, mode: r.mode, model: r.model }
      }
    ),
    testRun: h(
      z.object({ id, vars: z.record(z.string(), z.unknown()), override: z.object({ system: z.string(), user_template: z.string(), output_mode: OutputMode }).optional(), streamId }),
      async (i, c) => {
        const p = presets.getPreset(i.id)
        const started = Date.now()
        try {
          const r = await runAI({ task: p.task as TaskId, presetId: p.id, vars: i.vars, presetOverride: i.override, onDelta: c.stream(i.streamId) })
          return { ok: true, raw: r.text, parsed: r.data, ms: Date.now() - started, model: r.model }
        } catch (e) {
          return { ok: false, raw: '', parsed: null, error: friendlyError(e), ms: Date.now() - started, model: null }
        }
      }
    ),
    exportFile: h(none, async (_i, ctx) => {
      const file = await pickSave(winOf(ctx), 'studywise-presets.json', [{ name: 'JSON', extensions: ['json'] }])
      if (!file) return null
      writeFileSync(file, JSON.stringify(presets.exportPresets(), null, 2))
      return file
    }),
    importFile: h(none, async (_i, ctx) => {
      const [file] = await pickFiles(winOf(ctx), [{ name: 'JSON', extensions: ['json'] }], false)
      if (!file) return null
      return presets.importPresets(JSON.parse(readFileSync(file, 'utf8')))
    })
  },

  models: {
    get: h(z.object({ provider: AiProvider.optional() }).optional(), (i) => models.globalModels(i?.provider)),
    set: h(z.object({ task: z.enum(TASKS), choice: ModelChoice, provider: AiProvider.optional() }), (i) => models.setGlobalModel(i.task, i.choice, i.provider)),
    reset: h(z.object({ provider: AiProvider.optional() }).optional(), (i) => models.resetGlobalModels(i?.provider)),
    test: h(z.object({ model: z.string().min(1), effort: z.string().nullable().optional(), provider: AiProvider.optional() }), async (i) => {
      const started = Date.now()
      try {
        const provider = i.provider ?? models.activeProvider()
        const r = await runAI<string>({ task: 'note_simplify', vars: { source_text: 'Reply with exactly: ok', title: 'test', instructions: 'Reply with the single word ok.' }, model: { model: i.model, effort: i.effort ?? null, provider } })
        return { ok: true, reply: r.text.slice(0, 200), ms: Date.now() - started }
      } catch (e) {
        return { ok: false, reply: friendlyError(e), ms: Date.now() - started }
      }
    })
  },

  ollama: {
    status: h(none, () => ollama.ollamaStatus()),
    /** apiKey: a string sets it, null removes it, undefined leaves it alone. */
    setConfig: h(z.object({ baseUrl: z.string().max(500).optional(), apiKey: z.string().max(500).nullable().optional(), numCtx: z.number().int().min(2048).max(1_048_576).optional() }), (i) => {
      if (i.baseUrl !== undefined) {
        const url = i.baseUrl.trim() || ollama.OLLAMA_CLOUD_URL
        if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new Error('The Ollama address should start with http:// or https://')
        repo.setSetting('ollama.baseUrl', url)
      }
      if (i.apiKey !== undefined) ollama.setOllamaKey(i.apiKey)
      if (i.numCtx !== undefined) repo.setSetting('ollama.numCtx', i.numCtx)
      return ollama.ollamaStatus()
    }),
    models: h(z.object({ refresh: z.boolean().optional() }).optional(), (i) => ollama.listOllamaModels(!!i?.refresh)),
    /** Star or unstar a model. Starred models are listed first everywhere. */
    saveModel: h(z.object({ model: z.string().min(1).max(200), saved: z.boolean() }), (i) => {
      const cur = repo.getSetting<string[]>('ollama.savedModels', []).filter((m) => m !== i.model)
      repo.setSetting('ollama.savedModels', i.saved ? [...cur, i.model] : cur)
      return ollama.ollamaStatus()
    }),
    setDefault: h(z.object({ model: z.string().max(200) }), (i) => {
      repo.setSetting('ollama.defaultModel', i.model.trim())
      return ollama.ollamaStatus()
    })
  },

  /** Voice mode: ElevenLabs reads notes cards and explanations aloud. */
  voice: {
    status: h(none, () => voice.voiceStatus()),
    setConfig: h(
      z.object({
        apiKey: z.string().max(500).nullable().optional(),
        enabled: z.boolean().optional(),
        autoplay: z.boolean().optional(),
        voiceId: z.string().max(100).optional(),
        model: z.string().max(100).optional(),
        autoTag: z.boolean().optional(),
        prompt: z.string().max(4000).optional()
      }),
      (i) => voice.setVoiceConfig(i)
    ),
    voices: h(none, () => voice.listVoices()),
    speak: h(
      z.object({
        text: z.string().min(1).max(5000),
        model: z.string().max(100).optional(),
        voiceId: z.string().max(100).optional(),
        /** Lets the page cancel it (voice.cancel) when it moves on. */
        requestId: z.string().max(64).optional(),
        /** The first piece of a card: auto-tagging gets less time, so it starts playing sooner. */
        first: z.boolean().optional()
      }),
      (i) => voice.speak(i.text, { model: i.model, voiceId: i.voiceId, requestId: i.requestId, first: i.first })
    ),
    cancel: h(z.object({ requestId: z.string().max(64) }), (i) => voice.cancelSpeak(i.requestId))
  },

  ai: {
    status: h(none, () => ({ provider: models.activeProvider(), ollama: ollama.ollamaStatus() })),
    setProvider: h(z.object({ provider: AiProvider }), (i) => {
      models.setActiveProvider(i.provider)
      return { provider: models.activeProvider(), ollama: ollama.ollamaStatus() }
    }),
    calls: h(z.object({ limit: z.number().int().min(1).max(2000).optional() }).optional(), (i) => repo.listAiCalls(i?.limit ?? 300)),
    summary: h(none, () => repo.aiUsageSummary()),
    queue: h(none, () => ({ running: aiQueue.running, waiting: aiQueue.waiting })),
    limits: h(none, () => getUsage()),
    /** One tiny Haiku call, just to get fresh plan-usage numbers. */
    refreshLimits: h(none, () => refreshPlanUsage())
  },

  io: {
    importCards: h(z.object({ deckId: id, files: z.array(z.string()).optional() }), async (i, ctx) => {
      const files = i.files?.length ? i.files : await pickFiles(winOf(ctx), [{ name: 'Cards', extensions: CARD_EXTENSIONS }])
      let n = 0
      for (const f of files) n += await importCardsFromFile(f, i.deckId)
      return n
    }),
    importDeck: h(z.object({ files: z.array(z.string()).max(200).optional() }).optional(), async (i, ctx) => {
      const files = i?.files?.length ? i.files : await pickFiles(winOf(ctx), [{ name: 'Cards (StudySmarter, Anki, CSV, JSON)', extensions: CARD_EXTENSIONS }])
      const created: string[] = []
      for (const f of files) {
        if (anki.isAnkiFile(f)) {
          created.push(...(await importAnki(f, null)).deckIds)
          continue
        }
        let name = basename(f, extname(f))
        if (extname(f).toLowerCase() === '.json') {
          try {
            name = io.DeckJson.parse(JSON.parse(readFileSync(f, 'utf8'))).name
          } catch {
            /* keep file name */
          }
        }
        const deck = repo.createDeck({ name })
        await importCardsFromFile(f, deck.id)
        created.push(deck.id)
      }
      return created
    }),
    exportDeck: h(z.object({ deckId: id, format: z.enum(['txt', 'xlsx', 'json', 'csv']) }), async (i, ctx) => {
      const deck = repo.getDeck(i.deckId)
      const cards = repo.listCards(i.deckId)
      const file = await pickSave(winOf(ctx), `${safeName(deck.name)}.${i.format}`, [{ name: i.format.toUpperCase(), extensions: [i.format] }])
      if (!file) return null
      if (i.format === 'txt') io.writeText(file, io.cardsToStudySmarterText(cards))
      else if (i.format === 'xlsx') writeFileSync(file, await io.cardsToXlsx(cards))
      else if (i.format === 'json') io.writeText(file, io.deckToJson(deck, cards))
      else io.writeText(file, io.cardsToCsv(cards))
      return file
    }),
    importNotes: h(z.object({ files: z.array(z.string()).optional(), folderId: z.string().nullable().optional() }).optional(), async (i, ctx) => {
      const files = i?.files?.length ? i.files : await pickFiles(winOf(ctx), [{ name: 'Notes', extensions: ['md', 'markdown', 'txt', 'zip'] }])
      const ids: string[] = []
      for (const f of files) for (const n of await io.notesFromFile(f, paths.attachments)) ids.push(repo.createNote({ ...n, folder_id: i?.folderId ?? null }).id)
      return ids
    }),
    /** Everything in one .studywise file for another computer; progress only if asked. */
    exportLibrary: h(z.object({ includeProgress: z.boolean().default(false) }), async (i, ctx) => {
      const file = await pickSave(winOf(ctx), library.libraryFileName(), [{ name: 'Studywise library', extensions: [library.LIBRARY_EXT] }])
      if (!file) return null
      return { file, ...(await library.exportLibrary(file, { includeProgress: i.includeProgress })) }
    }),
    /** Adds a .studywise file's contents to this library (nothing is replaced). */
    importLibrary: h(z.object({ files: z.array(z.string()).max(20).optional() }).optional(), async (i, ctx) => {
      const [file] = i?.files?.length ? i.files : await pickFiles(winOf(ctx), [{ name: 'Studywise library', extensions: [library.LIBRARY_EXT] }], false)
      if (!file) return null
      return library.importLibrary(file)
    }),
    /**
     * One note as Markdown for Obsidian (frontmatter, native syntax, images next
     * to it in attachments/) or Notion (a .zip with the note and its images when
     * there are any, ready for Notion's Markdown import; a plain .md otherwise).
     */
    /** A file made in the app window (notes as Markdown, a folder as a .zip): where to keep it, then saved there. */
    saveExport: h(z.object({ name: z.string().min(1).max(200), base64: z.string().max(400_000_000) }), async (i, ctx) => {
      const ext = extname(i.name).slice(1).toLowerCase()
      const filters = ext === 'zip' ? [{ name: 'Zip', extensions: ['zip'] }] : ext === 'md' ? [{ name: 'Markdown', extensions: ['md'] }] : []
      const file = await pickSave(winOf(ctx), safeName(i.name), filters)
      if (!file) return null
      writeFileSync(file, Buffer.from(i.base64, 'base64'))
      return file
    }),
    exportNote: h(z.object({ noteId: id, format: z.enum(['obsidian', 'notion']).default('obsidian') }), async (i, ctx) => {
      const n = repo.getNote(i.noteId)
      const out = i.format === 'notion' ? exportNotion(n) : exportObsidian(n)
      const zipped = i.format === 'notion' && out.files.length > 0
      const file = await pickSave(winOf(ctx), `${safeName(n.title)}.${zipped ? 'zip' : 'md'}`, zipped ? [{ name: 'Zip for Notion import', extensions: ['zip'] }] : [{ name: 'Markdown', extensions: ['md'] }])
      if (!file) return null
      // The app's image URLs point into its data folder.
      const local = (url: string) => {
        const full = join(paths.userData, normalize(decodeURIComponent(url.replace(/^studywise-file:\/\//, ''))))
        return full.startsWith(paths.userData + sep) && existsSync(full) ? full : null
      }
      const fileData = (f: (typeof out.files)[number]) => (f.text !== null ? Buffer.from(f.text) : f.source && local(f.source) ? readFileSync(local(f.source)!) : null)
      if (zipped) {
        const zip = new JSZip()
        zip.file(`${safeName(n.title)}.md`, out.markdown)
        for (const f of out.files) {
          const data = fileData(f)
          if (data) zip.file(f.path, data)
        }
        writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }))
      } else {
        io.writeText(file, out.markdown)
        for (const f of out.files) {
          const data = fileData(f)
          if (!data) continue
          mkdirSync(join(dirname(file), dirname(f.path)), { recursive: true })
          writeFileSync(join(dirname(file), f.path), data)
        }
      }
      return file
    })
  }
} as const

// ---------------------------------------------------------------------------
// Types for the renderer

type HandlerFn<T> = T extends Handler<infer I, infer _P, infer O> ? (undefined extends I ? (input?: I) => Promise<Awaited<O>> : (input: I) => Promise<Awaited<O>>) : never
export type StudywiseApi = { [D in keyof typeof handlers]: { [M in keyof (typeof handlers)[D]]: HandlerFn<(typeof handlers)[D][M]> } }

export function channelList(): string[] {
  return Object.entries(handlers).flatMap(([d, ms]) => Object.keys(ms).map((m) => `${d}.${m}`))
}

let afterCall: ((channel: string) => void) | null = null
export function setAfterCall(fn: (channel: string) => void): void {
  afterCall = fn
}

/**
 * Runs one handler for a paired phone (see sync/server). Streamed text goes to
 * `stream`; there's no window, so handlers that open dialogs are blocked there.
 */
export async function runHandler(channel: string, payload: unknown, stream: (streamId: string, text: string) => void): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const [domain, method] = channel.split('.')
  const handler = (handlers as unknown as Record<string, Record<string, Handler<unknown, unknown, unknown>>>)[domain]?.[method]
  if (!handler) return { ok: false, error: `Unknown request ${channel}` }
  const parsed = handler.input.safeParse(payload)
  if (!parsed.success) return { ok: false, error: `Invalid request to ${channel}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}` }
  const sender = { isDestroyed: () => true, send: () => {} } as unknown as WebContents
  try {
    const data = await handler.fn(parsed.data, { sender, stream: (sid) => (sid ? (text: string) => stream(sid, text) : undefined) })
    afterCall?.(channel)
    return { ok: true, data }
  } catch (e) {
    console.error(`[sync rpc] ${channel} failed:`, e)
    return { ok: false, error: friendlyError(e) }
  }
}

export function registerIpc(): void {
  for (const [domain, methods] of Object.entries(handlers)) {
    for (const [method, handler] of Object.entries(methods as Record<string, Handler<unknown, unknown, unknown>>)) {
      const channel = `sw:${domain}.${method}`
      ipcMain.handle(channel, async (event, payload) => {
        const parsed = handler.input.safeParse(payload)
        if (!parsed.success) {
          return { ok: false, error: `Invalid request to ${domain}.${method}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}` }
        }
        const sender = event.sender
        const ctx: Ctx = {
          sender,
          stream: (sid) => (sid ? (text: string) => !sender.isDestroyed() && sender.send('sw:event', { type: 'ai:delta', streamId: sid, text }) : undefined)
        }
        try {
          const data = await handler.fn(parsed.data, ctx)
          afterCall?.(`${domain}.${method}`)
          return { ok: true, data }
        } catch (e) {
          console.error(`[ipc] ${domain}.${method} failed:`, e)
          return { ok: false, error: friendlyError(e) }
        }
      })
    }
  }
}

let pinging: Promise<ReturnType<typeof getUsage>> | null = null
/** One tiny Haiku call, just to get fresh plan-usage numbers. Calls made while one is running share it. */
export function refreshPlanUsage(): Promise<ReturnType<typeof getUsage>> {
  if (models.activeProvider() !== 'claude') return Promise.resolve(getUsage())
  pinging ??= runAI({ task: 'hint', vars: { front: 'ping', back: 'pong', question: 'ping', type: 'free_answer', previous_hints: '(none)' }, model: { model: 'haiku', effort: null } })
    .then(() => getUsage())
    .finally(() => (pinging = null))
  return pinging
}

walk.setCodeRunner({
  can: (language) => {
    const id = addonFor(language)
    return !!id && codeAddons.addonInstalled(id)
  },
  run: runCode
})

// Things you earn show up in the window, and the leaderboard hears about them.
profile.setProfileSink((ev) => {
  broadcast(ev)
  profileBoard.pushSoon()
})

export function broadcast(payload: unknown): void {
  syncServer.recordEvent(payload)
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('sw:event', payload)
}
