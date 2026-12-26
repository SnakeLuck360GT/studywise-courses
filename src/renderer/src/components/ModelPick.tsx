import { useState } from 'react'
import { TASK_INFO, type TaskId } from '@shared/tasks'
import { useStore } from '../lib/store'
import { IS_MOBILE, IS_SITE } from '../lib/platform'
import { Segmented, cx } from './ui'

/** The models you can pick for writing an exam: Opus writes the best questions, Sonnet uses about half as much. */
export const EXAM_MODELS = ['opus', 'sonnet'] as const
export type ExamModel = (typeof EXAM_MODELS)[number]

/** Each kind of exam remembers its own pick, starting from the model its task usually uses. */
const EXAM_TASK: Record<ExamKind, TaskId> = { cram: 'course_test_write', course: 'course_test_write', week: 'course_week_test', code: 'course_code_test', worksheet: 'course_worksheet' }
export type ExamKind = 'cram' | 'course' | 'week' | 'code' | 'worksheet'

const key = (kind: ExamKind) => `studywise.examModel.${kind}`
const isExamModel = (v: unknown): v is ExamModel => EXAM_MODELS.includes(v as ExamModel)

/** The model last picked for this kind of exam. */
export function lastExamModel(kind: ExamKind): ExamModel {
  const saved = localStorage.getItem(key(kind))
  if (isExamModel(saved)) return saved
  return TASK_INFO[EXAM_TASK[kind]].defaultModel === 'sonnet' ? 'sonnet' : 'opus'
}

export const rememberExamModel = (kind: ExamKind, m: ExamModel) => localStorage.setItem(key(kind), m)

/** The model to write this kind of exam with, remembered for next time. */
export function useExamModel(kind: ExamKind): [ExamModel, (m: ExamModel) => void] {
  const [model, setModel] = useState<ExamModel>(() => lastExamModel(kind))
  const set = (m: ExamModel) => {
    rememberExamModel(kind, m)
    setModel(m)
  }
  return [model, set]
}

/** Only with Claude (Ollama has its own model, in Settings). */
export const useCanPickModel = () => useStore((s) => s.ai?.provider !== 'ollama') && !IS_MOBILE && !IS_SITE

/** Opus or Sonnet, for this exam. */
export function ModelPick({ value, onChange, className }: { value: ExamModel; onChange: (m: ExamModel) => void; className?: string }) {
  if (!useCanPickModel()) return null
  return (
    <div className={cx('flex items-center gap-2 text-[0.88rem]', className)} title="Opus writes the best questions. Sonnet uses about half as much of your plan, with simpler wrong options and a looser copy of your examples.">
      <span className="text-muted">Model</span>
      <Segmented
        value={value}
        onChange={onChange}
        options={[
          { value: 'opus', label: 'Opus' },
          { value: 'sonnet', label: 'Sonnet' }
        ]}
      />
    </div>
  )
}

/** The picker for one kind of exam, remembering what you pick (the write reads it with lastExamModel). */
export function ExamModelPick({ kind, className }: { kind: ExamKind; className?: string }) {
  const [model, setModel] = useExamModel(kind)
  return <ModelPick value={model} onChange={setModel} className={className} />
}
