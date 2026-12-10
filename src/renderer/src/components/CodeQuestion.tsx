import { useEffect, useState } from 'react'
import { Loader2, Play } from 'lucide-react'
import type { CodeQuestionAnswer, CourseTestCode } from '@shared/course'
import { addonFor, type RunResult } from '@shared/codeAddons'
import { programFor } from '@shared/codeMark'
import { canRunLanguage, codeAnswerText, codeRightAnswer, emptyCodeQuestionAnswer, markCodeQuestion, questionWalk } from '@shared/codeTest'
import { EXERCISE_INFO, isCodeExercise } from '@shared/walkthrough'
import type { Mark } from '@shared/questions'
import { api } from '../lib/api'
import { loadCodeAddons, useCodeAddons } from './CodeAddons'
import { CodeEditor } from './CodeEditor'
import { Markdown } from './Markdown'
import { Button, Textarea } from './ui'
import { ExampleData, FillBlanks, RanBox } from '../pages/Walkthrough'

// Coding questions in end-of-course tests and cram papers: answered in a code
// editor (or the blanks, or the output), and marked here by running them when
// the add-on for the language is installed.

/** Whether code in a language can be run here (the add-on is installed). */
export function useCanRun(): (language: string) => boolean {
  const states = useCodeAddons((s) => s.states)
  useEffect(() => void loadCodeAddons(), [])
  return (language) => canRunLanguage(language, (id) => !!states?.find((s) => s.id === id)?.installed)
}

/** Marks a coding question on this device. */
export async function markHere(q: CourseTestCode, a: CodeQuestionAnswer | null | undefined, canRun: boolean): Promise<Mark> {
  const r = await markCodeQuestion(q, a ?? emptyCodeQuestionAnswer(q), canRun ? (req) => api.code.run(req) : null)
  return r.mark
}

export const codeKindLabel = (q: CourseTestCode) => `Coding · ${EXERCISE_INFO[q.exercise.kind].label}`

/** Where you answer a coding question. */
export function CodeQuestionInput({
  q,
  value,
  onChange,
  canRun,
  disabled,
  showTask = true
}: {
  q: CourseTestCode
  value: CodeQuestionAnswer | null | undefined
  onChange: (a: CodeQuestionAnswer) => void
  canRun: boolean
  disabled?: boolean
  showTask?: boolean
}) {
  const e = q.exercise
  const a = value ?? emptyCodeQuestionAnswer(q)
  const set = (p: Partial<CodeQuestionAnswer>) => onChange({ ...a, ...p })
  const walk = questionWalk(q)
  const [ran, setRan] = useState<RunResult | null>(null)
  const [running, setRunning] = useState(false)
  const tryIt = async () => {
    setRunning(true)
    try {
      setRan(await api.code.run(programFor(walk, e, a.code)))
    } catch (err) {
      setRan({ ok: false, output: '', error: String(err) } as RunResult)
    } finally {
      setRunning(false)
    }
  }
  return (
    <div className="flex flex-col gap-4">
      {showTask && (
        <div className="text-[clamp(1.05rem,2vw,1.25rem)] leading-snug">
          <Markdown>{e.task}</Markdown>
        </div>
      )}
      {walk.databases && e.kind !== 'predict' && <ExampleData walk={walk} uses={e} variant={0} canRun={canRun} />}
      {isCodeExercise(e) && (
        <CodeEditor value={a.code} onChange={disabled ? undefined : (code) => set({ code })} readOnly={disabled} language={q.language} minHeight={e.kind === 'scratch' ? '120px' : '180px'} maxHeight="520px" label="Your code" />
      )}
      {e.kind === 'fill' && <FillBlanks code={e.code} blanks={e.blanks} values={a.blanks} reveal={false} onChange={(blanks) => !disabled && set({ blanks })} />}
      {e.kind === 'predict' && (
        <>
          <CodeEditor value={e.code} language={q.language} readOnly label="Code to read" />
          <div>
            <div className="mb-1.5 text-[0.84rem] font-medium text-ink/80">What does it print?</div>
            <Textarea
              rows={Math.min(8, Math.max(2, e.output.split('\n').length + 1))}
              value={a.output}
              disabled={disabled}
              onChange={(ev) => set({ output: ev.target.value })}
              className="font-mono text-[0.9rem]"
              placeholder="Type the output exactly"
              spellCheck={false}
            />
          </div>
        </>
      )}
      {isCodeExercise(e) && canRun && !disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="soft" onClick={() => void tryIt()} disabled={running || !a.code.trim()} title="Run your code to see what it does (it isn’t marked until you hand it in)">
            {running ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} Run
          </Button>
          <span className="text-[0.84rem] text-muted">Running doesn’t mark it.</span>
        </div>
      )}
      {!canRun && addonFor(q.language) && !disabled && (
        <p className="text-[0.84rem] text-muted">Install the code add-on for {q.language} (Settings → Code add-ons) to run your code and have it marked by running. Without it, it’s checked for the key parts.</p>
      )}
      {ran && <RanBox result={ran} label="What your code does" />}
    </div>
  )
}

/** A coding question gone over: what you put, and the answer. */
export function CodeAnswerCompare({ q, answer, feedback }: { q: CourseTestCode; answer: string; feedback?: string }) {
  const e = q.exercise
  const mono = 'whitespace-pre-wrap rounded-lg bg-surface-2 p-3 font-mono text-[0.86rem]'
  return (
    <div className="flex flex-col gap-2 text-[0.92rem]">
      {(e.kind === 'fix' || e.kind === 'fill' || e.kind === 'predict') && (
        <div>
          <div className="mb-1 text-[0.78rem] font-semibold text-muted">{e.kind === 'fix' ? 'The code with the bug' : 'The code'}</div>
          <pre className={mono}>{e.kind === 'fix' ? e.starter : e.code}</pre>
        </div>
      )}
      <div>
        <div className="mb-1 text-[0.78rem] font-semibold text-muted">You put</div>
        <pre className={mono}>{answer.trim() || '(nothing)'}</pre>
      </div>
      {feedback?.trim() && <p className="text-muted">{feedback}</p>}
      <div>
        <div className="mb-1 text-[0.78rem] font-semibold text-good">{e.kind === 'predict' ? 'What it prints' : e.kind === 'fill' ? 'The blanks' : 'An answer'}</div>
        <pre className={mono}>{codeRightAnswer(q)}</pre>
      </div>
    </div>
  )
}

export { codeAnswerText }
