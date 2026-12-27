import type { TaskId } from '@shared/tasks'

// Deterministic fake output for every task (AI_MOCK=1). Kept close to the real
// shapes so the UI and tests exercise the same parsing paths.

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
}

interface MockCard {
  card_id: string
  type: string
  front: string
  back: string
  blanks?: string[]
}

function parseCards(v: unknown): MockCard[] {
  try {
    const arr = typeof v === 'string' ? JSON.parse(v) : v
    return Array.isArray(arr) ? (arr as MockCard[]) : []
  } catch {
    return []
  }
}

const firstLine = (s: string) => String(s ?? '').split('\n').find((l) => l.trim())?.replace(/^[-*]\s*/, '').trim() ?? ''

/** Tests: the prompts the mock was sent for each task, as they would have gone to the AI. */
export const mockPrompts: Partial<Record<TaskId, string[]>> = {}

export function mockResponse(task: TaskId, mode: string, vars: Record<string, unknown>, prompt: string): { text: string; structured: unknown } {
  ;(mockPrompts[task] ??= []).push(prompt)
  const v = (k: string) => String(vars[k] ?? '')
  // Tests: a first reply in the wrong shape, so the repair step runs.
  if (vars.mock_bad_json && !prompt.includes('<reply>')) return { text: JSON.stringify({ wrong_shape: true, padding: 'x'.repeat(300) }), structured: null }
  switch (task) {
    case 'generate_notes': {
      const title = v('title') || 'the topic'
      const src = v('source_text').slice(0, 200).replace(/\s+/g, ' ')
      const text = `## What is ${title}?\nbasically the main idea in one line\n\n## The 3 important terms:\n**Term one:**\n- a simple definition\n\n**Term two:**\n- another simple definition\n\n| Term | Simple meaning |\n|---|---|\n| $E = hf$ | energy of a photon |\n\n\`\`\`mermaid\nflowchart LR\n  A[Source] --> B[Notes]\n\`\`\`\n\nRemember: ${src ? 'the source starts with ' + src.slice(0, 60) : 'everything here is examinable'}\n`
      return { text, structured: null }
    }
    case 'generate_cards': {
      if (mode === 'json') {
        const n = Math.max(1, Math.min(20, Number(vars.count) || 3))
        const cards = Array.from({ length: n }, (_, i) => ({
          front: `Mock question ${i + 1}`,
          back: `the **answer** ${i + 1}`,
          options:
            v('card_type') === 'multiple_choice'
              ? [
                  { text: `answer ${i + 1}`, correct: true },
                  { text: 'wrong a', correct: false },
                  { text: 'wrong b', correct: false },
                  { text: 'wrong c', correct: false }
                ]
              : null,
          tags: ['mock'],
          hints: null,
          language: null
        }))
        return { text: JSON.stringify({ cards }), structured: { cards } }
      }
      if (prompt.trim() === 'continue') {
        return { text: '```\nWhat is mock continuation?/#*#/the second part\n#\nName the 2 mock things (2)/#*#/- first thing\n\n- second thing\n```', structured: null }
      }
      const text =
        '```\nWhat is the work function?/#*#/the minimum energy needed to remove an electron from the surface of a metal\n#\nExplain why a threshold frequency exists (2)/#*#/- below the threshold frequency, photons have less energy than the work function\n\n- so they do not have enough energy to remove an electron\n#\nEach electron can only absorb _________/#*#/one photon of energy\n```'
      return { text, structured: null }
    }
    case 'fix_cards': {
      const front = v('front').replace(/\s*\(\d+\)\s*$/, '')
      const bullets = v('back')
        .split('\n')
        .filter((l) => /^\s*-\s+/.test(l))
      const fixedFront = bullets.length > 1 ? `${front} (${bullets.length})` : front
      const cards = [{ front: fixedFront || 'Fixed question', back: v('back') || 'fixed answer', options: null, tags: null, hints: null, language: null }]
      return { text: JSON.stringify({ cards }), structured: { cards } }
    }
    case 'refactor_cards': {
      // Removes cards about an example, shortens the first other card's answer to its first line, and adds a why-card after it.
      const blocks = v('cards')
        .split(/\n\n(?=#\d+)/)
        .map((b) => ({ n: Number(b.match(/^#(\d+)/)?.[1] ?? 0), mc: /^#\d+ \[multiple choice\]/.test(b), back: b.match(/\nA: ([\s\S]*)$/)?.[1] ?? '', front: b.match(/\nQ: (.*)/)?.[1] ?? '' }))
        .filter((b) => b.n > 0)
      const remove = blocks.filter((b) => /example/i.test(b.front)).map((b) => ({ n: b.n, reason: 'an example, not content' }))
      const first = blocks.find((b) => !b.mc && !remove.some((r) => r.n === b.n))
      const short = first ? first.back.split('\n')[0].replace(/^-\s*/, '') : ''
      const edit = first && short ? [{ n: first.n, front: first.front.replace(/\s*\(\d+\)\s*$/, ''), back: short, reason: 'shorter answer' }] : []
      const add = first ? [{ after: first.n, front: `Why does ${first.front.replace(/\?$/, '').replace(/\s*\(\d+\)\s*$/, '').toLowerCase()} matter?`, back: 'because it is a key idea', reason: 'tests understanding' }] : []
      const out = { summary: `Mock refactor for: ${v('request')}`, edit, remove, add }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'make_questions': {
      const cards = parseCards(vars.cards)
      const questions = cards.map((c) => {
        const h = hash(c.card_id)
        const answer = firstLine(c.back) || 'the answer'
        const base = {
          card_id: c.card_id,
          type: c.type,
          title: null,
          explanation: null,
          question: null,
          options: null,
          correct_index: null,
          expected_answer: null,
          statement: null,
          is_true: null,
          correction: null,
          distractors: null
        }
        switch (c.type) {
          case 'read_understand':
            return { ...base, title: firstLine(c.front).slice(0, 60), explanation: `**${firstLine(c.front)}**\n\nThe key idea: ${answer}.` }
          case 'multiple_choice': {
            const idx = h % 4
            const opts = ['a decoy option', 'another decoy', 'a third decoy']
            opts.splice(idx, 0, answer)
            return { ...base, question: c.front, options: opts, correct_index: idx }
          }
          case 'free_answer':
            return { ...base, question: c.front, expected_answer: c.back }
          case 'true_false': {
            const isTrue = h % 2 === 0
            return { ...base, statement: isTrue ? `${firstLine(c.front)} → ${answer}` : `${firstLine(c.front)} → not ${answer}`, is_true: isTrue, correction: isTrue ? '' : answer }
          }
          case 'choice_blank':
            return { ...base, distractors: (c.blanks ?? []).map((b, i) => [`${b}x`, `option ${i + 1}a`, `option ${i + 1}b`]) }
          default:
            return base
        }
      })
      return { text: JSON.stringify({ questions }), structured: { questions } }
    }
    case 'make_categorize': {
      const cards = parseCards(vars.cards)
      const items = cards.slice(0, 9).map((c, i) => ({ text: firstLine(c.front).slice(0, 60) || `Item ${i + 1}`, category: i % 2 === 0 ? 'Group A' : 'Group B', card_id: c.card_id }))
      while (items.length < 6) items.push({ text: `Extra item ${items.length + 1}`, category: items.length % 2 === 0 ? 'Group A' : 'Group B', card_id: cards[0]?.card_id ?? '' })
      const out = { categories: ['Group A', 'Group B'], items }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'mark_free_answer': {
      const exp = new Set(words(v('expected_answer') || v('back')))
      const got = words(v('user_answer'))
      const hit = got.filter((w) => exp.has(w))
      const ratio = exp.size ? new Set(hit).size / exp.size : 0
      const score = Math.round(Math.min(10, ratio * 10 * 1.4))
      const verdict = score >= 8 ? 'correct' : score >= 4 ? 'partial' : 'wrong'
      const out = {
        score,
        verdict,
        points_found: [...new Set(hit)].slice(0, 5),
        points_missing: [...exp].filter((w) => !hit.includes(w)).slice(0, 5),
        short_feedback: verdict === 'correct' ? 'You covered the key points.' : 'You missed some of the key points.'
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'mark_fill_blank': {
      const exp = v('expected_answer').split(' | ')
      const got = v('user_answer').split(' | ')
      const blanks = exp.map((e, i) => ({ correct: (got[i] ?? '').trim().toLowerCase().slice(0, 3) === e.trim().toLowerCase().slice(0, 3) && !!got[i]?.trim() }))
      return { text: JSON.stringify({ blanks }), structured: { blanks } }
    }
    case 'feedback_wrong': {
      const out = {
        why_wrong: `Your answer "${v('user_answer').slice(0, 80)}" doesn't match the key idea.`,
        takeaways: ['Focus on the definition', 'Link it to an example'],
        how_to_remember: 'Picture it as a story with three steps.'
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'feedback_right': {
      const out = { takeaways: ['You know the core idea', 'Keep linking it to examples'], pro_tip: 'Try explaining it out loud in one sentence.' }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'hint': {
      const n = (v('previous_hints').match(/\n/g) ?? []).length
      const out = { hint: n === 0 ? 'Think about what the question is really asking.' : 'Think about the first step of the process.' }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'custom_action': {
      if (mode === 'json') {
        const cards = [{ front: 'Mock action card', back: 'mock **answer**', options: null, tags: ['mock'], hints: null, language: null }]
        return { text: JSON.stringify({ cards }), structured: { cards } }
      }
      return { text: `### Mock action\n\nHere is a mock response about: ${firstLine(v('front')) || firstLine(v('source_text')) || 'this'}.`, structured: null }
    }
    case 'voice_tag':
      return { text: `[warmly] ${v('text').trim()}`, structured: null }
    case 'explain':
    case 'explain_chat':
      return {
        text: `**${firstLine(v('front')) || 'This concept'}** — explained.\n\n- the core idea: ${firstLine(v('back')) || 'see the card'}\n- an example makes it concrete\n\n$$E = hf$$\n\n${/diagram/i.test(v('mode')) ? '```mermaid\nflowchart LR\n  Q[Question] --> A[Answer]\n```\n' : ''}`,
        structured: null
      }
    case 'note_simplify':
    case 'note_shorten':
    case 'note_fix_formatting':
    case 'note_expand':
      return { text: `${v('source_text').trim()}\n\n- (${task.replace('note_', '')}d by mock)`, structured: null }
    case 'course_outline': {
      const file = v('files').split(',')[0]?.replace(/\s*\(\d+ pages\)\s*$/, '').trim() || 'source.pdf'
      const titles = ['What the photoelectric effect is', 'Work function and threshold frequency', 'Why classical physics fails']
      const out = {
        course: v('module') || 'Mock course',
        topics: titles.map((title, i) => ({
          id: `t${i + 1}`,
          title,
          goal: `After this you can explain ${title.toLowerCase()}.`,
          sections: ['What is it?', 'Key terms:', 'X vs Y:'],
          sources: [{ file, where: `pages ${i * 4 + 1}–${i * 4 + 4}` }],
          needs: i ? [`t${i}`] : [],
          stressed: i === 0 ? ['Electrons are emitted instantly'] : [],
          minutes: 12
        }))
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_topic': {
      const attached = prompt.match(/current working directory: ([^\n]+?)\. Read/)?.[1]?.split(', ')[0] ?? ''
      const title = v('topic_title') || 'Mock topic'
      const h = (x: Record<string, unknown>) => ({ hint: 'Look back at the notes you just read.', why: 'Because that is what the notes say, basically.', ...x })
      const out = {
        id: v('topic_id'),
        title,
        goal: `After this you can explain ${title.toLowerCase()}.`,
        sections: [
          {
            heading: `What is ${title.toLowerCase()}?`,
            notes: `This is the main idea in one plain sentence. Sounds good, right?\n\n**Photoelectron:**\n- this is an electron knocked out of a metal by light\n\nRemember: electrons come out instantly, with no delay.`,
            figure: null,
            questions: [
              h({ type: 'mcq', q: 'What is a photoelectron?', options: ['An electron knocked out by light', 'A photon inside a metal', 'A proton freed by heat', 'An ion made by sound'], answer: 0 }),
              h({ type: 'true_false', q: 'Electrons come out after a short delay.', answer: false }),
              h({ type: 'match', q: 'Match each term to its meaning.', pairs: [{ term: 'Photon', meaning: 'A packet of light' }, { term: 'Photoelectron', meaning: 'An electron freed by light' }, { term: 'Metal', meaning: 'Where the electrons start' }] })
            ]
          },
          {
            heading: 'Key terms:',
            notes: `| Term | Simple meaning |\n|---|---|\n| Work function | energy needed to free an electron |\n| Threshold frequency | lowest frequency that works |\n\nImagine a vending machine that only takes £1 coins: lots of 50p coins won't do it.`,
            figure: attached ? { file: attached, page: 2, caption: 'Look at how the current only starts above the threshold.' } : null,
            questions: [
              h({ type: 'fill_blank', text: 'The [[work function|work-function]] is the energy needed to free an electron.' }),
              h({ type: 'wrong_word', text: 'The threshold frequency is the highest frequency that frees electrons.', wrong: 'highest', correct: 'lowest', variants: [{ text: 'The threshold wavelength is the lowest frequency that frees electrons.', wrong: 'wavelength', correct: 'frequency' }, { text: 'The threshold frequency is the lowest frequency that frees protons.', wrong: 'protons', correct: 'electrons' }] }),
              h({ type: 'order', q: 'Put the steps in order.', items: ['Light hits the metal', 'A photon gives its energy to one electron', 'The electron escapes if the energy beats the work function'] })
            ]
          },
          {
            heading: 'Wave vs particle:',
            notes: `Wave model: brighter light should eventually free electrons.\nParticle model: only the frequency matters.\n\nThe trade off is that: neither model alone explains everything.`,
            figure: null,
            questions: [
              h({ type: 'sort', q: 'Which model predicts each?', buckets: ['Wave', 'Particle'], items: [{ item: 'Delay at low brightness', bucket: 'Wave' }, { item: 'Threshold frequency', bucket: 'Particle' }, { item: 'Instant emission', bucket: 'Particle' }, { item: 'Any frequency works', bucket: 'Wave' }] }),
              h({ type: 'explain', q: 'Why does brighter red light still not free electrons?', model: 'Each photon of red light has too little energy, and one photon frees one electron, so more photons does not help.', points: ['each photon has too little energy', 'one photon frees one electron', 'brightness only adds more photons'] })
            ]
          }
        ],
        check: [
          h({ type: 'true_false', q: 'Doubling the brightness doubles the energy of each photoelectron.', answer: false }),
          h({ type: 'mcq', q: 'A metal has a high work function. What do you need?', options: ['Higher frequency light', 'Brighter light', 'Longer exposure', 'A warmer metal'], answer: 0 }),
          h({ type: 'explain', q: 'Explain what the threshold frequency is.', model: 'The lowest frequency of light that can free electrons from a metal.', points: ['lowest frequency', 'frees electrons', 'depends on the metal'] })
        ],
        cards: [
          { front: 'What is a photoelectron?', back: 'An electron knocked out of a metal by light', section: 1 },
          { front: 'What is the work function?', back: 'The minimum energy needed to free an electron from a metal', section: 2 },
          { front: 'What is the threshold frequency?', back: 'The lowest light frequency that frees electrons', section: 2 },
          { front: 'Does brighter light give faster photoelectrons?', back: '- No\n- brighter light means more photons, not more energy per photon', section: 3 }
        ]
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_trim': {
      // Suggests the cards that test an example or a company, like the real thing would.
      const lines = v('cards').split('\n').filter((l) => /^\d+\./.test(l))
      const remove = lines.filter((l) => /example|compan|imagine/i.test(l)).map((l) => ({ n: Number(l.match(/^(\d+)\./)![1]), reason: 'an example, not examinable' }))
      // Cutting down: every other remaining card goes too.
      if (/CUT DOWN TO KEY CONTENT/.test(v('instructions')) || /CUT DOWN TO KEY CONTENT/.test(prompt)) {
        const gone = new Set(remove.map((r) => r.n))
        lines
          .map((l) => Number(l.match(/^(\d+)\./)![1]))
          .filter((n) => !gone.has(n))
          .forEach((n, i) => i % 2 === 1 && remove.push({ n, reason: 'minor detail' }))
      }
      const out = { remove }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_combine': {
      // Matches B sections to A sections by heading words, and combines them as A's notes plus B's paragraphs A doesn't have.
      const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((w) => w.length > 2))
      const alike = (x: string, y: string) => {
        const a = words(x)
        const b = words(y)
        const both = [...a].filter((w) => b.has(w)).length
        return a.size && b.size ? both / Math.min(a.size, b.size) >= 0.5 : false
      }
      const parts: { part: number; sections: { a: number; b: number[]; notes: string }[] }[] = []
      for (const block of v('parts').split(/^### Part /m).slice(1)) {
        const part = Number(block.match(/^(\d+)/)?.[1])
        const secs = [...block.matchAll(/^#### ([AB])(\d+)\. (.*)\n([\s\S]*?)(?=^#### [AB]\d+\. |^Version [AB]:|(?![\s\S]))/gm)].map((m) => ({ side: m[1], n: Number(m[2]), heading: m[3], notes: m[4].trim() }))
        const as = secs.filter((s) => s.side === 'A')
        const out = new Map<number, { a: number; b: number[]; notes: string }>()
        for (const b of secs.filter((s) => s.side === 'B')) {
          const a = as.find((x) => alike(x.heading, b.heading))
          if (!a) continue
          const cur = out.get(a.n) ?? { a: a.n, b: [], notes: a.notes }
          const have = cur.notes.split(/\n\s*\n/).map((p) => p.trim())
          const extra = b.notes.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && !have.includes(p))
          out.set(a.n, { a: a.n, b: [...cur.b, b.n], notes: [cur.notes, ...extra].join('\n\n') })
        }
        parts.push({ part, sections: [...out.values()] })
      }
      const out = { parts }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_dedupe': {
      // Pairs questions that use the same words in any order, keeping the longer, like the real thing would for a reworded repeat.
      const same: { group: number; a: number; b: number; keep: 'a' | 'b' }[] = []
      for (const block of v('groups').split(/^### Group /m).slice(1)) {
        const group = Number(block.match(/^(\d+)/)?.[1])
        const side = (tag: string) => [...block.matchAll(new RegExp(`^${tag}(\\d+)\\. (.*)$`, 'gm'))].map((m) => ({ n: Number(m[1]), text: m[2] }))
        const key = (t: string) => (JSON.parse(t).q ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter(Boolean).sort().join(' ')
        const used = new Set<number>()
        for (const b of side('B')) {
          const a = side('A').find((x) => !used.has(x.n) && key(x.text) === key(b.text))
          if (a) {
            used.add(a.n)
            same.push({ group, a: a.n, b: b.n, keep: b.text.length > a.text.length ? 'b' : 'a' })
          }
        }
      }
      const out = { same }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_week_test': {
      const topics = v('topics')
        .split('\n')
        .map((l) => l.match(/^-\s*([^:(]+)/)?.[1]?.trim())
        .filter((t): t is string => !!t)
      const n = Math.max(1, Math.min(25, Number(v('count')) || 10))
      const hard = /^Hard/.test(v('difficulty'))
      const out = {
        questions: Array.from({ length: n }, (_, i) => ({
          type: 'mcq',
          q: `${hard ? 'A metal is lit with light just above its threshold frequency. ' : ''}Question ${i + 1}: what frees an electron from a metal?`,
          options: ['One photon with enough energy', 'Lots of dim photons together', 'Heating the metal slowly', 'A stronger magnetic field'],
          answer: 0,
          hint: 'Think about one photon and one electron.',
          why: 'One photon gives all its energy to one electron, so only the photon’s energy matters.',
          topic: topics[i % Math.max(1, topics.length)] ?? ''
        }))
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_test_plan': {
      // One question per topic in turn, as many of each kind as asked; says whether it saw examples.
      const topics = v('topics')
        .split('\n')
        .map((l) => l.match(/^-\s*([^(]+?)\s*(\(|$)/)?.[1]?.trim())
        .filter((t): t is string => !!t)
      const essay = Number(v('counts').match(/(\d+) essay/)?.[1] ?? 0)
      const code = Number(v('counts').match(/(\d+) coding/)?.[1] ?? 0)
      // Nothing asked for (a bare schema check): one multiple choice.
      const mcq = Number(v('counts').match(/(\d+) multiple choice/)?.[1] ?? (essay || code ? 0 : 1))
      const examples = !/^\(None/.test(v('examples'))
      const topic = (i: number) => topics[i % Math.max(1, topics.length)] ?? ''
      const out = {
        style: {
          mcq: mcq ? (examples ? 'Like your examples: short scenarios with four options.' : 'Exam-style, four options.') : '',
          essay: essay ? (examples ? 'Like your examples: “Explain…” questions with the marks in brackets.' : 'Exam-style, marks in brackets.') : '',
          code: code ? 'Short Python tasks: write a function, or predict what code prints.' : ''
        },
        questions: [
          ...Array.from({ length: mcq }, (_, i) => ({ kind: 'mcq', topic: topic(i), focus: `What frees an electron (${i + 1})`, marks: 1 })),
          ...Array.from({ length: code }, (_, i) => ({ kind: 'code', topic: topic(i), focus: `${i % 2 ? 'Predict' : 'Write'}: doubling a number (${i + 1})`, marks: 3 })),
          ...Array.from({ length: essay }, (_, i) => ({ kind: 'essay', topic: topic(i), focus: `Explain the photoelectric effect (${i + 1})`, marks: 4 }))
        ]
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_test_write': {
      // One question per line of the plan, of the kind it says, with as many mark-scheme points as its marks.
      const planned = [...v('plan').matchAll(/^\d+\. (Multiple choice|(?:Essay|Coding), (\d+) marks?) · (.*?) · (.*)$/gm)]
      // No plan sent (a bare schema check): one multiple choice.
      const lines = planned.length ? planned : [['', 'Multiple choice', '', '', 'A question']]
      const out = {
        questions: lines.map((m, i) =>
          m[1].startsWith('Coding')
            ? {
                type: 'code',
                language: 'Python',
                marks: Number(m[2]),
                topic: m[3],
                exercise:
                  i % 2
                    ? { kind: 'predict', task: `${m[4]}: what does this print?`, hint: 'Work it out line by line.', code: 'x = 4\nprint(x * 2)', output: '8' }
                    : {
                        kind: 'write',
                        task: `${m[4]}: write a function \`double(n)\` that returns n times two.`,
                        hint: 'Multiply by two.',
                        starter: 'def double(n):\n    # your code here',
                        solution: 'def double(n):\n    return n * 2',
                        run: '{{code}}\nprint(double(2))\nprint(double(-3))',
                        must: [{ any: ['return'], why: 'returns the answer' }],
                        must_not: []
                      }
              }
            : m[1] === 'Multiple choice'
            ? {
                type: 'mcq',
                q: `${m[4]}: what frees an electron from a metal?`,
                options: ['One photon with enough energy', 'Lots of dim photons together', 'Heating the metal slowly', 'A stronger magnetic field'],
                answer: 0,
                hint: 'Think about one photon and one electron.',
                why: 'One photon gives all its energy to one electron.',
                topic: m[3]
              }
            : {
                type: 'essay',
                q: `${m[4]}. [${m[2]} marks]`,
                model: 'One photon gives all its energy to one electron, so only frequency matters.',
                points: Array.from({ length: Number(m[2]) }, (_, i) => `Point ${i + 1}`),
                hint: 'Start with one photon and one electron.',
                topic: m[3]
              }
        )
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_revision_guide': {
      // A guide with a section per topic the log names, in the shape the prompt asks for.
      const topics = [...new Set([...v('mistakes').matchAll(/^### Topic: (.*)$/gm)].map((m) => m[1]))]
      const text = `## What to fix first:\n${topics.map((t) => `- **${t}**: the gap in one line`).join('\n')}\n\n${topics
        .map((t) => `## ${t}:\n**What went wrong:** you picked a near miss\n\n**The idea, properly:**\n- one photon frees one electron\n\n| Wrong idea | Right idea |\n|---|---|\n| brighter means more energy | frequency sets the energy |\n\n**Remember:** frequency, not brightness`)
        .join('\n\n')}\n\n## Test yourself:\n> [!question]- Why doesn't dim blue light fail?\n> each photon has enough energy\n\n## Night-before summary:\n- ${v('count')} questions went into this guide\n`
      return { text, structured: null }
    }
    case 'course_update': {
      const ids = [...v('topics').matchAll(/"id": "([^"]+)"/g)].map((m) => m[1])
      const file = v('files').split(',')[0]?.replace(/\s*\(\d+ pages\)\s*$/, '').trim() || 'notes.txt'
      const out = {
        summary: 'Added a section on stopping voltage, and a new topic on photon momentum.',
        updates: ids.length ? [{ topic: ids[0], sections: ['What is stopping voltage?'], sources: [{ file, where: '' }], stressed: ['Stopping voltage measures the fastest electrons'] }] : [],
        topics: [{ id: 'n1', title: 'Photon momentum', goal: 'After this you can explain photon momentum.', sections: ['What is photon momentum?', 'Momentum vs energy:'], sources: [{ file, where: '' }], needs: ids.slice(0, 1), stressed: [], minutes: 8 }]
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_extend': {
      const h = (x: Record<string, unknown>) => ({ hint: 'Look back at the new notes.', why: 'Because that is what the new notes say.', ...x })
      const heading = v('new_sections').split('\n')[0]?.replace(/^-\s*/, '').trim() || 'New section'
      const out = {
        sections: [
          {
            heading,
            notes: 'Remember the work function from earlier? The **stopping voltage** is the voltage that just stops the fastest photoelectrons.\n\n- this tells you their maximum kinetic energy',
            figure: null,
            questions: [
              h({ type: 'true_false', q: 'The stopping voltage stops the fastest photoelectrons.', answer: true }),
              h({ type: 'mcq', q: 'What does the stopping voltage tell you?', options: ['Their maximum kinetic energy', 'The number of photons', 'The colour of the metal', 'The work function only'], answer: 0 })
            ]
          }
        ],
        check: [h({ type: 'explain', q: 'What does the stopping voltage measure?', model: 'The voltage that just stops the fastest photoelectrons, which gives their maximum kinetic energy.', points: ['stops the fastest photoelectrons', 'gives maximum kinetic energy'] })],
        cards: [{ front: 'What is the stopping voltage?', back: 'The voltage that just stops the fastest photoelectrons.', section: 1 }]
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_mark': {
      const exp = new Set(words(v('model')))
      const got = new Set(words(v('answer')).filter((w) => exp.has(w)))
      const score = Math.round(Math.min(10, (exp.size ? got.size / exp.size : 0) * 14))
      const points = v('points').split('\n').map((p) => p.replace(/^-\s*/, '').trim()).filter(Boolean)
      const hit = points.filter((p) => words(p).some((w) => got.has(w)))
      const out = {
        score: points.length ? Math.round((hit.length / points.length) * 10) : score,
        marks: hit.length,
        got: hit,
        missed: points.filter((p) => !hit.includes(p)),
        wrong: '',
        feedback: score >= 8 ? 'Nice, you nailed the main idea.' : 'You got part of it. Have another look at the key points you missed.'
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_worksheet': {
      const lines = [...v('plan').matchAll(/^\d+\. (.*)$/gm)].map((m) => m[1].trim())
      const out = {
        title: 'Photon energy practice',
        questions: (lines.length ? lines : ['A topic']).map((topic, i) => ({
          topic,
          q: `Light of frequency $${i + 5} \\times 10^{14}$ Hz hits a metal with work function $2.0 \\times 10^{-19}$ J. Find the maximum kinetic energy of the electrons it frees. [3 marks]`,
          answer: `$$E = hf = 6.63 \\times 10^{-34} \\times ${i + 5} \\times 10^{14}$$\n\nThen $E_k = hf - \\phi$.`,
          points: ['Method: uses $E = hf$', 'Method: takes away the work function', 'Accuracy: the right energy, in joules']
        }))
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_handout': {
      const q = (n: number, marks: number) => ({ q: `Find $E$ for a frequency of $${n} \\times 10^{14}$ Hz.${marks > 1 ? ` [${marks} marks]` : ''}`, working: `$E = hf$\n\n$E = 6.63 \\times 10^{-34} \\times ${n} \\times 10^{14}$`, answer: `$${(6.63 * n).toFixed(1)} \\times 10^{-20}$ J`, points: Array.from({ length: marks }, (_, i) => (i ? 'Accuracy: the right energy, in joules' : 'Method: uses $E = hf$')) })
      const out = {
        title: v('topic'),
        aims: ['Find the energy of a photon', 'Use the work function'],
        blocks: [
          { type: 'heading', title: 'Photon energy' },
          { type: 'notes', md: '- Light comes in packets called photons.\n- Each one’s energy depends only on its frequency.', hint: 'What happens to $E$ when $f$ doubles?' },
          { type: 'box', title: 'Photon energy', md: '$$E = hf$$' },
          { type: 'example', stem: 'Find $E$ for a frequency of $5 \\times 10^{14}$ Hz.', steps: [{ say: 'We know the frequency and want the energy, so this is the formula that links them.', working: '$E = hf$' }, { say: 'Now put the numbers in. Watch the powers: they add.', working: '$E = 6.63 \\times 10^{-34} \\times 5 \\times 10^{14}$' }], answer: '$33.1 \\times 10^{-20}$ J' },
          { type: 'question', kind: 'practice', stem: 'Take $h = 6.63 \\times 10^{-34}$ J s.', parts: [q(5, 1), q(6, 1)] },
          { type: 'question', kind: 'practice', stem: '', hint: 'Which constant do you need?', parts: [q(7, 1), q(8, 1)] },
          { type: 'heading', title: 'The work function' },
          { type: 'notes', md: '- It’s the least energy that frees an electron.' },
          { type: 'question', kind: 'exam', stem: 'A metal is lit with light.', parts: [q(9, 2)] }
        ]
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_question_help':
      return { text: `What does your first line tell you about $E$?\n\n(${firstLine(v('request')).slice(0, 80)})`, structured: null }
    case 'course_handout_mark': {
      // All but the last mark the first time, everything on another go.
      const again = !/^\(/.test(v('before').trim())
      const qs = v('questions').split(/^== QUESTION \d+.*$/m).slice(1)
      const out = {
        marks: qs.map((q, i) => ({
          n: i + 1,
          read: '$E = hf$',
          got: Array.from({ length: Math.max(0, [...q.slice(q.indexOf('Mark points')).matchAll(/^\d+\. /gm)].length - (again ? 0 : 1)) }, (_, k) => k + 1),
          feedback: again ? 'That’s it. You used the frequency properly this time.' : 'Good start. Look at your second line again: which frequency should go in?'
        })),
        overall: ''
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_worksheet_mark': {
      // Every question read, with all but its last mark given.
      const qs = v('questions').split(/^== QUESTION \d+.*$/m).slice(1)
      const out = {
        marks: (qs.length ? qs : ['']).map((q, i) => ({
          n: i + 1,
          read: '$E = hf$ then $E_k = hf - \\phi$',
          got: Array.from({ length: Math.max(0, [...q.matchAll(/^\d+\. /gm)].length - 1) }, (_, k) => k + 1),
          feedback: 'Good method. You left the unit off the final answer.'
        })),
        overall: 'Your method is solid all the way through. Units cost you the most, so write them on every final answer.'
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_code_test': {
      // As many of each kind as asked, on the weeks given, at the difficulty asked; SQL when the notes are, otherwise Python.
      const kinds = [...v('kinds').matchAll(/^-\s*(\d+)\s*×\s*"(\w+)"/gm)].flatMap((m) => Array.from({ length: Number(m[1]) }, () => m[2]))
      if (!kinds.length) kinds.push('write', 'predict')
      const weeks = [...v('weeks').matchAll(/^-\s*([^:\n]+)/gm)].map((m) => m[1].trim())
      const level = v('difficulty').split(':')[0].trim() || 'Medium'
      const styled = /None:/.test(v('examples')) ? '' : ' (like your examples)'
      const sql = /\bSELECT\b|\bSQL\b/.test(v('source_text')) || /^SQL/i.test(v('language'))
      const py: Record<string, object> = {
        write: { kind: 'write', task: 'Write a function `double(n)` that returns n * 2.', starter: 'def double(n):\n    # your code here\n    pass', solution: 'def double(n):\n    return n * 2', run: '{{code}}\nprint(double(2))\nprint(double(0))', must: [{ any: ['return'], why: 'returns it' }], must_not: [], hint: '' },
        fix: { kind: 'fix', task: 'This should print 1 to 5, but it prints 1 to 4.', starter: 'for i in range(1, 5):\n    print(i)', solution: 'for i in range(1, 6):\n    print(i)', must: [{ any: ['range(1,6)'], why: 'goes up to 5' }], must_not: [{ any: ['range(1,5)'], why: 'the bug' }], hint: '' },
        fill: { kind: 'fill', task: 'Add up the list.', code: 'total = 0\nfor x in [1, 2, 3]:\n    total ___ x\nprint(total)', blanks: [{ answer: '+=', accept: [] }], hint: '' },
        predict: { kind: 'predict', task: 'What does this print?', code: 'print(7 // 2)\nprint(7 % 2)', output: '3\n1', hint: '' },
        scratch: { kind: 'scratch', task: 'Print `Hello` to the screen.', solution: 'print("Hello")', must: [{ any: ['print('], why: 'prints' }], must_not: [], hint: '' }
      }
      const sq: Record<string, object> = {
        write: { kind: 'write', db: 'shop', task: 'Get the names of staff paid 20 or more.', starter: '', solution: 'SELECT name FROM staff WHERE pay >= 20;', must: [{ any: ['WHERE'], why: 'uses WHERE' }], must_not: [], hint: '' },
        fix: { kind: 'fix', db: 'shop', task: 'This should list staff paid more than 20, but lists those paid less.', starter: 'SELECT name FROM staff WHERE pay < 20;', solution: 'SELECT name FROM staff WHERE pay > 20;', must: [{ any: ['>20'], why: 'more than 20' }], must_not: [{ any: ['<20'], why: 'the bug' }], hint: '' },
        fill: { kind: 'fill', db: 'shop', task: 'Count the staff.', code: 'SELECT ___(*) FROM staff;', blanks: [{ answer: 'COUNT', accept: [] }], hint: '' },
        predict: { kind: 'predict', task: 'What does this print?', code: "SELECT 'a' || 'b' AS x;", output: 'x\nab', hint: '' },
        scratch: { kind: 'scratch', db: 'shop', task: 'Get every column of every row in staff.', solution: 'SELECT * FROM staff;', must: [{ any: ['SELECT*FROMstaff'], why: 'all of staff' }], must_not: [], hint: '' }
      }
      const out = {
        title: `${level} coding test`,
        ...(sql
          ? {
              databases: [
                {
                  name: 'shop',
                  about: 'A shop’s staff and their pay.',
                  setup: 'CREATE TABLE staff (id INT PRIMARY KEY, name VARCHAR(30), pay INT);',
                  variants: ["INSERT INTO staff VALUES (1, 'Ana', 30), (2, 'Bo', 20), (3, 'Cy', 10);", "INSERT INTO staff VALUES (1, 'Dee', 19), (2, 'Eli', 25), (3, 'Flo', 21);"]
                }
              ]
            }
          : {}),
        questions: kinds.map((k, i) => {
          const e = (sql ? sq : py)[k] as { task: string }
          return { week: weeks[i % Math.max(1, weeks.length)] ?? '', topic: '', language: sql ? 'SQL' : 'Python', marks: 3, exercise: { ...e, task: `[${level}]${styled} ${e.task}` } }
        })
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_walkthrough': {
      // Asked for SQL: one step, with an example database.
      if (/\bSQL\b/.test(v('instructions'))) {
        const out = {
          language: 'SQL',
          title: 'Basic queries',
          intro: 'By the end you can pick rows out of a table.',
          databases: [
            {
              name: 'shop',
              about: 'A shop’s staff and what they’re paid.',
              setup: 'CREATE TABLE staff (id INT PRIMARY KEY, name VARCHAR(30), pay INT);',
              variants: ["INSERT INTO staff VALUES (1, 'Ana', 30), (2, 'Bo', 20), (3, 'Cy', NULL);", "INSERT INTO staff VALUES (1, 'Dee', 19), (2, 'Eli', 20), (3, 'Flo', 21);"]
            },
            { name: 'cinema', about: 'Films and how long they are.', setup: 'CREATE TABLE films (title VARCHAR(30), mins INT);', variants: ["INSERT INTO films VALUES ('Up', 96);", "INSERT INTO films VALUES ('Jaws', 124);"] }
          ],
          steps: [
            {
              title: 'WHERE',
              topic: '',
              explain: '**WHERE** keeps only the rows you want.',
              db: 'cinema',
              code: 'SELECT title FROM films WHERE mins > 60;',
              output: '',
              exercises: [
                { kind: 'write', db: 'shop', task: 'Get the names of staff paid 20 or more.', starter: '', solution: 'SELECT name FROM staff WHERE pay >= 20;', must: [{ any: ['WHERE'], why: 'uses WHERE' }, { any: ['>=20'], why: 'compares pay' }], must_not: [], hint: 'Include 20.' }
              ]
            }
          ]
        }
        return { text: JSON.stringify(out), structured: out }
      }
      // Two steps in C++, with all four kinds of exercise between them, and from-scratch drills on each.
      const lang = /^Work it out/.test(v('language')) || !v('language') ? 'C++' : v('language')
      const topic = v('topics').match(/^-\s*([^:\n]+)/m)?.[1]?.trim() ?? ''
      const loop = 'for (int i = 1; i <= 3; i++) {\n    cout << i << endl;\n}'
      const prog = (body: string) => `#include <iostream>\nusing namespace std;\n\nint main() {\n${body.replace(/^/gm, '    ')}\n    return 0;\n}`
      const out = {
        language: lang,
        title: `${v('week') || 'This week'}: loops`,
        intro: 'By the end you can write a for loop and add things up with one.',
        steps: [
          {
            title: 'For loops',
            topic,
            explain: 'A **for loop** runs the same code a set number of times.\n\n| Code | What it does |\n|---|---|\n| `int i = 1` | start counting at 1 |\n| `i <= 3` | keep going while i is 3 or less |\n| `i++` | add 1 each time round |\n\n**Common mistake:** `i < 3` stops one early.',
            code: prog(loop),
            output: '1\n2\n3',
            exercises: [
              { kind: 'predict', task: 'What does this print?', code: prog('for (int i = 0; i < 6; i += 2) {\n    cout << i << " ";\n}'), output: '0 2 4', hint: 'i goes up by 2 each time.' },
              {
                kind: 'fill',
                task: 'Print 1 to 5, one per line.',
                code: prog('for (int i = 1; i ___ 5; ___) {\n    cout << i << endl;\n}'),
                blanks: [
                  { answer: '<=', accept: [] },
                  { answer: 'i++', accept: ['++i', 'i += 1', 'i+=1'] }
                ],
                hint: 'It should include 5.'
              },
              { kind: 'scratch', task: 'Print the number `7` on its own line.', solution: 'cout << 7 << endl;', must: [{ any: ['cout<<7'], why: 'prints 7 with cout' }], must_not: [], hint: 'You used it in the example.' },
              {
                kind: 'scratch',
                task: 'Write a for loop that counts `i` from 1 to 10 (the body can be empty).',
                solution: 'for (int i = 1; i <= 10; i++) {\n}',
                must: [
                  { any: ['for('], why: 'a for loop' },
                  { any: ['<=10', '<11'], why: 'stops after 10' }
                ],
                must_not: [],
                hint: 'Start, keep going while…, then step.'
              }
            ]
          },
          {
            title: 'Adding up with a loop',
            topic,
            explain: 'Keep a running **total** and add to it each time round.\n\n| Code | What it does |\n|---|---|\n| `int total = 0;` | start at nothing |\n| `total += i;` | add i on |',
            code: prog('int total = 0;\nfor (int i = 1; i <= 4; i++) {\n    total += i;\n}\ncout << total << endl;'),
            output: '10',
            exercises: [
              {
                kind: 'write',
                task: 'Write a function `int sumTo(int n)` that returns 1 + 2 + … + n. `sumTo(4)` gives 10.',
                starter: 'int sumTo(int n) {\n    // your code here\n}',
                solution: 'int sumTo(int n) {\n    int total = 0;\n    for (int i = 1; i <= n; i++) {\n        total += i;\n    }\n    return total;\n}',
                must: [
                  { any: ['for(', 'while('], why: 'uses a loop' },
                  { any: ['+='], why: 'adds to a running total' },
                  { any: ['return'], why: 'returns the total' }
                ],
                must_not: [{ any: ['return10;'], why: 'doesn’t hard-code the answer' }],
                hint: 'Start a total at 0.'
              },
              {
                kind: 'fix',
                task: 'This should print 10 (1 + 2 + 3 + 4), but it prints 6.',
                starter: prog('int total = 0;\nfor (int i = 1; i < 4; i++) {\n    total += i;\n}\ncout << total << endl;'),
                solution: prog('int total = 0;\nfor (int i = 1; i <= 4; i++) {\n    total += i;\n}\ncout << total << endl;'),
                must: [{ any: ['i<=4', 'i<5'], why: 'the loop includes 4' }],
                must_not: [{ any: ['i<4;'], why: 'the bug: < 4 stops before 4' }],
                hint: 'Does the loop ever reach 4?'
              },
              { kind: 'scratch', task: 'Add 5 onto a variable called `total`.', solution: 'total += 5;', must: [{ any: ['total+=5', 'total=total+5'], why: 'adds 5 onto total' }], must_not: [], hint: 'There’s a short way to write “add on”.' }
            ]
          }
        ]
      }
      return { text: JSON.stringify(out), structured: out }
    }
    case 'course_walk_help':
      return { text: `Have a look at your loop: does it ever reach the last number?\n\n(${firstLine(v('request')).slice(0, 80)})`, structured: null }
    case 'course_code_review': {
      // Passes when the code has a loop and a return (enough for the mock walkthrough's exercises).
      const code = v('answer')
      const pass = /\b(for|while)\s*\(/.test(code) && (/return\s+\w/.test(code) || /cout/.test(code)) && !/i < 4;/.test(code)
      const out = {
        pass,
        output: pass ? '10' : '',
        issues: pass ? [] : [{ line: 2, problem: 'There’s no loop adding the numbers up, so it can’t give the total.', fix: 'for (int i = 1; i <= n; i++) total += i;' }],
        feedback: pass ? 'Nice, that works: the loop adds each number on and you return the total.' : 'You’ve got the function started. Now add the numbers up with a loop.'
      }
      return { text: JSON.stringify(out), structured: out }
    }
  }
}

/** Fake live events: reads, a bit of thinking, then the output in chunks. */
export async function mockLive(text: string, files: string[], onEvent: (e: import('./cli').AiLiveEvent) => void, signal?: AbortSignal): Promise<void> {
  // AI_MOCK_SLOW=20 stretches this out, for screenshots of the progress panel.
  const slow = Number(process.env.AI_MOCK_SLOW) || 1
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms * slow))
  for (const f of files) {
    onEvent({ kind: 'tool', name: 'Read' })
    onEvent({ kind: 'read', file: f.split(/[\\/]/).pop() ?? f })
    await wait(120)
  }
  onEvent({ kind: 'thinking' })
  for (let t = 1; t <= 5; t++) {
    onEvent({ kind: 'thinking', tokens: t * 420 })
    await wait(90)
  }
  onEvent({ kind: 'tool', name: 'StructuredOutput' })
  for (const c of text.match(/[\s\S]{1,160}/g) ?? []) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { kind: 'cancelled' })
    onEvent({ kind: 'output', text: c })
    await wait(25)
  }
}

export async function mockStream(text: string, onDelta?: (t: string) => void, signal?: AbortSignal): Promise<void> {
  if (!onDelta) return
  const chunks = text.match(/[\s\S]{1,24}/g) ?? []
  for (const c of chunks) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { kind: 'cancelled' })
    onDelta(c)
    await new Promise((r) => setTimeout(r, 4))
  }
}
