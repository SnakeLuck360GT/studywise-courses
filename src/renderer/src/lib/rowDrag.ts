import { useEffect, useRef, useState } from 'react'

/**
 * Dragging a row onto a drop target, with the mouse or a finger. HTML drag and
 * drop doesn't work on phones, so this follows the pointer instead.
 *
 * Mouse: press and move a few pixels. Touch: hold for a moment, then move
 * (a quick swipe still scrolls the list).
 *
 * Drop targets are elements with a data-drop attribute; its value is passed to
 * onDrop. Elements inside a button, link or input (and data-no-drag) never
 * start a drag, so a row's menu button still works.
 */
export interface DragState<T> {
  item: T
  x: number
  y: number
  /** The data-drop value under the pointer, if any. */
  over: string | undefined
}

const HOLD_MS = 350
const MOUSE_SLOP = 6
const TOUCH_SLOP = 10
const EDGE = 70

function scrollParent(el: HTMLElement | null): HTMLElement {
  for (let e = el?.parentElement; e; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY
    if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e
  }
  return (document.scrollingElement as HTMLElement) ?? document.documentElement
}

export function useRowDrag<T>(onDrop: (item: T, target: string) => void) {
  const [drag, setDrag] = useState<DragState<T> | null>(null)
  // A drag ends with a click on the row it started from: that click mustn't open it.
  const justDragged = useRef(false)
  const cleanup = useRef<(() => void) | null>(null)
  const drop = useRef(onDrop)
  drop.current = onDrop
  useEffect(() => () => cleanup.current?.(), [])

  const start = (e: React.PointerEvent<HTMLElement>, item: T) => {
    if (e.button !== 0 || cleanup.current) return
    if ((e.target as HTMLElement).closest('button, a, input, textarea, select, [data-no-drag]')) return
    const touch = e.pointerType === 'touch'
    const pid = e.pointerId
    const x0 = e.clientX
    const y0 = e.clientY
    const scroller = scrollParent(e.currentTarget)
    let active = false
    let last = { x: x0, y: y0 }
    let hold = 0
    let frame = 0

    const targetAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]')?.dataset.drop
    const show = () => setDrag({ item, x: last.x, y: last.y, over: targetAt(last.x, last.y) })
    // Near the top or bottom of the list, it scrolls so far-away folders can be reached.
    const autoscroll = () => {
      const r = scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
      const up = last.y - r.top
      const down = r.bottom - last.y
      const step = up < EDGE ? -Math.ceil((EDGE - up) / 5) : down < EDGE ? Math.ceil((EDGE - down) / 5) : 0
      if (step) {
        scroller.scrollTop += step
        show()
      }
      frame = requestAnimationFrame(autoscroll)
    }
    const begin = () => {
      active = true
      justDragged.current = true
      document.body.style.cursor = 'grabbing'
      document.getSelection()?.removeAllRanges()
      if (touch) navigator.vibrate?.(12)
      show()
      frame = requestAnimationFrame(autoscroll)
    }
    const moveTo = (x: number, y: number, ev: Event) => {
      last = { x, y }
      const far = Math.hypot(x - x0, y - y0)
      if (!active) {
        if (touch) {
          if (far > TOUCH_SLOP) end() // a swipe: let it scroll
        } else if (far > MOUSE_SLOP) begin()
        return
      }
      if (ev.cancelable) ev.preventDefault()
      show()
    }
    const finish = (x: number, y: number) => {
      if (active) {
        const target = targetAt(x, y)
        if (target !== undefined) drop.current(item, target)
      }
      end()
    }
    // The mouse is followed with pointer events. A finger is followed with touch
    // events: they keep coming once the drag has stopped the page scrolling,
    // where the browser may already have cancelled the pointer.
    const move = (ev: PointerEvent) => ev.pointerId === pid && !touch && moveTo(ev.clientX, ev.clientY, ev)
    const up = (ev: PointerEvent) => ev.pointerId === pid && !touch && finish(ev.clientX, ev.clientY)
    const cancel = (ev: PointerEvent) => ev.pointerId === pid && !(touch && active) && end()
    const touchMove = (ev: TouchEvent) => touch && ev.touches[0] && moveTo(ev.touches[0].clientX, ev.touches[0].clientY, ev)
    const touchEnd = (ev: TouchEvent) => touch && ev.changedTouches[0] && finish(ev.changedTouches[0].clientX, ev.changedTouches[0].clientY)
    const touchCancel = () => touch && end()
    // A long press would open the browser's menu or select text.
    const noMenu = (ev: Event) => ev.preventDefault()
    const noSelect = (ev: Event) => active && ev.preventDefault()

    function end() {
      clearTimeout(hold)
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('touchmove', touchMove)
      window.removeEventListener('touchend', touchEnd)
      window.removeEventListener('touchcancel', touchCancel)
      window.removeEventListener('contextmenu', noMenu)
      document.removeEventListener('selectstart', noSelect)
      cleanup.current = null
      if (active) {
        document.body.style.cursor = ''
        setDrag(null)
        setTimeout(() => (justDragged.current = false), 0)
      }
    }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('touchmove', touchMove, { passive: false })
    window.addEventListener('touchend', touchEnd)
    window.addEventListener('touchcancel', touchCancel)
    if (touch) window.addEventListener('contextmenu', noMenu)
    document.addEventListener('selectstart', noSelect)
    cleanup.current = end
    if (touch) hold = window.setTimeout(begin, HOLD_MS)
  }

  return { drag, start, justDragged }
}
