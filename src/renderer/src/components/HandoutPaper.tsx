import type { CSSProperties } from 'react'
import { handoutSteps, headingNumbers, isRight, partLetter, questionLabels, questionPoints, type Handout, type HandoutPart, type HandoutQuestion } from '@shared/handout'
import { Markdown } from './Markdown'
import { Qr } from './Qr'

// A handout as printed: A4, plain black and white, like a class handout. Blank
// (answers at the back), filled in (the full working written in the gaps), or
// with your marks. Styled by .handout-paper in styles.css; also shown on screen.

export type PaperKind = 'blank' | 'filled' | 'marked'

/** "2026-27": the academic year it is now (they start in September). */
export function academicYear(at = new Date()): string {
  const y = at.getMonth() >= 8 ? at.getFullYear() : at.getFullYear() - 1
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`
}

/** Room to write a part's working by hand: about as many lines as it takes, and a bit. A table to fill in is its own room. */
const gapCm = (p: HandoutPart) => {
  const lines = p.working.split('\n').filter((l) => l.trim() && !/^\s*[<|]/.test(l)).length + (p.answer ? 1 : 0)
  return Math.max(2, Math.min(9, 0.8 + Math.max(lines, p.points.length * 1.5) * 0.62))
}

function Part({ q, i, kind, answered }: { q: HandoutQuestion; i: number; kind: PaperKind; answered: boolean }) {
  const p = q.parts[i]
  const letter = partLetter(q, i)
  return (
    <div className="hp-part">
      <div className="hp-row">
        {letter && <b className="hp-letter">{letter}</b>}
        <Markdown className="hp-md">{p.q}</Markdown>
      </div>
      {kind === 'filled' ? (
        <div className="hp-ink">
          {p.working && <Markdown className="hp-md">{p.working}</Markdown>}
          {p.answer && (
            <div className="hp-row">
              <b>Answer:</b>
              <Markdown className="hp-md">{p.answer}</Markdown>
            </div>
          )}
        </div>
      ) : kind === 'marked' && answered ? null : (
        <div className="hp-gap" style={{ '--gap': `${gapCm(p)}cm` } as CSSProperties} />
      )}
    </div>
  )
}

export function HandoutPaper({ h, course, kind, codes }: { h: Handout; course: string; kind: PaperKind; /** Each question's link, by its place: a tiny code beside it. */ codes?: Record<string, string> | null }) {
  const labels = questionLabels(h.blocks)
  const numbers = headingNumbers(h.blocks)
  const questions = h.blocks.flatMap((b, i) => (b.type === 'question' ? [{ q: b, i }] : []))
  return (
    <div className="handout-paper">
      <table>
        <tbody>
          <tr>
            <td className="hp-title">{h.title}</td>
            <td style={{ width: '32%' }}>
              {course}
              <br />
              {academicYear()}
            </td>
          </tr>
          <tr>
            <td colSpan={2}>Name:</td>
          </tr>
          <tr>
            <td>Class:</td>
            <td>Teacher:</td>
          </tr>
        </tbody>
      </table>
      {h.aims.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Aims</th>
            </tr>
          </thead>
          <tbody>
            {h.aims.map((a, i) => (
              <tr key={i}>
                <td>
                  <Markdown className="hp-md">{a}</Markdown>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {h.blocks.map((b, i) => {
        if (b.type === 'heading')
          return (
            <h2 key={i}>
              {numbers.get(i)}. {b.text}
            </h2>
          )
        if (b.type === 'notes')
          return (
            <div key={i} className="hp-notes">
              {b.hint && <Markdown className="hp-hint">{b.hint}</Markdown>}
              <Markdown className="hp-md">{b.md}</Markdown>
            </div>
          )
        if (b.type === 'box')
          return (
            <div key={i} className="hp-box">
              {b.title && <b>{b.title}</b>}
              <Markdown className="hp-md">{b.md}</Markdown>
            </div>
          )
        if (b.type === 'example')
          return (
            <section key={i} className="hp-question hp-example">
              <div className="hp-start">
                {b.hint && <Markdown className="hp-hint">{b.hint}</Markdown>}
                <h3>{labels.get(i)}</h3>
                <Markdown className="hp-md">{b.stem}</Markdown>
              </div>
              <ol className="hp-steps">
                {b.steps.map((s, k) => (
                  <li key={k}>
                    <b className="hp-step">{k + 1}</b>
                    <div>
                      {s.say && <Markdown className="hp-md hp-say">{s.say}</Markdown>}
                      {s.working && <Markdown className="hp-md hp-board">{s.working}</Markdown>}
                    </div>
                  </li>
                ))}
              </ol>
              {b.answer && (
                <div className="hp-row">
                  <b>Answer:</b>
                  <Markdown className="hp-md">{b.answer}</Markdown>
                </div>
              )}
            </section>
          )
        const r = kind === 'marked' ? h.results[i] : undefined
        const link = kind !== 'filled' ? codes?.[i] : undefined
        return (
          <section key={i} className={`hp-question hp-${b.kind}`}>
            <div className="hp-start">
              {/* A link as well as a code: tapping it works where the handout is open (Goodnotes), since an iPad can't scan itself. */}
              {link && (
                <a className="hp-code" href={link}>
                  <Qr text={link} size="1.7cm" label={`Code to hand in ${labels.get(i)}`} className="" />
                  Scan or tap
                </a>
              )}
              {b.hint && <Markdown className="hp-hint">{b.hint}</Markdown>}
              <h3>{labels.get(i)}</h3>
              {b.stem && <Markdown className="hp-md">{b.stem}</Markdown>}
            </div>
            <div className="hp-parts">
              {b.parts.map((_, k) => (
                <Part key={k} q={b} i={k} kind={kind} answered={!!r} />
              ))}
            </div>
            {r && (
              <div className="hp-ink">
                {r.read && <Markdown className="hp-md">{r.read}</Markdown>}
                <p>
                  <b>
                    {r.got.length}/{questionPoints(b).length}
                  </b>
                </p>
                <ul className="hp-ticks">
                  {questionPoints(b).map((p, k) => (
                    <li key={k}>
                      <b>{r.got.includes(k) ? '✓' : '✗'}</b>
                      <Markdown className="hp-md">{p}</Markdown>
                    </li>
                  ))}
                </ul>
                {r.feedback && <Markdown className="hp-md">{r.feedback}</Markdown>}
              </div>
            )}
          </section>
        )
      })}
      {kind === 'blank' && (
        <div className="hp-answers">
          <h2>ANSWERS</h2>
          <div className="hp-columns">
            {questions.map(({ q, i }) => (
              <div key={i} className="hp-answer">
                <b>{labels.get(i)}</b>
                {q.parts.map((p, k) => (
                  <div key={k} className="hp-row">
                    {partLetter(q, k) && <b className="hp-letter">{partLetter(q, k)}</b>}
                    <div className="hp-md">
                      {p.working && <Markdown>{p.working}</Markdown>}
                      {p.answer && <Markdown>{`**Answer:** ${p.answer}`}</Markdown>}
                      {q.kind === 'exam' && (
                        <ul>
                          {p.points.map((x, n) => (
                            <li key={n}>
                              <Markdown>{`${x} **[1]**`}</Markdown>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** The first step that isn't finished: where the lesson opens. */
export function firstUndone(h: Handout): number {
  const steps = handoutSteps(h.blocks)
  const at = steps.findIndex((s) => {
    const q = s.question === null ? null : h.blocks[s.question]
    return q?.type === 'question' && !isRight(q, h.results[s.question!])
  })
  return at < 0 ? 0 : at
}
