/// <reference types="vite/client" />
import { useEffect, useState } from 'react'
import { Modal } from './ui'
import { api } from '../lib/api'
import speed from '../assets/speed-messi.webp'

const CODE = ['ArrowUp', 'ArrowDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight']

// ↑ ↓ ↑ ↓ ← → ← → on Home.
export function HomeSecret() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let at = 0
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (!e.key.startsWith('Arrow')) return
      at = e.key === CODE[at] ? at + 1 : e.key === CODE[0] ? 1 : 0
      if (at === CODE.length) {
        at = 0
        setOpen(true)
        void api.profile.found().catch(() => {})
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <Modal open={open} onClose={() => setOpen(false)}>
      <img src={speed} alt="" className="mx-auto mt-6 w-full max-w-[466px] rounded-lg" onClick={() => setOpen(false)} />
    </Modal>
  )
}
