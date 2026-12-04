import { useEffect, useState } from 'react'
import { CheckCircle2, XCircle } from 'lucide-react'
import type { PhoneAiStatus } from '@shared/mobile'
import { toast } from '../lib/store'
import { errorText } from '../lib/api'
import { mobile } from '../lib/platform'
import { Button, Card, Field, Input, Select, Toggle, cx } from './ui'

/**
 * Settings → AI on the phone: Ollama on the phone itself, so explaining cards,
 * Learn and marking work without the computer.
 */
export function PhoneAiTab() {
  const [st, setSt] = useState<PhoneAiStatus | null>(null)
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [models, setModels] = useState<string[] | null>(null)
  const [busy, setBusy] = useState<'' | 'key' | 'models' | 'test'>('')
  const [tested, setTested] = useState<string | null>(null)

  useEffect(() => {
    void mobile()
      .ai.status()
      .then((s) => (setSt(s), setUrl(s.baseUrl)))
  }, [])

  const save = async (patch: Parameters<ReturnType<typeof mobile>['ai']['configure']>[0]) => {
    try {
      const s = await mobile().ai.configure(patch)
      setSt(s)
      setTested(null)
      return s
    } catch (e) {
      toast(errorText(e), 'bad')
      return null
    }
  }
  const loadModels = async () => {
    setBusy('models')
    try {
      setModels(await mobile().ai.models())
    } catch (e) {
      toast(errorText(e), 'bad')
    } finally {
      setBusy('')
    }
  }
  // Once there's a way in (a key, or a server that needs none), the model list comes by itself.
  useEffect(() => {
    if (st && models === null && (st.hasKey || !st.cloud)) void loadModels()
  }, [st?.hasKey, st?.baseUrl])

  if (!st) return <div className="skeleton h-80" />
  const canReach = st.hasKey || !st.cloud

  return (
    <div className="flex flex-col gap-5">
      <p className="text-muted">
        With Ollama set up here, studying works without your computer: explaining a card and asking about it, Learn’s questions, hints and marking, and marking your answers in topics. Writing courses, weeks, tests
        and papers still happens on your computer, which keeps your slides and transcripts.
      </p>
      <Card className="flex flex-col gap-5 p-5">
        <div className="flex items-center gap-3">
          <span className={cx('grid size-10 place-items-center rounded-full', st.ready ? 'bg-good-soft text-good' : 'bg-surface-2 text-muted')}>
            {st.ready ? <CheckCircle2 className="size-6" /> : <XCircle className="size-6" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-lg font-semibold">{st.ready ? 'Study AI runs on this phone' : st.on ? 'Almost there' : 'Off: AI goes to your computer'}</div>
            <div className="text-[0.9rem] text-muted">
              {st.ready ? `With ${st.model}` : st.on ? (!canReach ? 'Add your Ollama API key.' : 'Pick a model.') : 'Turn it on to use Ollama here instead.'}
            </div>
          </div>
        </div>
        <Toggle checked={st.on} onChange={(v) => void save({ on: v })} label="Use Ollama on this phone" />
        <Field label="Server" hint={st.cloud ? 'Ollama Cloud: calls go straight to ollama.com.' : 'Your own Ollama on the network, e.g. http://192.168.1.20:11434. Start it with OLLAMA_HOST=0.0.0.0 so the phone can reach it.'}>
          <div className="flex gap-2">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onBlur={() => url.trim() !== st.baseUrl && void save({ baseUrl: url }).then(() => setModels(null))}
              className="font-mono text-[0.85rem]"
              autoCapitalize="off"
              autoCorrect="off"
            />
            <Select
              value=""
              onChange={(e) => {
                if (!e.target.value) return
                setUrl(e.target.value)
                void save({ baseUrl: e.target.value }).then(() => setModels(null))
              }}
              className="w-32 shrink-0"
            >
              <option value="">Presets…</option>
              <option value="https://ollama.com">Ollama Cloud</option>
            </Select>
          </div>
        </Field>
        <Field label="API key" hint={st.hasKey ? 'Saved on this phone. It’s only ever sent to your Ollama server.' : st.cloud ? 'Create one at ollama.com/settings/keys. The one on your computer stays there.' : 'Not needed for your own server.'}>
          <div className="flex gap-2">
            <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={st.hasKey ? '••••••••••••  (saved)' : 'Paste your key'} autoComplete="off" />
            <Button
              variant="primary"
              disabled={!key.trim()}
              loading={busy === 'key'}
              onClick={async () => {
                setBusy('key')
                if (await save({ key: key.trim() })) (setKey(''), setModels(null))
                setBusy('')
              }}
            >
              Save
            </Button>
            {st.hasKey && (
              <Button variant="ghost" onClick={() => void save({ key: null })}>
                Remove
              </Button>
            )}
          </div>
        </Field>
        <Field label="Model" hint="Used for everything on the phone. A bigger model marks and explains better; gpt-oss:120b is a good start on Ollama Cloud.">
          <div className="flex gap-2">
            <Select value={st.model} onChange={(e) => void save({ model: e.target.value })} disabled={!canReach} className="min-w-0 flex-1">
              <option value="">{models === null ? (canReach ? 'Loading models…' : 'Add your key first') : 'Pick a model'}</option>
              {st.model && !models?.includes(st.model) && <option value={st.model}>{st.model}</option>}
              {models?.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
            <Button variant="ghost" onClick={loadModels} loading={busy === 'models'} disabled={!canReach}>
              Refresh
            </Button>
          </div>
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={async () => {
              setBusy('test')
              setTested(null)
              try {
                const reply = await mobile().ai.test()
                setTested(reply ? `It replied: “${reply}”` : 'It answered.')
              } catch (e) {
                toast(errorText(e), 'bad')
              } finally {
                setBusy('')
              }
            }}
            loading={busy === 'test'}
            disabled={!st.model || !canReach}
          >
            Test it
          </Button>
          {tested && <span className="text-[0.9rem] text-good">{tested}</span>}
        </div>
      </Card>
      <p className="text-[0.85rem] text-muted">Prompts edited on your computer aren’t used here: the phone uses the built-in ones.</p>
    </div>
  )
}
