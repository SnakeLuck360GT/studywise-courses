/// <reference types="vite/client" />
import { useEffect, useState } from 'react'
import { Modal } from './ui'
import pic from '../assets/c67.jpg'

const CODE = ['6', '7']

// 6 7 on Courses.
export function CoursesSecret() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let at = 0
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[data-modal]')) return
      at = e.key === CODE[at] ? at + 1 : e.key === CODE[0] ? 1 : 0
      if (at === CODE.length) {
        at = 0
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <Modal open={open} onClose={() => setOpen(false)}>
      <img src={pic} alt="" className="mx-auto mt-6 w-full max-w-[466px] rounded-lg" onClick={() => setOpen(false)} />
    </Modal>
  )
}
