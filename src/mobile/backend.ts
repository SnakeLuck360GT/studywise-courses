// window.studywise for the phone app. Same channels as the desktop (see
// @shared/channels); each one either runs here on the phone's own copy of the
// library (studying, reviews, notes, decks, course progress) or is sent to the
// paired computer (AI, files, anything that needs the desktop).

import { CHANNELS } from '@shared/channels'
import type { AiStatus, ClaudeStatus } from '@shared/types'
import type { MobileApi } from '@shared/mobile'
import { validateCards } from '@shared/ssText'
import * as repo from '../main/db/repo'
import { getDb } from '../main/db'
import { wipeDb } from './db'
import * as course from '../main/services/course'
import * as dedupe from '../main/services/dedupe'
import * as cram from '../main/services/cram'
import * as worksheets from '../main/services/worksheets'
import * as handouts from '../main/services/handouts'
import { cookedMeters } from '../main/services/cooked'
import * as mastery from '../main/services/mastery'
import * as courseTests from '../main/services/courseTests'
import * as codeTests from '../main/services/codeTests'
import * as examples from '../main/services/examples'
import * as walk from '../main/services/walkthrough'
import * as learn from '../main/services/learn'
import * as deadlines from '../main/services/deadlines'
import * as profile from '../main/services/profile'
import * as phone from './phoneSync'
import { siteHandlers, tellLeaderboard } from './site'
import { configurePhoneAi, phoneAiActive, phoneAiChannels, phoneAiModels, phoneAiStatus, testPhoneAi } from './phoneAi'
import * as updater from './updater'
import { idb } from './idb'
import * as code from './codeRun'
import type { CodeAddonId, RunRequest } from '@shared/codeAddons'
import { choosePhoneFiles } from './pickFiles'
import { saveFile } from './saveFile'
import { isOffline, OfflineError } from '../main/offline'
import { OFFLINE_SETTING } from '@shared/offline'
import { SITE_NO_AI } from '@shared/mobile'
import type { LearnAnswer, LearnQuestion } from '@shared/questions'
import type { WeekTrack } from '@shared/course'

type Fn = (input: never) => unknown
type In = Record<string, never>

const listeners = new Set<(ev: unknown) => void>()
export const emit = (ev: unknown) => listeners.forEach((l) => l(ev))
phone.setEventSink(emit)
profile.setProfileSink((ev) => {
  emit(ev)
  if (__SITE__) tellLeaderboard()
})
export const startUpdates = () => updater.startUpdateChecks((status) => emit({ type: 'update', status }))

const APP_VERSION = __APP_VERSION__
/** Which phone app this is: Android, iPhone/iPad, or the page in a browser. */
const PLATFORM: MobileApi['platform'] = (() => {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform(): boolean; getPlatform(): string } }).Capacitor
  if (!cap?.isNativePlatform()) return 'web'
  return cap.getPlatform() === 'ios' ? 'ios' : 'android'
})()

const claudeHere: ClaudeStatus = { path: 'computer', version: null, loggedIn: true, authMethod: null, error: null, overridePath: null, mock: true }
const aiHere: AiStatus = { provider: 'claude', ollama: { baseUrl: '', cloud: false, hasKey: false, keyFromEnv: false, ready: true, defaultModel: '', saved: [] } }

const remoteOr = async <T>(channel: string, input: unknown, fallback: T): Promise<T> => (phone.isOnline() ? phone.remote<T>(channel, input).catch(() => fallback) : fallback)

/** Channels answered on the phone. Anything not listed goes to the computer. */
const local: Record<string, Fn> = {
  // The terms of use of the server this phone syncs through (paired with a computer only, the computer asks for them).
  'market.terms': () => phone.cloudTerms(),
  'market.acceptTerms': (i: { version: string }) => phone.acceptCloudTerms(i.version),
  'app.info': () => ({ version: APP_VERSION, name: 'Studywise', userData: 'On this phone', electron: '', mock: false, platform: PLATFORM }),
  'app.openExternal': (i: { url: string }) => {
    if (!/^https:\/\//.test(i.url)) throw new Error('Only https links can be opened')
    window.open(i.url, '_blank')
    return true
  },
  'app.saveAttachment': (i: { name: string; data: Uint8Array }) => phone.saveAttachment(i.name, i.data),
  'app.pickFiles': (i: { kind: 'sources' | 'cards' | 'notes' | 'course' }) => phone.pickForComputer(i.kind),
  'app.showDataFolder': () => true,
  'updates.status': () => updater.updateStatus(),
  'updates.check': () => updater.checkForUpdate(),
  'updates.apply': () => updater.applyUpdate(),

  'settings.all': () => Object.fromEntries(Object.entries(repo.allSettings()).filter(([k]) => !k.startsWith('secret.') && !k.startsWith('phone.'))),
  'settings.set': (i: { key: string; value: unknown }) => {
    if (!/^[\w.]+$/.test(i.key) || i.key.startsWith('secret.') || i.key.startsWith('phone.')) throw new Error('reserved key')
    // The website has no AI, so it stays in offline mode (studying with questions marked without AI).
    if (__SITE__ && i.key === OFFLINE_SETTING) return true
    repo.setSetting(i.key, i.value)
    return true
  },

  'claude.status': () => claudeHere,
  'claude.recheck': () => claudeHere,
  'ai.status': () => aiHere,
  'ai.limits': () => remoteOr('ai.limits', undefined, null),
  'jobs.list': () => remoteOr('jobs.list', undefined, []),
  'actions.list': () => remoteOr('actions.list', undefined, []),
  'explain.history': (i: unknown) => remoteOr('explain.history', i, []),

  'folders.list': (i?: { kind?: 'deck' | 'note' }) => repo.listFolders(i?.kind),
  'folders.create': (i: { name: string; kind: 'deck' | 'note'; parent_id?: string | null }) => repo.createFolder(i.name, i.kind, i.parent_id ?? null),
  'folders.rename': (i: { id: string; name: string }) => repo.renameFolder(i.id, i.name),
  'folders.delete': (i: { id: string }) => repo.deleteFolder(i.id),

  'decks.list': () => repo.listDecks(),
  'decks.get': (i: { id: string }) => repo.getDeck(i.id),
  'decks.create': (i: { name: string; folder_id?: string | null; description?: string }) => repo.createDeck(i),
  'decks.update': (i: { id: string; patch: Parameters<typeof repo.updateDeck>[1] }) => repo.updateDeck(i.id, i.patch),
  'decks.delete': (i: { id: string }) => repo.deleteDeck(i.id),
  'decks.stats': (i: { id: string }) => repo.deckStats(i.id),
  'decks.overview': () => repo.overview(),
  'decks.due': (i: { id: string }) => repo.dueCards(i.id),
  'decks.duplicates': (i: { deckId: string }) => dedupe.findDuplicates(i.deckId),
  'decks.removeDuplicates': (i: { deckId: string }) => dedupe.removeDuplicates(i.deckId),

  'cards.list': (i: { deckId: string }) => repo.listCards(i.deckId),
  'cards.wrong': (i: { deckId?: string; courseId?: string }) => (i.courseId ? course.wrongCards(i.courseId) : i.deckId ? repo.wrongCards([i.deckId]) : []),
  'cards.get': (i: { id: string }) => repo.getCard(i.id),
  'cards.create': (i: { cards: Parameters<typeof repo.createCards>[0] }) => repo.createCards(i.cards),
  'cards.update': (i: { id: string; patch: Parameters<typeof repo.updateCard>[1] }) => repo.updateCard(i.id, i.patch),
  'cards.delete': (i: { ids: string[] }) => repo.deleteCards(i.ids),
  'cards.move': (i: { ids: string[]; deckId: string }) => repo.moveCards(i.ids, i.deckId),
  'cards.search': (i: { q: string; deckId?: string }) => repo.searchCards(i.q, i.deckId),
  'cards.review': (i: { cardId: string; rating: 1 | 2 | 3 | 4 }) => repo.applyReview(i.cardId, i.rating, 'flashcard'),
  'cards.reviewState': (i: { cardId: string }) => repo.getReviewState(i.cardId),
  'cards.restoreReview': (i: { cardId: string; state: Parameters<typeof repo.writeReviewState>[0] | null }) => {
    const d = getDb()
    if (i.state) repo.writeReviewState({ difficulty: 0.6, sr_state: 0, good_count: 0, ...(i.state as object), card_id: i.cardId } as Parameters<typeof repo.writeReviewState>[0])
    else d.prepare('DELETE FROM review_state WHERE card_id = ?').run(i.cardId)
    d.prepare("DELETE FROM review_log WHERE id = (SELECT MAX(id) FROM review_log WHERE card_id = ? AND source = 'flashcard')").run(i.cardId)
    return true
  },
  'cards.validate': (i: { cards: { front: string; back: string }[] }) => validateCards(i.cards),

  'notes.list': () => repo.listNotes(),
  'notes.get': (i: { id: string }) => repo.getNote(i.id),
  'notes.create': (i: Parameters<typeof repo.createNote>[0]) => repo.createNote(i),
  'notes.update': (i: { id: string; patch: Parameters<typeof repo.updateNote>[1] }) => repo.updateNote(i.id, i.patch),
  'notes.delete': (i: { id: string }) => repo.deleteNote(i.id),
  'notes.linkDeck': (i: { noteId: string; deckId: string; linked: boolean }) => repo.linkNoteDeck(i.noteId, i.deckId, i.linked),
  'notes.forDeck': (i: { deckId: string }) => repo.notesForDeck(i.deckId),

  'gen.save': (i: { deckId: string; cards: (Parameters<typeof repo.createCards>[0][number] & { key?: string })[] }) =>
    repo.createCards(i.cards.map(({ key: _k, ...c }) => ({ ...c, deck_id: i.deckId, required_points: c.required_points ?? null, source: c.source ?? null, language: c.language ?? null }))).length,

  'courses.list': () => course.listCourses(),
  'courses.get': (i: { id: string }) => course.getCourse(i.id),
  'courses.renameWeek': (i: { weekId: string; label: string }) => course.renameWeek(i.weekId, i.label),
  'courses.topic': (i: { id: string }) => course.getTopic(i.id),
  'courses.rateCard': (i: { topicId: string; front: string; cardId?: string; rating: 1 | 2 | 3 | 4 }) => course.rateTopicCard(i.topicId, i.front, i.rating, i.cardId),
  'courses.setWeekRecall': (i: { weekId: string; on: boolean }) => course.setWeekRecall(i.weekId, i.on),
  'courses.setWeekTrack': ({ weekId, ...t }: { weekId: string } & WeekTrack) => course.setWeekTrack(weekId, t),
  'courses.setTopicStruggling': (i: { topicId: string; on: boolean }) => course.setTopicStruggling(i.topicId, i.on),
  'courses.tracker': () => course.tracker(),
  'courses.reviewCards': (i: { deckIds: string[] }) => course.reviewCards(i.deckIds),
  'courses.setExamDate': (i: { courseId: string; date: string | null }) => course.setExamDate(i.courseId, i.date),
  'courses.setLevel': (i: { topicId: string; level: Parameters<typeof course.setTopicLevel>[1] }) => course.setTopicLevel(i.topicId, i.level),
  'courses.setNote': (i: { courseId: string; note: string }) => course.setCourseNote(i.courseId, i.note),
  'courses.setFocus': (i: { courseId: string; focus: Parameters<typeof course.setCourseFocus>[1] }) => course.setCourseFocus(i.courseId, i.focus),
  'courses.weekTestScore': (i: { weekId: string; score: number; total: number }) => course.saveWeekTestScore(i.weekId, i.score, i.total),
  'courses.deleteWeekTest': (i: { weekId: string }) => course.deleteWeekTest(i.weekId),
  'courses.saveCourseTestDraft': (i: { courseId: string; draft: Parameters<typeof course.saveCourseTestDraft>[1] }) => course.saveCourseTestDraft(i.courseId, i.draft),
  'courses.tests': (i: { courseId: string }) => courseTests.listCourseTests(i.courseId),
  'courses.weekTests': (i: { courseId: string }) => courseTests.listCourseWeekTests(i.courseId),
  'courses.courseTest': (i: { testId: string }) => courseTests.getCourseTest(i.testId),
  'courses.renameCourseTest': (i: { testId: string; name: string }) => courseTests.renameCourseTest(i.testId, i.name),
  'courses.deleteCourseTest': (i: { testId: string }) => courseTests.deleteCourseTest(i.testId),
  'courses.saveTestProgress': (i: { testId: string; progress: Parameters<typeof courseTests.saveTestProgress>[1] }) => courseTests.saveTestProgress(i.testId, i.progress),
  'courses.finishCourseTest': (i: { testId: string; progress: Parameters<typeof courseTests.finishCourseTest>[1] }) => courseTests.finishCourseTest(i.testId, i.progress),
  'courses.setGuessed': (i: { testId: string; attemptId: string; i: number; guessed: boolean }) => courseTests.setGuessed(i.testId, i.attemptId, i.i, i.guessed),
  'courses.revisionGuides': (i: { courseId: string }) => courseTests.revisionGuides(i.courseId),
  'courses.codeTests': (i: { courseId: string }) => codeTests.listCodeTests(i.courseId),
  'courses.codeTest': (i: { testId: string }) => codeTests.getCodeTest(i.testId),
  'courses.saveCodeTestProgress': (i: { testId: string; progress: Parameters<typeof codeTests.saveCodeTestProgress>[1] }) => codeTests.saveCodeTestProgress(i.testId, i.progress),
  'courses.finishCodeTest': (i: { testId: string; attempt: Parameters<typeof codeTests.finishCodeTest>[1] }) => codeTests.finishCodeTest(i.testId, i.attempt),
  'courses.renameCodeTest': (i: { testId: string; name: string }) => codeTests.renameCodeTest(i.testId, i.name),
  'courses.deleteCodeTest': (i: { testId: string }) => codeTests.deleteCodeTest(i.testId),
  'courses.deleteRevisionGuide': (i: { courseId: string; guideId: string }) => courseTests.deleteRevisionGuide(i.courseId, i.guideId),
  'courses.examples': (i: { courseId: string }) => examples.listExamples(i.courseId),
  'courses.addExamples': (i: { courseId: string; items: Parameters<typeof examples.addExamples>[1]; group?: 'exam' | 'code' }) => examples.addExamples(i.courseId, i.items, i.group),
  'courses.pdfPages': () => {
    throw new Error('Add PDFs of past papers on your computer. Photos and screenshots work here.')
  },
  'courses.removeExample': (i: { id: string }) => examples.removeExample(i.id),
  'courses.setTypedExamples': (i: { courseId: string; text: string; group?: 'exam' | 'code' }) => examples.setTypedExamples(i.courseId, i.text, i.group),
  'courses.cram': (i: { courseId: string }) => cram.getCram(i.courseId),
  'courses.topicMap': (i: { courseId: string }) => mastery.topicMap(i.courseId),
  'courses.saveCramSetup': (i: { courseId: string; setup: Parameters<typeof cram.saveCramSetup>[1] }) => cram.saveCramSetup(i.courseId, i.setup),
  'courses.makeCramPlan': (i: { courseId: string; setup: Parameters<typeof cram.makeCramPlan>[1] }) => cram.makeCramPlan(i.courseId, i.setup),
  'courses.clearCramPlan': (i: { courseId: string }) => cram.clearCramPlan(i.courseId),
  'courses.cramResult': (i: { courseId: string; paperId: string; result: Parameters<typeof cram.saveCramResult>[2] }) => cram.saveCramResult(i.courseId, i.paperId, i.result),
  'courses.deleteCramPaper': (i: { courseId: string; paperId: string }) => cram.deleteCramPaper(i.courseId, i.paperId),
  'courses.cooked': (i?: { courseId?: string }) => cookedMeters(i?.courseId),
  // Worksheets are handed in on the computer, or from its QR code's upload page: here they're for reading, with their marks.
  'courses.worksheets': (i: { courseId: string }) => worksheets.listWorksheets(i.courseId),
  'courses.worksheet': (i: { id: string }) => worksheets.getWorksheet(i.id),
  'courses.renameWorksheet': (i: { id: string; name: string }) => worksheets.renameWorksheet(i.id, i.name),
  'courses.deleteWorksheet': (i: { id: string }) => worksheets.deleteWorksheet(i.id),
  'courses.worksheetPages': (i: { submissionId: string }) => worksheets.submissionPages(i.submissionId),
  'courses.setWorksheetMark': (i: { submissionId: string; question: number; got: number[] }) => worksheets.setWorksheetMark(i.submissionId, i.question, i.got),
  'courses.deleteWorksheetGo': (i: { submissionId: string }) => worksheets.deleteSubmission(i.submissionId),
  'courses.setHandoutMark': (i: { topicId: string; block: number; got: number[]; go?: { read: string } }) => handouts.setHandoutMark(i.topicId, i.block, i.got, i.go),
  'courses.tickHandoutExample': (i: { topicId: string; block: number; on: boolean }) => handouts.tickHandoutExample(i.topicId, i.block, i.on),
  'courses.setHandoutKnown': (i: { topicId: string; block: number; on: boolean }) => handouts.setHandoutKnown(i.topicId, i.block, i.on),
  'courses.resetHandout': (i: { topicId: string }) => handouts.resetHandout(i.topicId),
  'courses.deleteHandout': (i: { topicId: string }) => handouts.deleteHandout(i.topicId),
  'courses.walkProgress': (i: { weekId: string; topicId?: string; progress: { step: number; done: number[] } }) => walk.saveWalkProgress(i.weekId, i.progress, i.topicId),
  'courses.deleteWalkthrough': (i: { weekId: string; topicId?: string }) => walk.deleteWalkthrough(i.weekId, i.topicId),
  // Code add-ons are the phone's own.
  'code.addons': () => code.addonStates(),
  'code.wanted': () => code.addonsWanted(),
  'code.install': (i: { addon: CodeAddonId }) => code.installAddon(i.addon, (fraction) => emit({ type: 'code:install', addon: i.addon, fraction })),
  'code.remove': (i: { addon: CodeAddonId }) => code.removeAddon(i.addon),
  'code.run': (i: RunRequest) => code.runCode(i),
  // Deadlines and tasks sync (synced settings), so they work here with no computer.
  'deadlines.list': () => deadlines.listDeadlines(),
  'deadlines.import': async () => {
    const [f] = await choosePhoneFiles(['.xlsx', '.csv'], false)
    return f ? deadlines.importDeadlineBytes(f.name, f.data) : null
  },
  'deadlines.setDone': (i: { id: string; done: boolean }) => deadlines.setDeadlineDone(i.id, i.done),
  'deadlines.clear': () => deadlines.clearDeadlines(),
  'deadlines.addTask': (i: { text: string }) => deadlines.addTask(i.text),
  'deadlines.setTaskDone': (i: { id: string; done: boolean }) => deadlines.setTaskDone(i.id, i.done),
  'deadlines.removeTask': (i: { id: string }) => deadlines.removeTask(i.id),
  'deadlines.clearDoneTasks': () => deadlines.clearDoneTasks(),
  // Your profile runs on the phone's copy (it syncs); the leaderboard and your name come from the computer.
  'profile.get': () => profile.getState(),
  'profile.stats': () => profile.getStats(),
  'profile.checkIn': () => (walk.catchUpWalkthroughs(), profile.checkIn()),
  'profile.deckDone': (i: { key: string; name: string; reviewed: number }) => profile.deckDone(i.key, i.name, i.reviewed),
  'profile.codeTestDone': (i: { courseId: string; score: number; total: number }) => profile.codeTestDone(i.courseId, i.score, i.total),
  'profile.setPrefs': (i: Parameters<typeof profile.setPrefs>[0]) => profile.setPrefs(i),
  'profile.buyEgg': (i: { kind: Parameters<typeof profile.buyEgg>[0] }) => profile.buyEgg(i.kind),
  'profile.renamePet': (i: { id: string; name: string }) => profile.renamePet(i.id, i.name),
  'profile.found': () => profile.found(),
  'profile.whoami': () => remoteOr('profile.whoami', undefined, profile.getPrefs().marketName),
  'stats.home': () => repo.homeStats(),
  'stats.addTime': (i: { seconds: number }) => repo.addStudyTime(Math.max(0, Math.min(600, i.seconds))),
  'courses.figure': (i: { fileId: string; page: number }) => phone.figureUrl(i.fileId, i.page),
  'courses.progress': (i: { topicId: string; progress: Parameters<typeof course.saveProgress>[1] }) => course.saveProgress(i.topicId, i.progress),
  'courses.resetProgress': (i: { topicId: string }) => course.resetTopicProgress(i.topicId),
  'courses.recall': (i: { courseId: string; excludeTopicId: string; exclude?: string[] }) => course.recallCard(i.courseId, i.excludeTopicId, i.exclude ?? []),
  'courses.recallReview': (i: { cardId: string; knew: boolean }) => course.recallReview(i.cardId, i.knew),
  'courses.saveNote': (i: { topicId: string }) => course.syncTopicNote(i.topicId),
  'courses.rename': (i: { id: string; name: string }) => course.renameCourse(i.id, i.name),
  'courses.due': (i: { courseId: string }) => course.dueCards(i.courseId),
  'courses.deckSettings': (i: { courseId: string }) => course.courseDeckSettings(i.courseId),

  'learn.settings': (i: { deckId: string }) => learn.settingsFor(i.deckId),
  'learn.saveSettings': (i: { deckId: string; settings: NonNullable<Parameters<typeof repo.updateDeck>[1]['learn_settings']> }) => repo.updateDeck(i.deckId, { learn_settings: i.settings }).learn_settings,
  'learn.texts': (i: { question: Parameters<typeof learn.questionText>[0]; answer?: Parameters<typeof learn.answerText>[1] }) => ({
    question: learn.questionText(i.question),
    expected: learn.expectedText(i.question),
    answer: i.answer ? learn.answerText(i.question, i.answer) : null
  }),

  'explain.saveToCard': (i: { cardId: string; text: string }) => repo.updateCard(i.cardId, { explanation: i.text }),

  // Pick the file here, then the computer brings it in.
  'io.importCards': async (i: { deckId: string; files?: string[] }) => {
    const files = i.files?.length ? i.files : await phone.pickForComputer('cards')
    return files.length ? phone.remote('io.importCards', { ...i, files }) : 0
  },
  'io.importDeck': async (i?: { files?: string[] }) => {
    const files = i?.files?.length ? i.files : await phone.pickForComputer('cards')
    return files.length ? phone.remote('io.importDeck', { files }) : []
  },
  'io.importNotes': async (i?: { files?: string[]; folderId?: string | null }) => {
    const files = i?.files?.length ? i.files : await phone.pickForComputer('notes')
    return files.length ? phone.remote('io.importNotes', { ...i, files }) : []
  },
  'courses.previewWeek': async (i?: { file?: string }) => {
    const file = i?.file ?? (await phone.pickForComputer('week', false))[0]
    return file ? phone.remote('courses.previewWeek', { file }) : null
  },

  // The phone isn't a sync server.
  'sync.status': () => {
    throw new Error('Phone sync is in Settings → Sync on the phone.')
  }
}

/** Errors that say plainly what's going on when the computer is needed. */
const NEEDS: Record<string, string> = {
  'io.export': 'Exporting files is done in Studywise on your computer.',
  'io.importLibrary': 'Bring in a whole library on your computer.',
  'courses.exportWeek': 'Share a week from Studywise on your computer.',
  'app.backup': 'Back up from Studywise on your computer.',
  'app.restore': 'Restore from Studywise on your computer.'
}

/**
 * Offline mode on the phone: Learn runs here on the phone's copy (offline
 * questions are made and marked without AI), so it works with no computer.
 */
const offlineLocal: Record<string, Fn> = {
  'learn.start': (i: { deckId: string; cardIds?: string[] }) => learn.startSession(i.deckId, i.cardIds),
  'learn.batch': (i: { sessionId: string; batch: number }) => learn.getBatch(i.sessionId, i.batch),
  'learn.submit': (i: { sessionId: string | null; deckId: string; question: LearnQuestion; answer: LearnAnswer; retry?: boolean }) =>
    learn.submitAnswer(i.sessionId, i.deckId, i.question, i.answer, i.retry),
  'learn.override': (i: { attemptId: string }) => learn.overrideAttempt(i.attemptId),
  'learn.undoOverride': (i: { attemptId: string }) => learn.undoOverride(i.attemptId),
  'learn.hint': (i: { cardId: string; question: LearnQuestion; index: number; previous: string[] }) => learn.hintFor(i.cardId, i.question, i.index, i.previous),
  'learn.regenerate': (i: { deckId: string; question: LearnQuestion }) => learn.regenerateQuestion(i.deckId, i.question),
  'learn.end': (i: { sessionId: string }) => learn.endSession(i.sessionId)
}

/** Requests that would have the computer call the AI; offline they stop here. */
const AI_CHANNELS = new Set([
  'notes.ai',
  'notes.quiz',
  'gen.notes',
  'gen.cards',
  'gen.fixCard',
  'decks.suggestRefactor',
  'courses.plan',
  'courses.writeWeekTest',
  'courses.planCourseTest',
  'courses.writeCourseTest',
  'courses.writeRevisionGuide',
  'courses.writeCramPaper',
  'courses.writeWorksheet',
  'courses.writeHandouts',
  'courses.questionHelp',
  'courses.openHandIn',
  'courses.handInState',
  'courses.handIn',
  'courses.markHandIn',
  'courses.deleteHandIn',
  'courses.handoutCodes',
  'courses.handoutPdf',
  'courses.weekHandoutsPdf',
  'courses.markWorksheet',
  'courses.writeWalkthrough',
  'courses.writeCodeTest',
  'courses.reviewCode',
  'courses.walkHelp',
  'courses.addNotes',
  'courses.write',
  'courses.mark',
  'courses.suggestTrim',
  // Merging needs Claude to combine the copies.
  'courses.mergeWeeks',
  'courses.mergeCourses',
  'market.merge',
  // Doing a task plans and writes a week.
  'market.startTask',
  'market.make',
  'learn.feedback',
  'explain.run',
  'explain.chat',
  'actions.run',
  'presets.testRun',
  'models.test'
])

/** Study features answered on the phone while Ollama on the phone is on (see phoneAi.ts). */
const phoneAi = phoneAiChannels((ev) => emit(ev))
/** The website: what it does itself, with no computer to ask (see site.ts). */
const site: Record<string, Fn> = __SITE__ ? siteHandlers(emit) : {}

async function call(channel: string, input: unknown): Promise<unknown> {
  if (__SITE__ && AI_CHANNELS.has(channel)) throw new Error(SITE_NO_AI)
  const own = site[channel]
  if (own) return await (own as (i: unknown) => unknown)(input)
  if (isOffline()) {
    const off = offlineLocal[channel]
    if (off) return await (off as (i: unknown) => unknown)(input)
    if (AI_CHANNELS.has(channel)) throw new OfflineError()
  }
  const ai = phoneAi[channel]
  if (ai && phoneAiActive()) return await (ai as (i: unknown) => unknown)(input)
  const fn = local[channel]
  if (fn) return await (fn as (i: unknown) => unknown)(input)
  for (const [prefix, msg] of Object.entries(NEEDS)) if (channel.startsWith(prefix)) throw new Error(msg)
  // The website can't reach your computer.
  if (__SITE__) throw new Error('That’s done in the Studywise app on your computer.')
  return phone.remote(channel, input)
}

export function installBackend(): void {
  const api: Record<string, Record<string, (input?: unknown) => Promise<unknown>>> = {}
  for (const ch of CHANNELS) {
    const [domain, method] = ch.split('.')
    api[domain] ??= {}
    api[domain][method] = (input?: unknown) => call(ch, input)
  }
  ;(window as unknown as { studywise: unknown }).studywise = {
    ...api,
    on: (cb: (ev: unknown) => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    pathForFile: () => ''
  }
  if (__SITE__) repo.setSetting(OFFLINE_SETTING, true)
  const mobileApi: MobileApi = {
    platform: PLATFORM,
    site: __SITE__,
    sync: {
      signIn: (i) => phone.signIn(i.name, i.password),
      status: async () => phone.status(),
      pair: (i) => phone.pair(i.address, i.code),
      unpair: () => phone.unpair(),
      now: () => phone.syncNow(),
      useCloud: (i) => phone.useCloud(i),
      stopCloud: () => phone.stopCloud(),
      onStatus: (cb) => phone.onStatus(cb)
    },
    resetLibrary: async () => {
      await wipeDb()
      await idb.clear('files')
      location.reload()
    },
    fileUrl: (url) => phone.fileUrl(url),
    saveFile: (i) => saveFile(PLATFORM, i),
    ai: {
      status: async () => phoneAiStatus(),
      configure: async (i) => configurePhoneAi(i),
      models: () => phoneAiModels(),
      test: () => testPhoneAi()
    }
  }
  // Ollama on the phone, if it was left on, is what AI calls here use (not on the website).
  if (!__SITE__) configurePhoneAi({})
  window.studywiseMobile = mobileApi
}
