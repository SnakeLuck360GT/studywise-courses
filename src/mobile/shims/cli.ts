// The phone's src/main/ai/cli: there's no Claude Code on a phone. AI runs on
// the paired computer, or with Ollama on the phone itself (see phoneAi.ts),
// which goes through ai/ollama.ts and never reaches here.
import { isOffline, OfflineError } from '../../main/offline'
import { NeedsComputer } from './ai'

export type { CliRequest, CliResult, AiLiveEvent } from '../../main/ai/cli'

type RateLimitInfo = Record<string, unknown>
const rateListeners = new Set<(info: RateLimitInfo) => void>()
export function onRateLimit(fn: (info: RateLimitInfo) => void): () => void {
  rateListeners.add(fn)
  return () => rateListeners.delete(fn)
}
export function emitRateLimit(info: RateLimitInfo): void {
  rateListeners.forEach((l) => l(info))
}

export class CliError extends Error {
  constructor(
    message: string,
    public readonly kind: 'not_installed' | 'not_logged_in' | 'timeout' | 'cancelled' | 'transient' | 'failed',
    public readonly stderr = ''
  ) {
    super(message)
  }
}

export function makeWorkDir(): string {
  return ''
}
export function removeWorkDir(): void {}
export function buildArgs(): string[] {
  return []
}
export async function runClaude(): Promise<never> {
  if (isOffline()) throw new OfflineError()
  throw new NeedsComputer()
}
