import { useEffect, useRef, useState } from 'react'
import { BookOpen, Compass, Eye, Lightbulb, MessageCircleQuestion, Send, X } from 'lucide-react'
import { api, errorText, streamCall } from '../lib/api'
import { IS_MOBILE } from '../lib/platform'
import { Markdown } from './Markdown'
import { Button, Dots, Textarea, cx } from './ui'

// A tutor for one question of a handout or worksheet: pointers first, the
// answer only when you ask for it. The conversation stays while the app is open.

interface Msg {
  role: 'me' | 'tutor'
  content: string
  error?: boolean
  streaming?: boolean
}
const kept = new Map<string, Msg[]>()

export function QuestionHelp({ kind, id, index, handedIn, example }: { kind: 'handout' | 'worksheet'; id: string; index: number; /** Something's been marked, so "where did I go wrong" makes sense. */ handedIn: boolean; /** Already worked through: there's nothing to be nudged towards. */ example?: boolean }) {
  const key = `${kind}:${id}:${index}`
  const [open, setOpen] = useState(() => kept.has(key))
  const [msgs, setMsgs] = useState<Msg[]>(() => kept.get(key) ?? [])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  // The computer talks to Claude, not the phone or the website.
  if (IS_MOBILE) return null
  const put = (next: Msg[]) => {
    kept.set(key, next)
    if (alive.current) setMsgs(next)
  }
  const ask = async (what: string, label: string) => {
    if (busy) return
    const history = msgs.filter((m) => !m.error && !m.streaming && m.content).slice(-20)
    const said: Msg[] = [...msgs.filter((m) => !m.streaming), { role: 'me', content: label }]
    put([...said, { role: 'tutor', content: '', streaming: true }])
    setBusy(true)
    try {
      const r = await streamCall(
        (streamId) => api.courses.questionHelp({ kind, id, index, ask: what, history: history.map(({ role, content }) => ({ role, content: content.slice(0, 20_000) })), streamId }),
        (full) => put([...said, { role: 'tutor', content: full, streaming: true }])
      )
      put([...said, { role: 'tutor', content: r.text }])
    } catch (e) {
      put([...said, { role: 'tutor', content: errorText(e), error: true }])
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const send = () => {
    const q = input.trim()
    if (!q || busy) return
    setInput('')
    void ask(q, q)
  }
  if (!open)
    return (
      <Button size="sm" onClick={() => setOpen(true)}>
        <MessageCircleQuestion className="size-4" /> Ask the tutor
      </Button>
    )
  const quick = [
    { id: 'start', label: 'I don’t know how to start', icon: <Compass className="size-4" />, show: !example && !handedIn && !msgs.length },
    { id: 'wrong', label: 'Where did I go wrong?', icon: <Lightbulb className="size-4" />, show: handedIn },
    { id: 'hint', label: msgs.length ? 'Another pointer' : 'Give me a pointer', icon: <Lightbulb className="size-4" />, show: !example },
    { id: 'explain', label: 'Explain the idea another way', icon: <BookOpen className="size-4" />, show: true },
    { id: 'answer', label: 'Walk me through the answer', icon: <Eye className="size-4" />, show: !example && msgs.length > 0 }
  ]
  return (
    <div className="flex w-full flex-col gap-3 rounded-xl border border-accent/30 bg-accent-soft/40 p-4" role="region" aria-label="Tutor">
      <div className="flex items-center gap-2 text-[0.92rem] font-semibold">
        <MessageCircleQuestion className="size-4 text-accent" />
        <span className="flex-1">Tutor</span>
        <button type="button" className="text-muted hover:text-ink" onClick={() => setOpen(false)} aria-label="Close the tutor">
          <X className="size-4" />
        </button>
      </div>
      {msgs.length > 0 && (
        <div className="flex flex-col gap-2.5" aria-live="polite">
          {msgs.map((m, i) =>
            m.role === 'me' ? (
              <div key={i} className="max-w-[85%] self-end rounded-xl bg-accent px-3 py-2 text-[0.92rem] text-accent-ink">
                {m.content}
              </div>
            ) : (
              <div key={i} className={cx('rounded-xl bg-surface px-4 py-3', m.error && 'text-bad')}>
                {m.content ? <Markdown streaming={m.streaming}>{m.content}</Markdown> : <Dots />}
              </div>
            )
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {quick
          .filter((q) => q.show)
          .map((q) => (
            <Button key={q.id} size="sm" variant="outline" disabled={busy} onClick={() => void ask(q.id, q.label)}>
              {q.icon} {q.label}
            </Button>
          ))}
      </div>
      <div className="flex items-end gap-2">
        <Textarea
          rows={1}
          value={input}
          maxLength={4000}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
              e.preventDefault()
              send()
            }
          }}
          aria-label="Ask the tutor"
          placeholder="Ask anything, or answer their question…"
          className="min-h-0 flex-1 resize-none"
        />
        <Button variant="primary" onClick={send} disabled={busy || !input.trim()} aria-label="Send">
          <Send className="size-4" />
        </Button>
      </div>
    </div>
  )
}
