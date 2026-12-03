import { useEffect, useState } from 'react'
import CodeMirror, { EditorView, type Extension } from '@uiw/react-codemirror'
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { tags as t } from '@lezer/highlight'
import { editorLanguage } from '@shared/walkthrough'
import { cx } from './ui'

// Code with syntax highlighting, in the app's colours (light and dark), for
// coding walkthroughs: read-only for examples, editable for your answers.

const codeHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier], color: 'var(--accent)', fontWeight: '600' },
  { tag: [t.string, t.special(t.string), t.character, t.regexp], color: 'var(--good)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--warn)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--muted)', fontStyle: 'italic' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: 'color-mix(in oklab, var(--accent) 55%, var(--bad))' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: 'color-mix(in oklab, var(--accent) 45%, var(--ink))' },
  { tag: [t.processingInstruction, t.meta], color: 'var(--bad)' },
  { tag: t.invalid, color: 'var(--bad)' }
])

const theme = EditorView.theme({
  '&': { color: 'var(--ink)', fontSize: '0.9rem' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6 !important' },
  '.cm-content': { padding: '12px 0' },
  '.cm-gutters': { color: 'var(--muted)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in oklab, var(--accent) 5%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' }
})

/** The language's highlighting, loaded when first needed (null while loading, or for a language CodeMirror doesn't know). */
function useLanguage(lang: string): Extension | null {
  const [ext, setExt] = useState<Extension | null>(null)
  useEffect(() => {
    setExt(null)
    const desc = LanguageDescription.matchLanguageName(languages, editorLanguage(lang), true)
    if (!desc) return
    let live = true
    desc
      .load()
      .then((l) => live && setExt(l))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [lang])
  return ext
}

export function CodeEditor({
  value,
  onChange,
  language,
  readOnly,
  minHeight,
  maxHeight,
  className,
  label
}: {
  value: string
  onChange?: (v: string) => void
  language: string
  readOnly?: boolean
  minHeight?: string
  maxHeight?: string
  className?: string
  label?: string
}) {
  const lang = useLanguage(language)
  return (
    <div className={cx('overflow-hidden rounded-lg border border-line bg-surface-2/60 px-1', className)} data-code-editor aria-label={label}>
      <CodeMirror
        value={value}
        onChange={onChange}
        editable={!readOnly}
        readOnly={readOnly}
        theme="none"
        minHeight={minHeight}
        maxHeight={maxHeight}
        indentWithTab
        basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: !readOnly, highlightActiveLineGutter: false, autocompletion: false, syntaxHighlighting: false, closeBrackets: !readOnly }}
        extensions={[theme, syntaxHighlighting(codeHighlight), ...(lang ? [lang] : [])]}
      />
    </div>
  )
}
