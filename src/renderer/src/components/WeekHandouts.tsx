import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Download, FileText, PencilLine } from 'lucide-react'
import type { CourseFull, WeekFull } from '@shared/course'
import { handoutProgress, type Handout } from '@shared/handout'
import { api, errorText } from '../lib/api'
import { toast } from '../lib/store'
import { HandoutPaper, academicYear, type PaperKind } from './HandoutPaper'
import { Button, Menu, MenuItem } from './ui'

// Every handout a week has, in one PDF: a cover with the course, the week and
// what's inside, then each topic's handout from a new page, answers at its back.

interface Sheet {
  id: string
  h: Handout
  codes: Record<string, string> | null
}

const KIND_NAME: Record<PaperKind, string> = { blank: '', filled: ' (filled in)', marked: ' (marked)' }

function WeekPaper({ course, week, sheets, kind }: { course: string; week: string; sheets: Sheet[]; kind: PaperKind }) {
  return (
    <>
      <div className="handout-paper hp-cover">
        <p className="hp-cover-course">{course}</p>
        <h1>{week}</h1>
        <p>
          Handouts{KIND_NAME[kind]} · {academicYear()}
        </p>
        <ol>
          {sheets.map((s) => (
            <li key={s.id}>
              <a href={`#handout-${s.id}`}>{s.h.title}</a>
            </li>
          ))}
        </ol>
      </div>
      {sheets.map((s) => (
        <div key={s.id} id={`handout-${s.id}`} className="hp-sheet">
          <HandoutPaper h={s.h} course={`${course} · ${week}`} kind={kind} codes={s.codes} />
        </div>
      ))}
    </>
  )
}

/** Diagrams and pictures are drawn after the text: wait for them, but not for ever. */
async function drawn() {
  await new Promise((ok) => setTimeout(ok, 400))
  await document.fonts.ready
  const waiting = () => {
    const sheet = document.querySelector('.print-sheet')
    return !!sheet && (!!sheet.querySelector('.skeleton') || [...sheet.querySelectorAll('img')].some((i) => !i.complete))
  }
  for (let i = 0; i < 100 && waiting(); i++) await new Promise((ok) => setTimeout(ok, 100))
}

/** The week's "Handouts PDF" button. Nothing until a topic has a handout. */
export function WeekHandoutsPdf({ course, week }: { course: CourseFull; week: WeekFull }) {
  const [job, setJob] = useState<{ sheets: Sheet[]; kind: PaperKind } | null>(null)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const handouts = week.topics.flatMap((t) => (t.handout ? [{ id: t.id, h: { ...t.handout, results: t.handout.results ?? {} } }] : []))
  if (!handouts.length) return null

  const save = async (kind: PaperKind) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      // Without its codes a handout still prints: you hand in from the computer's own code.
      let noCodes: unknown = null
      const sheets = await Promise.all(
        handouts.map(async (x) => ({
          ...x,
          codes: kind !== 'blank' ? null : await api.courses.handoutCodes({ topicId: x.id }).catch((e) => ((noCodes = e), null))
        }))
      )
      if (noCodes) toast(`Some handouts have no codes on this copy: ${errorText(noCodes)}`, 'info')
      setJob({ sheets, kind })
      await drawn()
      // You've left the week: there's nothing laid out any more, and it would print the page you're on.
      if (!document.querySelector('.print-sheet')) return void toast('The handouts PDF stopped because you left the week', 'info')
      const r = await api.courses.weekHandoutsPdf({
        name: `${course.name.slice(0, 100)} – ${week.label.slice(0, 60)} handouts${KIND_NAME[kind]}`,
        footer: `${course.name.slice(0, 180)} – ${week.label.slice(0, 80)} handouts ${academicYear()}`
      })
      if (r) toast('PDF saved', 'good')
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      working.current = false
      setJob(null)
      setBusy(false)
    }
  }

  return (
    <>
      <Menu
        trigger={(open) => (
          <Button onClick={open} disabled={busy} loading={busy} title={`${handouts.length === 1 ? 'The handout' : `All ${handouts.length} handouts`} in ${week.label}, as one PDF`}>
            <Download className="size-4" /> Handouts PDF
          </Button>
        )}
      >
        {(close) => (
          <>
            <MenuItem icon={<FileText className="size-4" />} onClick={() => (close(), void save('blank'))}>
              Blank, answers at the back of each
            </MenuItem>
            <MenuItem icon={<PencilLine className="size-4" />} onClick={() => (close(), void save('filled'))}>
              Filled in, full working
            </MenuItem>
            {handouts.some((x) => handoutProgress(x.h).tried > 0) && (
              <MenuItem icon={<Check className="size-4" />} onClick={() => (close(), void save('marked'))}>
                With your marks
              </MenuItem>
            )}
          </>
        )}
      </Menu>
      {job &&
        createPortal(
          <div className="print-sheet">
            <WeekPaper course={course.name} week={week.label} sheets={job.sheets} kind={job.kind} />
          </div>,
          document.body
        )}
    </>
  )
}
