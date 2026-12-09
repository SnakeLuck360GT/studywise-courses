import { useState } from 'react'
import { MonitorDown, Share, Smartphone, X } from 'lucide-react'
import { onAPhone, promptInstall, useInstallWay, type InstallWay } from '../lib/install'
import { IS_SITE } from '../lib/platform'
import { toast } from '../lib/store'
import { Blurb, Button, Card, HeadInfo, cx } from './ui'

// "Add to home screen" on the website: the browser's own prompt where there is
// one, otherwise where to find it in the browser's menus. Nothing once the site is
// already opened as an app, or in a browser that can't add it.

const LABEL = onAPhone ? 'Add to home screen' : 'Install the app'
const DISMISSED = 'studywise.installCard.dismissed'

function Steps({ way }: { way: Exclude<InstallWay, 'prompt' | null> }) {
  const step = 'flex gap-2.5'
  const n = 'grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[0.75rem] font-semibold text-accent'
  return (
    <ol className="fade-in flex flex-col gap-2 rounded-xl bg-surface-2 px-4 py-3 text-[0.9rem]">
      {way === 'ios' ? (
        <>
          <li className={step}>
            <span className={n}>1</span>
            <span>
              Tap Share <Share className="mb-0.5 inline size-4" aria-label="(the square with an arrow)" />: at the bottom of Safari, at the top on an iPad, or in the address bar in Chrome.
            </span>
          </li>
          <li className={step}>
            <span className={n}>2</span>
            <span>
              Scroll down and tap <b>Add to Home Screen</b>.
            </span>
          </li>
          <li className={step}>
            <span className={n}>3</span>
            <span>
              Tap <b>Add</b>. Studywise opens from its icon like any other app.
            </span>
          </li>
        </>
      ) : way === 'mac-safari' ? (
        <li className={step}>
          <span className={n}>1</span>
          <span>
            In the menu bar, choose <b>File → Add to Dock</b>. Studywise opens from the Dock in its own window.
          </span>
        </li>
      ) : (
        <li className={step}>
          <span className={n}>1</span>
          <span>
            Open the browser’s menu (<b>⋮</b>) and tap <b>Add to Home screen</b> or <b>Install app</b>.
          </span>
        </li>
      )}
    </ol>
  )
}

/** The button, and where it's done in this browser if it can't be done from here. */
export function InstallButton({ variant = 'primary', className }: { variant?: 'primary' | 'outline' | 'soft'; className?: string }) {
  const way = useInstallWay()
  const [steps, setSteps] = useState(false)
  if (!IS_SITE || !way) return null
  const click = async () => {
    if (way !== 'prompt') return setSteps((v) => !v)
    if (await promptInstall()) toast(onAPhone ? 'Added to your home screen.' : 'Installed. Open Studywise from your apps.', 'good')
  }
  return (
    <div className={cx('flex flex-col gap-3', className)}>
      <Button variant={variant} className="self-start" icon={onAPhone ? <Smartphone className="size-4" /> : <MonitorDown className="size-4" />} aria-expanded={way === 'prompt' ? undefined : steps} onClick={() => void click()}>
        {LABEL}
      </Button>
      {steps && way !== 'prompt' && <Steps way={way} />}
    </div>
  )
}

/** A card saying what it's for; on Home it can be put away for good. */
export function InstallCard({ dismissible, className }: { dismissible?: boolean; className?: string }) {
  const way = useInstallWay()
  const [gone, setGone] = useState(() => dismissible === true && localStorage.getItem(DISMISSED) === '1')
  if (!IS_SITE || !way || gone) return null
  const about = `${onAPhone ? 'Put it on your home screen and it opens like an app: its own icon, full screen' : 'Install it and it opens like an app: its own icon and window'}, no browser bars, and it opens with no connection too.`
  return (
    <Card className={cx('relative flex flex-col gap-3', className)}>
      {dismissible && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute top-2 right-2"
          aria-label="Not now"
          title="Not now (it stays in Settings)"
          onClick={() => {
            localStorage.setItem(DISMISSED, '1')
            setGone(true)
          }}
        >
          <X className="size-4" />
        </Button>
      )}
      <h3 className="flex items-center gap-2 pr-8 text-lg font-semibold">
        {onAPhone ? <Smartphone className="size-5" /> : <MonitorDown className="size-5" />} Studywise as an app
        <HeadInfo>{about}</HeadInfo>
      </h3>
      <Blurb>{about}</Blurb>
      <InstallButton />
    </Card>
  )
}
