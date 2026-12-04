// Study features on the phone with Ollama, no computer needed: explaining a
// card and chatting about it, Learn's AI questions, hints, marking and
// feedback, marking topic answers, and fixing a card. Writing courses, weeks,
// tests and cram papers reads the files kept on the computer, so that still
// goes there.
//
// The phone keeps its own Ollama server, key and model (Settings → AI). The
// key stays in the phone's library and is never sent anywhere but Ollama.

import { Capacitor, CapacitorHttp } from '@capacitor/core'
import type { PhoneAiStatus } from '@shared/mobile'
import * as repo from '../main/db/repo'
import { lockProvider } from '../main/ai/models'
import { seedPresets } from '../main/ai/presets'
import { OLLAMA_CLOUD_URL, getOllamaKey, isCloudUrl, listOllamaModels, ollamaBaseUrl, runOllama, setOllamaFetch, setOllamaKey } from '../main/ai/ollama'
import * as learn from '../main/services/learn'
import * as explain from '../main/services/explain'
import * as course from '../main/services/course'
import * as gen from '../main/services/generate'
import type { LearnAnswer, LearnQuestion } from '@shared/questions'
import type { CourseQuestion } from '@shared/course'
import type { CardFormat } from '@shared/types'

const ON_SETTING = 'phoneAi.on'

/**
 * Sent with every Ollama request from the app. Without one, Android sends
 * "Dalvik/2.1.0 …", which ollama.com's firewall turns away with a 403 before
 * it looks at the key.
 */
export const PHONE_USER_AGENT = `Studywise/${__APP_VERSION__} (${Capacitor.getPlatform()})`

// Native HTTP in the app: the WebView would refuse ollama.com (CORS) and plain http:// servers.
// It can't stream, so a reply arrives whole.
if (Capacitor.isNativePlatform()) {
  setOllamaFetch(async (url, init) => {
    const req = CapacitorHttp.request({
      method: init.method ?? 'GET',
      url,
      headers: { ...init.headers, 'User-Agent': PHONE_USER_AGENT },
      data: init.body ? JSON.parse(init.body) : undefined,
      responseType: 'text',
      connectTimeout: 15_000,
      readTimeout: init.timeoutMs
    })
    const aborted = new Promise<never>((_, reject) => {
      if (init.signal?.aborted) reject(new DOMException('Aborted', 'AbortError'))
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    })
    const r = await Promise.race([req, aborted])
    return new Response(typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? ''), { status: r.status })
  })
}

export function phoneAiStatus(): PhoneAiStatus {
  const baseUrl = ollamaBaseUrl()
  const cloud = isCloudUrl(baseUrl)
  const hasKey = !!getOllamaKey()
  const model = repo.getSetting<string>('ollama.defaultModel', '')
  const on = repo.getSetting<boolean>(ON_SETTING, false)
  return { on, baseUrl, cloud, hasKey, model, ready: on && !!model && (cloud ? hasKey : true) }
}

/** Study AI runs here when it's switched on and set up. */
export const phoneAiActive = () => phoneAiStatus().ready

let seeded = false
function prepare(): void {
  lockProvider('ollama')
  if (seeded) return
  // The built-in prompts live in each library; the phone's needs them before its first call.
  seedPresets()
  seeded = true
}

export function configurePhoneAi(i: { on?: boolean; baseUrl?: string; key?: string | null; model?: string }): PhoneAiStatus {
  if (i.baseUrl !== undefined) {
    const url = i.baseUrl.trim() || OLLAMA_CLOUD_URL
    if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new Error('The server is an address like https://ollama.com or http://192.168.1.20:11434')
    repo.setSetting('ollama.baseUrl', url)
  }
  if (i.key !== undefined) setOllamaKey(i.key)
  if (i.model !== undefined) repo.setSetting('ollama.defaultModel', i.model.trim())
  if (i.on !== undefined) repo.setSetting(ON_SETTING, i.on)
  const s = phoneAiStatus()
  lockProvider(s.on ? 'ollama' : null)
  return s
}

export async function phoneAiModels(): Promise<string[]> {
  return (await listOllamaModels(true)).map((m) => m.name)
}

/** One short call, to check the server, key and model work. */
export async function testPhoneAi(): Promise<string> {
  const s = phoneAiStatus()
  if (!s.model) throw new Error('Pick a model first')
  const r = await runOllama({ prompt: 'Reply with just the word OK.', model: s.model, timeoutMs: 90_000 })
  return r.text.slice(0, 200)
}

type Emit = (ev: unknown) => void
type Fn = (input: never) => unknown

/** The study channels answered here while Ollama on the phone is on. */
export function phoneAiChannels(emit: Emit): Record<string, Fn> {
  const stream = (streamId?: string) => (text: string) => streamId && emit({ type: 'ai:delta', streamId, text })
  const run =
    <I>(f: (i: I) => unknown) =>
    (i: I) => {
      prepare()
      return f(i)
    }
  return {
    'explain.run': run((i: { ctx: Parameters<typeof explain.explain>[0]; mode: string; explanationId: string | null; streamId?: string }) => explain.explain(i.ctx, i.mode, i.explanationId, stream(i.streamId))),
    'explain.chat': run((i: { explanationId: string; message: string; streamId?: string }) => explain.chat(i.explanationId, i.message, stream(i.streamId))),
    'explain.history': (i: { cardId: string }) => explain.historyForCard(i.cardId),
    'explain.saveToCard': (i: { cardId: string; text: string }) => repo.updateCard(i.cardId, { explanation: i.text }),
    'learn.start': run((i: { deckId: string; cardIds?: string[] }) => learn.startSession(i.deckId, i.cardIds)),
    'learn.batch': run((i: { sessionId: string; batch: number }) => learn.getBatch(i.sessionId, i.batch)),
    'learn.submit': run((i: { sessionId: string | null; deckId: string; question: LearnQuestion; answer: LearnAnswer; retry?: boolean }) =>
      learn.submitAnswer(i.sessionId, i.deckId, i.question, i.answer, i.retry)
    ),
    'learn.override': (i: { attemptId: string }) => learn.overrideAttempt(i.attemptId),
    'learn.undoOverride': (i: { attemptId: string }) => learn.undoOverride(i.attemptId),
    'learn.feedback': run((i: { attemptId: string }) => learn.feedbackFor(i.attemptId)),
    'learn.hint': run((i: { cardId: string; question: LearnQuestion; index: number; previous: string[] }) => learn.hintFor(i.cardId, i.question, i.index, i.previous)),
    'learn.regenerate': run((i: { deckId: string; question: LearnQuestion }) => learn.regenerateQuestion(i.deckId, i.question)),
    'learn.end': (i: { sessionId: string }) => learn.endSession(i.sessionId),
    'courses.mark': run((i: { courseId: string; question: CourseQuestion; answer: string; topicId?: string }) => {
      if (i.question.type !== 'explain') throw new Error('Only explain questions are marked by AI')
      return course.markExplain(i.courseId, i.question, i.answer, i.topicId)
    }),
    'gen.fixCard': run((i: { front: string; back: string; problem?: string; deckId?: string | null; regenerate?: boolean; format?: CardFormat }) => gen.fixCard({ ...i, problem: i.problem ?? '' }))
  }
}
