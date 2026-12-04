// How a pet is drawn: every species is a small SVG sprite in the same style,
// facing left (the top bar flips it to face where it's walking). Moving parts
// have classes animated in styles.css (.sprite-*): legs walk (a and c step
// together, b and d the other way), eyes blink, wings flap, tails sway, and
// asleep the eyes close and the head drops. Epic and legendary pets sparkle.

import { useId, type ReactNode } from 'react'
import { speciesOf, type EggKind, type Rarity } from '@shared/profile'
import { cx } from './ui'

export type PetMode = 'idle' | 'walk' | 'hop' | 'sleep'

const INK = '#1f2333'
const PINK = '#ffb8c6'

// ---------------------------------------------------------------------------
// Parts every sprite uses

function Eye({ x, y, r = 2.5, asleep, color = INK, shine = '#fff' }: { x: number; y: number; r?: number; asleep: boolean; color?: string; shine?: string }) {
  if (asleep) return <path d={`M${x - r} ${y} Q${x} ${y + r * 1.15} ${x + r} ${y}`} stroke={color} strokeWidth={1.5} fill="none" strokeLinecap="round" />
  return (
    <g className="sprite-eye">
      <circle cx={x} cy={y} r={r} fill={color} />
      <circle cx={x - r * 0.38} cy={y - r * 0.4} r={r * 0.36} fill={shine} />
    </g>
  )
}

/** A big eye with a white (or coloured) surround. */
function BigEye({ x, y, r = 4, asleep, white = '#fff' }: { x: number; y: number; r?: number; asleep: boolean; white?: string }) {
  if (asleep) return <path d={`M${x - r} ${y} Q${x} ${y + r} ${x + r} ${y}`} stroke={INK} strokeWidth={1.6} fill="none" strokeLinecap="round" />
  return (
    <g className="sprite-eye">
      <circle cx={x} cy={y} r={r} fill={white} />
      <circle cx={x - r * 0.18} cy={y + r * 0.08} r={r * 0.6} fill={INK} />
      <circle cx={x - r * 0.42} cy={y - r * 0.22} r={r * 0.22} fill="#fff" />
    </g>
  )
}

const Blush = ({ x, y }: { x: number; y: number }) => <ellipse cx={x} cy={y} rx={2.5} ry={1.55} fill={PINK} opacity={0.9} />

const Smile = ({ x, y, w = 2.6, color = INK }: { x: number; y: number; w?: number; color?: string }) => (
  <path d={`M${x - w} ${y} Q${x} ${y + w * 0.75} ${x + w} ${y}`} stroke={color} strokeWidth={1.05} fill="none" strokeLinecap="round" />
)

/** A leg that swings from the hip when walking, with an optional foot (or hoof) at the bottom. */
function Leg({ k, x, y, w = 5.5, h = 10.5, fill, foot }: { k: 'a' | 'b' | 'c' | 'd'; x: number; y: number; w?: number; h?: number; fill: string; foot?: string }) {
  return (
    <g className={`sprite-leg sprite-leg-${k}`}>
      <rect x={x} y={y} width={w} height={h} rx={Math.min(w, h) / 2} fill={fill} />
      {foot && <rect x={x - 0.4} y={y + h - 2.4} width={w + 0.8} height={2.4} rx={1.2} fill={foot} />}
    </g>
  )
}

function Sparkles({ rarity }: { rarity?: Rarity }) {
  if (rarity === 'mythical') {
    const star = (x: number, y: number, k: number) => `M${x} ${y - 2.4 * k} l${0.9 * k} ${1.5 * k} l${1.5 * k} ${0.9 * k} l${-1.5 * k} ${0.9 * k} l${-0.9 * k} ${1.5 * k} l${-0.9 * k} ${-1.5 * k} l${-1.5 * k} ${-0.9 * k} l${1.5 * k} ${-0.9 * k} Z`
    return (
      <g className="sprite-sparkles">
        <path d={star(5, 12, 1.2)} fill="#ffd54a" />
        <path d={star(59, 9, 1)} fill="#ff7ab6" />
        <path d={star(48, 4, 0.8)} fill="#7ad3ff" />
        <path d={star(6, 40, 0.8)} fill="#b98cff" />
      </g>
    )
  }
  if (rarity !== 'epic' && rarity !== 'legendary') return null
  const star = (x: number, y: number, s: number) => `M${x} ${y - 2.4 * s} l${0.9 * s} ${1.5 * s} l${1.5 * s} ${0.9 * s} l${-1.5 * s} ${0.9 * s} l${-0.9 * s} ${1.5 * s} l${-0.9 * s} ${-1.5 * s} l${-1.5 * s} ${-0.9 * s} l${1.5 * s} ${-0.9 * s} Z`
  return (
    <g className="sprite-sparkles" fill={rarity === 'legendary' ? '#ffd54a' : '#b98cff'}>
      <path d={star(5, 12, 1.1)} />
      <path d={star(59, 9, 0.9)} />
      {rarity === 'legendary' && <path d={star(48, 4, 0.7)} />}
    </g>
  )
}

interface Draw {
  asleep: boolean
  /** A gradient defined for this sprite, as a fill. */
  g: (name: string) => string
}
interface SpriteDef {
  /** Top-to-bottom gradients: name → [top, bottom]. */
  grads: Record<string, [string, string]>
  draw: (d: Draw) => ReactNode
  /** The ground shadow's place, or false for none (something that stands on a cloud). */
  shadow?: { cx: number; rx: number } | false
}

// ---------------------------------------------------------------------------
// Common

const chick: SpriteDef = {
  grads: { body: ['#ffe680', '#ffc22e'], wing: ['#ffd23f', '#f2a124'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={26} y={48} w={2.6} h={8} fill="#f08c2e" foot="#f08c2e" />
      <Leg k="b" x={34} y={48} w={2.6} h={8} fill="#f08c2e" foot="#f08c2e" />
      <circle cx={32} cy={36} r={15} fill={g('body')} />
      <path d="M30 21.6 C 28.6 17, 31.6 14.6, 33 17.8 C 34.4 14.8, 37.6 16, 35.4 21.4 Z" fill={g('body')} />
      <ellipse className="sprite-wing" cx={39.5} cy={38} rx={7} ry={5} fill={g('wing')} />
      <g className="sprite-head">
        <path d="M18.4 33 L10.8 35.6 L18.4 38.2 Z" fill="#f5872e" />
        <Eye x={23} y={31} r={2.4} asleep={asleep} />
        <Blush x={26.4} y={37} />
      </g>
    </>
  )
}

const cat: SpriteDef = {
  grads: { body: ['#ffc58a', '#f39a4a'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={24} y={44} fill="#d9772c" />
      <Leg k="b" x={40} y={44} fill="#d9772c" />
      <path className="sprite-tail" d="M48 40 C 56 39, 59 31, 55 24" stroke="#f39a4a" strokeWidth={4.5} fill="none" strokeLinecap="round" />
      <ellipse cx={37} cy={42} rx={13} ry={9} fill={g('body')} />
      <ellipse cx={33} cy={46.5} rx={7} ry={3.4} fill="#ffe3c4" />
      <path d="M36 33.6 q1.5 3 0 6 M41 34 q1.5 3 0 6 M46 36 q1.2 2.5 0 5" stroke="#e07f2f" strokeWidth={1.6} fill="none" strokeLinecap="round" />
      <Leg k="c" x={43} y={45} h={10} fill="#f0913f" />
      <Leg k="d" x={27} y={45} h={10} fill="#f0913f" />
      <g className="sprite-head">
        <path d="M13.5 27 L13 16.5 L21 23 Z M22 22.5 L28.5 15 L30 25.5 Z" fill="#f6a65c" />
        <path d="M14.8 25 L14.6 19 L19 22.8 Z M23.6 22.6 L27.6 18 L28.4 24.2 Z" fill="#ffb3c1" />
        <circle cx={21} cy={31} r={10} fill={g('body')} />
        <ellipse cx={15.5} cy={35} rx={5} ry={3.6} fill="#ffe3c4" />
        <path d="M11.4 33.2 h2.6 l-1.3 1.6 Z" fill="#ff8fa3" />
        <path d="M12.7 34.8 q0 1.6 -1.6 1.8 M12.7 34.8 q0.4 1.6 2 1.6" stroke={INK} strokeWidth={0.9} fill="none" strokeLinecap="round" />
        <path d="M9.8 35.4 l-5 -1 M9.8 36.8 l-5 1" stroke="#c26a22" strokeWidth={0.7} opacity={0.7} />
        <Eye x={18} y={29.5} r={2.4} asleep={asleep} />
        <Blush x={22.4} y={34.6} />
      </g>
    </>
  )
}

const dog: SpriteDef = {
  grads: { body: ['#f5d7ab', '#d9a868'], ear: ['#a8693a', '#84501f'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={24} y={44} fill="#c99555" />
      <Leg k="b" x={40} y={44} fill="#c99555" />
      <path className="sprite-tail" d="M48 39 C 53 35, 55 31, 53 26" stroke="#d9a868" strokeWidth={4} fill="none" strokeLinecap="round" />
      <ellipse cx={37} cy={42} rx={13} ry={9} fill={g('body')} />
      <ellipse cx={41.5} cy={38.4} rx={5} ry={3.6} fill="#a8693a" opacity={0.85} />
      <Leg k="c" x={43} y={45} h={10} fill="#dcae72" />
      <Leg k="d" x={27} y={45} h={10} fill="#dcae72" />
      <g className="sprite-head">
        <circle cx={21} cy={31} r={10} fill={g('body')} />
        <ellipse cx={13} cy={35} rx={6.2} ry={4.6} fill="#fbe8cc" />
        <ellipse cx={8.4} cy={33.4} rx={2} ry={1.6} fill={INK} />
        {!asleep && <path d="M10.8 37.2 q1.3 3.2 2.8 0 Z" fill="#ff7f96" />}
        <path d="M9.4 37 q2.6 1.6 5.2 0" stroke={INK} strokeWidth={1} fill="none" strokeLinecap="round" />
        <Eye x={17.5} y={28.8} r={2.4} asleep={asleep} />
        <path d="M21 21.5 C 29 19.5, 32 30, 28 36 C 25.5 33, 23.5 28, 21 21.5 Z" fill={g('ear')} />
        <Blush x={21.6} y={35} />
      </g>
    </>
  )
}

const rabbit: SpriteDef = {
  grads: { body: ['#f7f4fd', '#d9d1ee'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={26} y={46} w={4.5} h={9} fill="#cdc4e5" />
      <Leg k="b" x={41} y={46} w={5} h={9} fill="#cdc4e5" />
      <circle className="sprite-tail" cx={50.5} cy={41} r={4.2} fill="#fff" />
      <ellipse cx={38} cy={44} rx={12.5} ry={9.5} fill={g('body')} />
      <Leg k="c" x={44} y={46.5} w={6} h={8.5} fill="#e7e1f5" />
      <Leg k="d" x={29} y={46.5} w={4.5} h={8.5} fill="#e7e1f5" />
      <g className="sprite-head">
        <ellipse cx={23} cy={17} rx={3.3} ry={10} transform="rotate(-12 23 17)" fill={g('body')} />
        <ellipse cx={23} cy={18} rx={1.6} ry={7.2} transform="rotate(-12 23 17)" fill="#ffc2cf" />
        <ellipse cx={29.5} cy={18} rx={3.3} ry={10} transform="rotate(14 29.5 18)" fill={g('body')} />
        <ellipse cx={29.5} cy={19} rx={1.6} ry={7.2} transform="rotate(14 29.5 18)" fill="#ffc2cf" />
        <circle cx={23} cy={33} r={9.5} fill={g('body')} />
        <ellipse cx={16.6} cy={36} rx={4.6} ry={3.6} fill="#fff" />
        <ellipse cx={13.2} cy={35} rx={1.5} ry={1.1} fill="#ff8fa3" />
        <Smile x={15} y={37.6} w={1.6} />
        <Eye x={20} y={31} r={2.5} asleep={asleep} />
        <Blush x={24.6} y={36.6} />
      </g>
    </>
  )
}

const hamster: SpriteDef = {
  grads: { body: ['#ffd9a3', '#f0a956'] },
  shadow: { cx: 34, rx: 17 },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={23} y={50} w={4} h={6} fill="#f2b7a8" />
      <Leg k="b" x={40} y={50} w={4} h={6} fill="#f2b7a8" />
      <circle cx={28} cy={28.5} r={4} fill="#f5b569" />
      <circle cx={28} cy={28.5} r={2.2} fill="#ffc2cf" />
      <circle cx={39} cy={27.8} r={4} fill="#f5b569" />
      <circle cx={39} cy={27.8} r={2.2} fill="#ffc2cf" />
      <ellipse cx={34} cy={41} rx={17} ry={13.5} fill={g('body')} />
      <ellipse cx={27} cy={46} rx={10} ry={8} fill="#fff3e0" />
      <Leg k="c" x={44} y={51} w={4} h={5} fill="#f6c3b5" />
      <Leg k="d" x={26} y={51} w={4} h={5} fill="#f6c3b5" />
      <g className="sprite-head">
        <ellipse cx={24.4} cy={43} rx={5.6} ry={4.6} fill="#fffaf2" />
        <circle cx={18.6} cy={39.8} r={1.25} fill="#ff8fa3" />
        <Smile x={20.4} y={41.8} w={1.5} />
        <Eye x={23.5} y={35.6} r={2.5} asleep={asleep} />
        <Blush x={28} y={41} />
      </g>
    </>
  )
}

const turtle: SpriteDef = {
  grads: { shell: ['#93d46e', '#4c9a3a'], skin: ['#c3eaa4', '#8cc96a'] },
  shadow: { cx: 34, rx: 18 },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={19} y={46} w={6} h={8.5} fill="#86c165" />
      <Leg k="b" x={39} y={46} w={6} h={8.5} fill="#86c165" />
      <path className="sprite-tail" d="M49.5 45.6 L57 48 L49.5 49.6 Z" fill="#9ad27a" />
      <g className="sprite-head">
        <ellipse cx={14} cy={42} rx={7.2} ry={6} fill={g('skin')} />
        <Eye x={11.4} y={40.4} r={2.2} asleep={asleep} />
        <Smile x={10.4} y={44} w={1.7} />
        <Blush x={15.4} y={44.2} />
      </g>
      <path d="M18 47 C 18 28.5, 51 28.5, 51 47 Z" fill={g('shell')} />
      <path d="M27 46 V39 L34.5 35 L42 39 V46 M27 39 L21.5 37 M42 39 L47.5 37 M34.5 35 V30.6" stroke="#3f8430" strokeWidth={1.4} fill="none" strokeLinejoin="round" />
      <rect x={16.5} y={45.4} width={36} height={4} rx={2} fill="#3f8430" />
      <Leg k="c" x={44} y={47} w={6} h={8} fill="#a3d886" />
      <Leg k="d" x={24} y={47} w={6} h={8} fill="#a3d886" />
    </>
  )
}

// ---------------------------------------------------------------------------
// Rare

const fox: SpriteDef = {
  grads: { body: ['#ffa35a', '#ee6a1f'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={25} y={44} w={4.8} h={11} fill="#4a2f25" />
      <Leg k="b" x={40} y={44} w={4.8} h={11} fill="#4a2f25" />
      <g className="sprite-tail">
        <path d="M46 41 C 56 43, 62 34, 59 24 C 58 21, 55 22, 55.5 25 C 56.5 32, 52 37, 46 37 Z" fill={g('body')} />
        <path d="M59 24 C 58 21, 55 22, 55.5 25 C 55.8 27, 56 28.5, 55.6 30 C 58.6 29, 60 27, 59 24 Z" fill="#fff7ee" />
      </g>
      <ellipse cx={37} cy={41} rx={12.5} ry={8.5} fill={g('body')} />
      <ellipse cx={29.5} cy={43.5} rx={5} ry={5} fill="#fff7ee" />
      <Leg k="c" x={43} y={45} w={4.8} h={10} fill="#5a3a2e" />
      <Leg k="d" x={28} y={45} w={4.8} h={10} fill="#5a3a2e" />
      <g className="sprite-head">
        <path d="M14 25 L14.5 13.6 L21.6 22 Z M22.4 21.6 L29.6 13.4 L30 24.6 Z" fill="#f5813a" />
        <path d="M14.4 17.6 L14.5 13.6 L17.2 16.8 Z M27.2 16.2 L29.6 13.4 L29.7 17.4 Z" fill="#4a2f25" />
        <circle cx={21} cy={30} r={9} fill={g('body')} />
        <path d="M15 27.6 L5 33.4 L15 37.6 Z" fill="#f5813a" />
        <path d="M5 33.4 L15 37.6 L22.4 36 C 19 39.4, 11 38.8, 5 33.4 Z" fill="#fff7ee" />
        <circle cx={5.6} cy={33.3} r={1.4} fill={INK} />
        <Eye x={17.6} y={28.6} r={2.3} asleep={asleep} />
        <Blush x={21.4} y={33.6} />
      </g>
    </>
  )
}

const panda: SpriteDef = {
  grads: {},
  draw: ({ asleep }) => (
    <>
      <Leg k="a" x={24} y={44} fill="#22252d" />
      <Leg k="b" x={40} y={44} fill="#22252d" />
      <circle className="sprite-tail" cx={50} cy={38.6} r={2.6} fill="#2c3038" />
      <ellipse cx={37} cy={42} rx={13.5} ry={10} fill="#f6f7fa" />
      <path d="M26 37 C 28 32, 34 31, 36.4 34 L 34.4 50 C 31 51, 28 50, 26 48 Z" fill="#2c3038" />
      <Leg k="c" x={43} y={45} h={10} fill="#33373f" />
      <Leg k="d" x={27} y={45} h={10} fill="#33373f" />
      <g className="sprite-head">
        <circle cx={14.5} cy={22.5} r={3.9} fill="#2c3038" />
        <circle cx={27.5} cy={21.5} r={3.9} fill="#2c3038" />
        <circle cx={21} cy={31} r={10} fill="#fbfcfd" />
        <ellipse cx={17} cy={30.6} rx={3.4} ry={4.4} transform="rotate(22 17 30.6)" fill="#2c3038" />
        <Eye x={17.3} y={30} r={1.6} asleep={asleep} color="#fff" shine={INK} />
        <ellipse cx={13} cy={35} rx={4.6} ry={3.4} fill="#fff" />
        <ellipse cx={10} cy={33.6} rx={1.8} ry={1.3} fill="#22252d" />
        <Smile x={11.6} y={36.4} w={1.6} />
        <Blush x={22.4} y={36} />
      </g>
    </>
  )
}

const koala: SpriteDef = {
  grads: { body: ['#c2c8d3', '#8e97a6'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={25} y={45} h={10} fill="#7f8796" />
      <Leg k="b" x={40} y={45} h={10} fill="#7f8796" />
      <ellipse cx={37} cy={43} rx={12.5} ry={10} fill={g('body')} />
      <ellipse cx={32} cy={46.4} rx={6.5} ry={5.4} fill="#eef0f4" />
      <Leg k="c" x={43} y={46} h={9.5} fill="#9aa2b0" />
      <Leg k="d" x={28} y={46} h={9.5} fill="#9aa2b0" />
      <g className="sprite-head">
        <circle cx={12} cy={23} r={6.2} fill="#a9b0bd" />
        <circle cx={12.5} cy={23.5} r={3.6} fill="#f3f4f7" />
        <circle cx={31} cy={21} r={6.2} fill="#a9b0bd" />
        <circle cx={30.5} cy={21.5} r={3.6} fill="#f3f4f7" />
        <circle cx={22} cy={31} r={10.5} fill={g('body')} />
        <ellipse cx={14.5} cy={33.5} rx={3.2} ry={4.2} fill="#3a3f4b" />
        <ellipse cx={13.6} cy={32} rx={0.9} ry={1.3} fill="#fff" opacity={0.5} />
        <Smile x={17} y={38.6} w={1.6} />
        <Eye x={20} y={28.4} r={2} asleep={asleep} />
        <Blush x={24.6} y={34.6} />
      </g>
    </>
  )
}

const otter: SpriteDef = {
  grads: { body: ['#b8825a', '#8a5a36'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={24} y={48} w={5} h={7.5} fill="#6f4528" />
      <Leg k="b" x={42} y={48} w={5} h={7.5} fill="#6f4528" />
      <path className="sprite-tail" d="M49 43 C 56 44, 61 48, 63 53 C 58 52, 53 50, 49 48.5 Z" fill={g('body')} />
      <ellipse cx={36} cy={44} rx={15} ry={7.5} fill={g('body')} />
      <ellipse cx={30} cy={47.6} rx={8} ry={3.2} fill="#e9cfae" />
      <Leg k="c" x={45} y={49} w={5} h={6.5} fill="#946140" />
      <Leg k="d" x={27} y={49} w={5} h={6.5} fill="#946140" />
      <g className="sprite-head">
        <circle cx={15} cy={31} r={2.3} fill="#9a6843" />
        <circle cx={23} cy={30.5} r={2.3} fill="#9a6843" />
        <circle cx={18} cy={38} r={8.5} fill={g('body')} />
        <ellipse cx={12.5} cy={41} rx={5.2} ry={3.8} fill="#e9cfae" />
        <ellipse cx={8.6} cy={39.6} rx={1.6} ry={1.2} fill={INK} />
        <path d="M8 41.6 l-4 -0.8 M8 42.8 l-4 0.8" stroke="#6f4528" strokeWidth={0.7} />
        <Smile x={10.6} y={42.6} w={1.5} />
        <Eye x={16} y={36} r={2.2} asleep={asleep} />
        <Blush x={19.6} y={42} />
      </g>
    </>
  )
}

const penguin: SpriteDef = {
  grads: { body: ['#434b61', '#1f2433'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={25} y={51.5} w={6} h={4.5} fill="#ffa53d" />
      <Leg k="b" x={33} y={51.5} w={6} h={4.5} fill="#ffa53d" />
      <ellipse cx={32} cy={37} rx={12} ry={17} fill={g('body')} />
      <ellipse cx={28.4} cy={41} rx={8} ry={12.5} fill="#fff" />
      {/* Tilted inside its own group, so the flipper's animation (which turns the group) doesn't upset the tilt. */}
      <g className="sprite-flipper">
        <ellipse cx={39} cy={39} rx={3.6} ry={9} transform="rotate(15 39 39)" fill="#2a3042" />
      </g>
      <g className="sprite-head">
        <ellipse cx={23.6} cy={27} rx={5} ry={4.5} fill="#fff" />
        <ellipse cx={25} cy={32.2} rx={4} ry={1.9} fill="#ffc94d" opacity={0.9} />
        <path d="M21 27.4 L12.4 29.4 L21 31 Z" fill="#ffa53d" />
        <Eye x={24} y={25.6} r={2.2} asleep={asleep} />
        <Blush x={27.2} y={29.6} />
      </g>
    </>
  )
}

// ---------------------------------------------------------------------------
// Epic

const owl: SpriteDef = {
  grads: { body: ['#7f84f2', '#4c4fb8'], wing: ['#6064d4', '#3e40a0'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={26.6} y={51} w={3.6} h={5} fill="#ffb347" />
      <Leg k="b" x={33.6} y={51} w={3.6} h={5} fill="#ffb347" />
      <ellipse cx={19.4} cy={40} rx={4.4} ry={9} fill={g('wing')} />
      <ellipse cx={32} cy={38} rx={14} ry={16} fill={g('body')} />
      <path d="M26 45.6 l3 2 l3 -2 l3 2 l3 -2 M27 49.6 l2.5 1.6 l2.5 -1.6 l2.5 1.6 l2.5 -1.6" stroke="#c9c4ff" strokeWidth={1.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <ellipse className="sprite-wing" cx={44.6} cy={40} rx={4.4} ry={9} fill={g('wing')} />
      <g className="sprite-head">
        <path d="M20 23 L18 13.4 L26.4 19.4 Z M44 23 L46 13.4 L37.6 19.4 Z" fill="#6a6fe4" />
        <circle cx={26} cy={29} r={7} fill="#e9e4ff" />
        <circle cx={38} cy={29} r={7} fill="#e9e4ff" />
        <BigEye x={26} y={29} r={4.2} asleep={asleep} white="#ffd54a" />
        <BigEye x={38} y={29} r={4.2} asleep={asleep} white="#ffd54a" />
        <path d="M30 33 H34 L32 37.2 Z" fill="#ffb347" />
      </g>
    </>
  )
}

const TENTACLES = [
  ['a', 'M20 39 C 16 45.5, 13.6 50, 16.8 55'],
  ['b', 'M28 41.5 C 27 47.5, 25 52, 27.2 56'],
  ['c', 'M36 41.5 C 37 47.5, 39 52, 36.8 56'],
  ['d', 'M44 39 C 48 45.5, 50.4 50, 47.2 55']
] as const

const octopus: SpriteDef = {
  grads: { head: ['#ff9ad0', '#e0559f'] },
  draw: ({ asleep, g }) => (
    <>
      {TENTACLES.map(([k, d]) => (
        <path key={k} className={`sprite-leg sprite-leg-${k} sprite-tentacle`} d={d} stroke="#e8619f" strokeWidth={5.2} fill="none" strokeLinecap="round" />
      ))}
      <ellipse cx={32} cy={29} rx={15} ry={14} fill={g('head')} />
      <circle cx={39.5} cy={20.6} r={2.2} fill="#ffc6e4" />
      <circle cx={43.6} cy={26.6} r={1.5} fill="#ffc6e4" />
      <circle cx={35.6} cy={17.4} r={1.3} fill="#ffc6e4" />
      <g className="sprite-head">
        <Eye x={26} y={30} r={2.7} asleep={asleep} />
        <Eye x={36.4} y={30} r={2.7} asleep={asleep} />
        <Blush x={22.2} y={35.2} />
        <Blush x={40.2} y={35.2} />
        <Smile x={31.2} y={35} w={2} />
      </g>
    </>
  )
}

const peacock: SpriteDef = {
  grads: { body: ['#4a96ff', '#1f5fd0'], fan: ['#4fd8ab', '#17866a'] },
  draw: ({ asleep, g }) => (
    <>
      <g className="sprite-fan">
        {[-72, -46, -20, 6, 32].map((a) => (
          <g key={a} transform={`rotate(${a} 40 45)`}>
            <ellipse cx={40} cy={27} rx={5} ry={15} fill={g('fan')} />
            <circle cx={40} cy={16} r={3.1} fill="#ffd54a" />
            <circle cx={40} cy={16} r={1.8} fill="#1f5fd0" />
          </g>
        ))}
      </g>
      <Leg k="a" x={27} y={48} w={2.3} h={8} fill="#9aa3b5" foot="#9aa3b5" />
      <Leg k="b" x={33} y={48} w={2.3} h={8} fill="#9aa3b5" foot="#9aa3b5" />
      <ellipse cx={31} cy={41} rx={9} ry={9.6} fill={g('body')} />
      <path d="M24 38.4 C 22 32, 21 28, 22 24 L 27 24 C 27 29, 29 33, 31.4 36 Z" fill={g('body')} />
      <ellipse className="sprite-wing" cx={34.4} cy={41.6} rx={6} ry={4.6} fill="#1a4fb0" />
      <g className="sprite-head">
        <path d="M22.4 16.6 L20.4 11 M23.8 16.6 L24.2 10.6 M25.2 17.2 L28 11.6" stroke="#1f5fd0" strokeWidth={1} strokeLinecap="round" />
        <circle cx={20.4} cy={11} r={1.25} fill="#4fd8ab" />
        <circle cx={24.2} cy={10.6} r={1.25} fill="#4fd8ab" />
        <circle cx={28} cy={11.6} r={1.25} fill="#4fd8ab" />
        <circle cx={22} cy={22} r={5.6} fill={g('body')} />
        <path d="M17 22 L12.6 23.3 L17 24.6 Z" fill="#c9a36a" />
        <ellipse cx={21.4} cy={20.8} rx={2.8} ry={1.4} fill="#fff" opacity={0.85} />
        <Eye x={21} y={21} r={1.8} asleep={asleep} />
      </g>
    </>
  )
}

const sloth: SpriteDef = {
  grads: { body: ['#cba680', '#9c7a57'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={24} y={45} h={10} fill="#8a6a4a" foot="#efe3cf" />
      <Leg k="b" x={40} y={45} h={10} fill="#8a6a4a" foot="#efe3cf" />
      <ellipse cx={37} cy={42} rx={13.5} ry={10} fill={g('body')} />
      <path d="M30 34 q2 2 1 4 M36 33 q2 2 1 4 M42 34 q2 2 1 4 M47 37 q1.5 2 0.5 3.5" stroke="#8a6a4a" strokeWidth={1.2} fill="none" strokeLinecap="round" />
      <Leg k="c" x={43} y={46} h={9.5} fill="#a9845f" foot="#f6eddc" />
      <Leg k="d" x={27} y={46} h={9.5} fill="#a9845f" foot="#f6eddc" />
      <g className="sprite-head">
        <circle cx={21} cy={31} r={10} fill={g('body')} />
        <ellipse cx={19} cy={32.6} rx={8} ry={6.8} fill="#f3e2c7" />
        <ellipse cx={16.4} cy={31.4} rx={4.8} ry={2.3} transform="rotate(-18 16.4 31.4)" fill="#6b4a2e" />
        <Eye x={16.6} y={31.2} r={1.5} asleep={asleep} color="#1a120b" />
        <ellipse cx={11.6} cy={34.2} rx={1.8} ry={1.3} fill="#4a3220" />
        <Smile x={15} y={36.4} w={2.4} color="#4a3220" />
        <Blush x={23} y={36} />
      </g>
    </>
  )
}

// ---------------------------------------------------------------------------
// Legendary

const dragon: SpriteDef = {
  grads: { body: ['#4fd1a1', '#1f9e78'], wing: ['#ffb86b', '#ff7a59'], horn: ['#fff1a8', '#e6a817'] },
  draw: ({ asleep, g }) => (
    <>
      <g className="sprite-tail">
        <path d="M45 43 C 54 46, 60 41, 58 33 C 57.4 30.5, 55 30.6, 55.4 33.2 C 56.2 38, 51 40.6, 45 39 Z" fill={g('body')} />
        <path d="M54.6 31.6 L 58.8 25.4 L 61 32.6 Z" fill={g('horn')} />
      </g>
      <Leg k="b" x={38.5} y={44} h={11} fill="#178a68" />
      <Leg k="a" x={25} y={44} h={11} fill="#178a68" />
      <ellipse cx={36} cy={40} rx={14} ry={11.5} fill={g('body')} />
      <ellipse cx={32.5} cy={44.5} rx={8.5} ry={6} fill="#c9f5e2" />
      <path d="M27 41.5 h11 M26.5 44.5 h12 M27.5 47.5 h10" stroke="#9fe6c8" strokeWidth={1} strokeLinecap="round" />
      <path d="M38 28.8 l2.4 -4 l1.6 4.6 Z M43.5 30.4 l2.6 -3.6 l1.2 4.6 Z M48 33.6 l2.8 -3 l0.6 4.4 Z" fill={g('horn')} />
      <Leg k="c" x={41.5} y={45} fill="#22a77f" />
      <Leg k="d" x={28} y={45} fill="#22a77f" />
      <g className="sprite-wing">
        <path d="M39 32 C 41 19, 52 14, 57 20 C 53.6 20.4, 52 23.6, 52.2 26.4 C 49.4 24.6, 46 26.2, 45.4 29.4 C 43 28.4, 40.6 29.8, 39 32 Z" fill={g('wing')} />
        <path d="M40.5 30 C 44 23, 49 20, 55 20" stroke="#e8613f" strokeWidth={1} fill="none" opacity={0.7} />
      </g>
      <g className="sprite-head">
        <path d="M22.5 18.5 L 27.6 9.6 L 27.8 20 Z M15.6 18.6 L 16.6 10.4 L 20.4 19 Z" fill={g('horn')} />
        <circle cx={20} cy={28} r={11} fill={g('body')} />
        <ellipse cx={11.5} cy={31.5} rx={6.6} ry={5.4} fill="#4fd1a1" />
        <circle cx={8} cy={30} r={0.9} fill="#136b51" />
        <Blush x={23.5} y={33} />
        <Smile x={12.6} y={34.6} w={3} color="#136b51" />
        <BigEye x={18} y={26} r={4} asleep={asleep} />
      </g>
    </>
  )
}

const unicorn: SpriteDef = {
  grads: { body: ['#ffffff', '#e6dbff'], horn: ['#fff1a8', '#e6a817'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={26} y={44} w={4.2} h={12} fill="#e0d4fa" foot="#d9b45a" />
      <Leg k="b" x={41} y={44} w={4.2} h={12} fill="#e0d4fa" foot="#d9b45a" />
      <g className="sprite-tail" fill="none" strokeLinecap="round" strokeWidth={3}>
        <path d="M49 38 C 56 38, 59 44, 57 52" stroke="#ff9ecf" />
        <path d="M49 39.6 C 55 41, 57 46, 54 53" stroke="#b79cff" />
        <path d="M49 41 C 53 43, 54 48, 51 54" stroke="#8fd3ff" />
      </g>
      <ellipse cx={37} cy={40} rx={13} ry={9} fill={g('body')} />
      <path d="M23 41 L19 26 L28 23 L33 36 Z" fill={g('body')} />
      <Leg k="c" x={44} y={45} w={4.2} h={11} fill="#f6f2ff" foot="#e6c56a" />
      <Leg k="d" x={29} y={45} w={4.2} h={11} fill="#f6f2ff" foot="#e6c56a" />
      <g fill="none" strokeLinecap="round">
        <path d="M21 18 C 27 19, 30 26, 33 34" stroke="#ff9ecf" strokeWidth={3.2} />
        <path d="M23.5 17 C 29 17, 33 24, 35 31" stroke="#8fd3ff" strokeWidth={2.6} />
        <path d="M20 20.6 C 25 22, 27.5 28, 30 35" stroke="#b79cff" strokeWidth={3} />
      </g>
      <g className="sprite-head">
        <path d="M20 21 L22 14 L25 21.6 Z" fill="#f4efff" />
        <ellipse cx={15.5} cy={26.5} rx={8.6} ry={6} transform="rotate(18 15.5 26.5)" fill={g('body')} />
        <ellipse cx={9} cy={29.6} rx={3.6} ry={3} fill="#ffe1ee" />
        <circle cx={7.6} cy={29} r={0.6} fill="#d98aa8" />
        <path d="M15.6 20.4 L13 7 L19.2 19.4 Z" fill={g('horn')} />
        <path d="M14.6 16.8 l3 -0.9 M14 13 l2.4 -0.7" stroke="#d9a01a" strokeWidth={0.8} />
        <Eye x={14.6} y={25} r={2.2} asleep={asleep} />
        {!asleep && <path d="M12.6 23.2 l-1.2 -1.2 M13.8 22.6 l-0.6 -1.5" stroke={INK} strokeWidth={0.8} strokeLinecap="round" />}
        <Blush x={18.2} y={29.6} />
      </g>
    </>
  )
}

const trex: SpriteDef = {
  grads: { body: ['#ffa062', '#e05a2b'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={31} y={45} w={6.5} h={11} fill="#c4481f" foot="#a83a17" />
      <path className="sprite-tail" d="M44 36 C 54 34, 60 30, 63 26 C 60 33, 54 40, 45 43 Z" fill={g('body')} />
      <ellipse cx={37} cy={39} rx={12} ry={9.5} transform="rotate(-15 37 39)" fill={g('body')} />
      <ellipse cx={31} cy={42.4} rx={6} ry={5} fill="#ffd7b0" />
      <path d="M40 31 l2 4 M45 32 l1.6 3.6 M49 33.6 l1.2 3" stroke="#c4481f" strokeWidth={1.4} strokeLinecap="round" />
      <Leg k="b" x={38} y={45} w={6.5} h={11} fill="#e86a35" foot="#c4481f" />
      <path className="sprite-arm" d="M27 40 q-4 1 -5 4" stroke="#e05a2b" strokeWidth={2.6} fill="none" strokeLinecap="round" />
      <path d="M20 27.6 L28.6 33.4 L30.4 25.6 Z" fill={g('body')} />
      <g className="sprite-head">
        <rect x={6} y={17} width={22} height={14} rx={6} fill={g('body')} />
        <path d="M7.6 27 H25.6" stroke="#a83a17" strokeWidth={1} strokeLinecap="round" />
        <path d="M10 27 l1 1.9 l1 -1.9 Z M14 27 l1 1.9 l1 -1.9 Z M18 27 l1 1.9 l1 -1.9 Z" fill="#fff" />
        <circle cx={8.6} cy={20.6} r={0.8} fill="#a83a17" />
        <path d="M17 18.6 l5 -1" stroke="#c4481f" strokeWidth={1.6} strokeLinecap="round" />
        <Eye x={19.6} y={21.6} r={2.2} asleep={asleep} />
        <Blush x={23.6} y={25} />
      </g>
    </>
  )
}

// ---------------------------------------------------------------------------
// Unlisted

const holycow: SpriteDef = {
  grads: { body: ['#ffffff', '#e8e5f4'], horn: ['#fff3b0', '#e6a817'], wing: ['#ffffff', '#dbe4ff'] },
  shadow: false,
  draw: ({ asleep, g }) => (
    <>
      <g className="sprite-cloud">
        <ellipse cx={34} cy={56.4} rx={18.5} ry={4.2} fill="#dfe7ff" />
        <circle cx={21.5} cy={54.4} r={4.8} fill="#fff" />
        <circle cx={29.5} cy={52.6} r={6} fill="#fff" />
        <circle cx={39.5} cy={53} r={5.6} fill="#fff" />
        <circle cx={47.4} cy={54.6} r={4.4} fill="#fff" />
      </g>
      <Leg k="a" x={25} y={43} h={10} fill="#d6d2e6" foot="#e6b422" />
      <Leg k="b" x={40} y={43} h={10} fill="#d6d2e6" foot="#e6b422" />
      <g className="sprite-tail">
        <path d="M49.4 38.6 C 54 39.6, 55.4 43.4, 54.4 46.6" stroke="#d6d2e6" strokeWidth={2} fill="none" strokeLinecap="round" />
        <circle cx={54.4} cy={47.6} r={2} fill="#2b2b38" />
      </g>
      <ellipse cx={37} cy={39.6} rx={13} ry={9.2} fill={g('body')} />
      <path d="M40 32.6 c3 -1.2 6.2 0.8 5.2 4 c-1 3 -5 2.2 -6.2 0.2 c-1 -1.6 -0.4 -3.6 1 -4.2 Z M30 42.4 c2.2 -0.6 4 0.8 3.4 2.6 c-0.6 1.8 -3.4 1.6 -4 0.2 c-0.4 -1 -0.2 -2.4 0.6 -2.8 Z M46.4 41.6 c1.8 -0.2 3 1 2.4 2.4 c-0.6 1.2 -2.6 1 -3 0 c-0.4 -0.9 -0.2 -2.2 0.6 -2.4 Z" fill="#2b2b38" />
      <Leg k="c" x={43} y={44} h={9.5} fill="#f1effa" foot="#f2c232" />
      <Leg k="d" x={28} y={44} h={9.5} fill="#f1effa" foot="#f2c232" />
      <g className="sprite-wing">
        <path d="M38.4 31 C 40.4 22, 48 17, 55.4 18.6 C 52.4 20.6, 51.2 22.8, 51.2 25 C 49 24, 46.8 25.8, 46.4 28.2 C 43.8 27.6, 41 29, 38.4 31 Z" fill={g('wing')} />
        <path d="M41 29 C 44 24, 48 21, 53 20 M43.6 28.4 C 46 25.6, 48.4 24.2, 50.6 23.8" stroke="#c8d3f5" strokeWidth={0.9} fill="none" strokeLinecap="round" />
      </g>
      <g className="sprite-head">
        <path d="M15 22 C 12 19, 12 15, 14.6 13.4 C 14.6 16.4, 16.2 19, 18.2 20.6 Z M24.6 20.6 C 27.2 18, 28.6 14.6, 27.2 12.4 C 25.8 15.4, 24 17.6, 22 19 Z" fill={g('horn')} />
        <ellipse cx={28.6} cy={25.4} rx={4.4} ry={2.2} transform="rotate(25 28.6 25.4)" fill="#ece9f6" />
        <ellipse cx={28.8} cy={25.6} rx={2.6} ry={1.1} transform="rotate(25 28.6 25.4)" fill="#ffc2d1" />
        <circle cx={20} cy={29} r={9.6} fill={g('body')} />
        <path d="M23 21.6 c3 0 5.2 2 4.6 5.2 c-2 0.6 -4.6 -1 -4.6 -5.2 Z" fill="#2b2b38" />
        <ellipse cx={13} cy={34.6} rx={6.6} ry={4.8} fill="#ffc2d1" />
        <ellipse cx={11} cy={34} rx={0.9} ry={1.1} fill="#e07d98" />
        <ellipse cx={15.4} cy={34.2} rx={0.9} ry={1.1} fill="#e07d98" />
        <path d="M19.2 22.6 l1.4 2 l-1.4 2 l-1.4 -2 Z" fill={g('horn')} />
        <BigEye x={18} y={28.4} r={3.3} asleep={asleep} />
        <Blush x={23.4} y={33} />
      </g>
      <g className="sprite-halo" fill="none">
        <ellipse cx={20} cy={10.4} rx={8} ry={2.4} stroke="#fff3b0" strokeWidth={4} opacity={0.7} />
        <ellipse cx={20} cy={10.4} rx={8} ry={2.4} stroke="#f5c22b" strokeWidth={1.8} />
      </g>
    </>
  )
}

// ---------------------------------------------------------------------------
// Ocean egg

const crab: SpriteDef = {
  grads: { body: ['#ff8a6b', '#e2452d'] },
  shadow: { cx: 32, rx: 18 },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={18} y={44} w={3} h={10} fill="#d63c26" />
      <Leg k="b" x={24} y={46} w={3} h={9} fill="#d63c26" />
      <Leg k="c" x={37} y={46} w={3} h={9} fill="#d63c26" />
      <Leg k="d" x={43} y={44} w={3} h={10} fill="#d63c26" />
      <g className="sprite-wing">
        <path d="M14 38 C 8 36, 5 30, 8 25 C 10 28, 13 28, 14 26 C 16 30, 16 34, 14 38 Z" fill={g('body')} />
      </g>
      <path className="sprite-tail" d="M50 38 C 56 36, 59 30, 56 25 C 54 28, 51 28, 50 26 C 48 30, 48 34, 50 38 Z" fill={g('body')} />
      <ellipse cx={32} cy={40} rx={16} ry={10} fill={g('body')} />
      <ellipse cx={32} cy={44} rx={10} ry={4} fill="#ffb39e" />
      <g className="sprite-head">
        <rect x={25} y={24} width={2.4} height={8} rx={1.2} fill="#e2452d" />
        <rect x={36.6} y={24} width={2.4} height={8} rx={1.2} fill="#e2452d" />
        <circle cx={26.2} cy={24} r={3.8} fill="#fff" />
        <circle cx={37.8} cy={24} r={3.8} fill="#fff" />
        <Eye x={26.2} y={24.2} r={2} asleep={asleep} />
        <Eye x={37.8} y={24.2} r={2} asleep={asleep} />
        <Smile x={32} y={39} w={2.6} />
        <Blush x={24.6} y={38.6} />
        <Blush x={39.4} y={38.6} />
      </g>
    </>
  )
}

const clownfish: SpriteDef = {
  grads: { body: ['#ffa94d', '#f26b1d'] },
  shadow: { cx: 32, rx: 12 },
  draw: ({ asleep, g }) => (
    <g className="sprite-float">
      <path className="sprite-tail" d="M46 36 L57 27 C 58 33, 58 39, 57 45 Z" fill="#f26b1d" stroke="#2b2b38" strokeWidth={1.2} strokeLinejoin="round" />
      <path d="M26 24 C 30 17, 40 17, 43 25 Z" fill="#f58a33" stroke="#2b2b38" strokeWidth={1.2} strokeLinejoin="round" />
      <ellipse cx={31} cy={36} rx={17} ry={12} fill={g('body')} stroke="#2b2b38" strokeWidth={1.2} />
      <path d="M23 25.4 C 20.6 30, 20.6 42, 23 46.6 C 26 46.8, 27.4 46.4, 28 46 C 25.8 41, 25.8 31, 28 26 C 26.6 25.4, 24.8 25.2, 23 25.4 Z" fill="#fff" stroke="#2b2b38" strokeWidth={1} />
      <path d="M36 24.6 C 33.6 30, 33.6 42, 36 47.4 C 38.4 47.2, 40 46.6, 40.6 46.2 C 38.6 41, 38.6 31, 40.6 25.8 C 39 25, 37.6 24.6, 36 24.6 Z" fill="#fff" stroke="#2b2b38" strokeWidth={1} />
      <path className="sprite-wing" d="M30 41 C 32 46, 36 48, 38 46 C 36 44, 34 42, 30 41 Z" fill="#f26b1d" stroke="#2b2b38" strokeWidth={1} strokeLinejoin="round" />
      <g className="sprite-head">
        <Eye x={19.4} y={33} r={2.6} asleep={asleep} />
        <Smile x={16.6} y={39} w={1.8} />
        <Blush x={20.4} y={39.4} />
      </g>
    </g>
  )
}

const seal: SpriteDef = {
  grads: { body: ['#c9d3e0', '#8e9cb3'] },
  shadow: { cx: 33, rx: 19 },
  draw: ({ asleep, g }) => (
    <>
      <path className="sprite-tail" d="M48 50 C 54 47, 58 48, 59 52 C 56 52, 53 53, 51 56 Z" fill="#8e9cb3" />
      <path d="M14 34 C 14 24, 24 20, 30 26 C 38 32, 50 40, 50 50 C 50 56, 40 56, 32 56 C 20 56, 14 46, 14 34 Z" fill={g('body')} />
      <ellipse cx={26} cy={46} rx={8} ry={7} fill="#e6ebf2" />
      <path className="sprite-wing" d="M30 46 C 34 50, 36 54, 34 56 C 30 55, 28 51, 30 46 Z" fill="#7f8da5" />
      <circle cx={40} cy={44} r={1.2} fill="#7f8da5" />
      <circle cx={44} cy={48} r={1} fill="#7f8da5" />
      <g className="sprite-head">
        <ellipse cx={17.6} cy={35} rx={4.6} ry={3.4} fill="#eef2f7" />
        <ellipse cx={15} cy={33} rx={1.6} ry={1.2} fill={INK} />
        <path d="M13 36 l-5 -1 M13 37.4 l-5 1 M20 36 l5 -1 M20 37.4 l5 1" stroke="#6b7890" strokeWidth={0.6} />
        <Eye x={17} y={28.4} r={2.4} asleep={asleep} />
        <Eye x={24} y={28.4} r={2.4} asleep={asleep} />
        <Blush x={22.6} y={34} />
      </g>
    </>
  )
}

const JELLY = [
  ['a', 'M22 36 C 20 42, 24 46, 21 52'],
  ['b', 'M28 37 C 27 44, 30 48, 28 55'],
  ['c', 'M36 37 C 37 44, 34 48, 36 55'],
  ['d', 'M42 36 C 44 42, 40 46, 43 52']
] as const

const jellyfish: SpriteDef = {
  grads: { bell: ['#e9c9ff', '#a46bf0'] },
  shadow: { cx: 32, rx: 11 },
  draw: ({ asleep, g }) => (
    <g className="sprite-float">
      {JELLY.map(([k, d]) => (
        <path key={k} className={`sprite-leg sprite-leg-${k} sprite-tentacle`} d={d} stroke="#c79bf7" strokeWidth={2.4} fill="none" strokeLinecap="round" />
      ))}
      <path d="M16 36 C 16 20, 48 20, 48 36 C 44 38, 41 35, 38 38 C 35 35, 32 38, 29 35 C 26 38, 23 35, 20 38 C 18 37, 17 37, 16 36 Z" fill={g('bell')} opacity={0.95} />
      <ellipse cx={26} cy={24} rx={4} ry={2.2} fill="#fff" opacity={0.55} transform="rotate(-20 26 24)" />
      <g className="sprite-head">
        <Eye x={27} y={30} r={2.2} asleep={asleep} />
        <Eye x={37} y={30} r={2.2} asleep={asleep} />
        <Smile x={32} y={33.4} w={1.8} />
        <Blush x={23.4} y={33} />
        <Blush x={40.6} y={33} />
      </g>
    </g>
  )
}

const whale: SpriteDef = {
  grads: { body: ['#6fb6ff', '#2c6fd6'] },
  shadow: { cx: 32, rx: 20 },
  draw: ({ asleep, g }) => (
    <>
      <path className="sprite-tail" d="M48 40 C 52 34, 54 28, 52 22 C 56 22, 60 20, 61 16 C 62 22, 59 26, 55 28 C 58 30, 61 33, 61 37 C 57 34, 54 33, 52 34 C 51 37, 50 39, 48 40 Z" fill="#3d83e6" />
      <path d="M8 40 C 8 28, 20 22, 32 24 C 44 26, 52 34, 50 44 C 48 52, 36 55, 26 55 C 14 55, 8 50, 8 40 Z" fill={g('body')} />
      <path d="M9 44 C 14 52, 30 54, 44 50 C 40 54, 30 56, 24 55.6 C 14 55, 10 50, 9 44 Z" fill="#dff0ff" />
      <path d="M14 47 l26 0 M15 50 l22 0" stroke="#b5d6f7" strokeWidth={0.9} />
      <path className="sprite-wing" d="M28 46 C 32 50, 36 52, 38 51 C 36 48, 33 46, 28 46 Z" fill="#2c6fd6" />
      <g className="sprite-spout" fill="none" stroke="#8fd0ff" strokeWidth={1.6} strokeLinecap="round">
        <path d="M27 22 C 26 17, 23 15, 20 15 M27 22 C 28 17, 31 15, 34 15 M27 22 V14" />
      </g>
      <g className="sprite-head">
        <Eye x={17.4} y={37.4} r={2.4} asleep={asleep} />
        <Smile x={13.6} y={43.4} w={2.6} />
        <Blush x={21.6} y={42.2} />
      </g>
    </>
  )
}

const narwhal: SpriteDef = {
  grads: { body: ['#c4e4ff', '#7fb2ea'], tusk: ['#fff6cf', '#f2c64a'] },
  shadow: { cx: 33, rx: 19 },
  draw: ({ asleep, g }) => (
    <>
      <path className="sprite-tail" d="M48 40 C 52 34, 54 28, 52 22 C 56 22, 60 20, 61 16 C 62 22, 59 26, 55 28 C 58 30, 61 33, 61 37 C 57 34, 54 33, 52 34 C 51 37, 50 39, 48 40 Z" fill="#8bb9ec" />
      <path d="M15 27.6 L1.6 16 L17.6 25.4 Z" fill={g('tusk')} />
      <path d="M5 19.4 l1.4 -1.4 M8.6 22.4 l1.4 -1.4 M12.2 25.2 l1.4 -1.4" stroke="#d9a520" strokeWidth={0.9} />
      <path d="M10 40 C 10 28, 22 24, 32 25 C 44 26, 52 34, 50 44 C 48 52, 36 55, 27 55 C 16 55, 10 50, 10 40 Z" fill={g('body')} />
      <path d="M11 44 C 16 52, 30 54, 44 50 C 40 54, 30 56, 25 55.6 C 16 55, 12 50, 11 44 Z" fill="#f2f9ff" />
      <circle cx={34} cy={33} r={1.4} fill="#8fb0d6" />
      <circle cx={40} cy={36} r={1.1} fill="#8fb0d6" />
      <circle cx={30} cy={30} r={0.9} fill="#8fb0d6" />
      <path className="sprite-wing" d="M30 46 C 34 50, 38 52, 40 51 C 38 48, 35 46, 30 46 Z" fill="#7fb2ea" />
      <g className="sprite-head">
        <Eye x={19} y={36.6} r={2.4} asleep={asleep} />
        <Smile x={15.4} y={42.6} w={2.4} />
        <Blush x={23} y={41.6} />
      </g>
    </>
  )
}

// ---------------------------------------------------------------------------
// Woodland egg

const hedgehog: SpriteDef = {
  grads: { spikes: ['#9c7a5b', '#5e4430'], face: ['#f5dcc0', '#e3b98f'] },
  shadow: { cx: 33, rx: 17 },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={24} y={47} w={4.4} h={8} fill="#7a5a40" />
      <Leg k="b" x={40} y={47} w={4.4} h={8} fill="#7a5a40" />
      <path d="M20 46 L18 36 L23 38 L22 28 L28 32 L30 22 L34 29 L39 21 L41 30 L47 25 L46 33 L53 31 L50 38 L56 40 L50 44 L52 49 Z" fill={g('spikes')} />
      <ellipse cx={36} cy={44} rx={14} ry={8} fill="#6e5038" />
      <Leg k="c" x={43} y={48} w={4.4} h={7.6} fill="#8a6a4e" />
      <Leg k="d" x={27} y={48} w={4.4} h={7.6} fill="#8a6a4e" />
      <g className="sprite-head">
        <path d="M24 34 C 18 34, 10 40, 9 44 C 14 47, 22 48, 26 46 Z" fill={g('face')} />
        <circle cx={9.4} cy={44} r={1.8} fill={INK} />
        <circle cx={22} cy={33.4} r={3} fill="#e3b98f" />
        <circle cx={22} cy={33.4} r={1.6} fill="#ffc2cf" />
        <Eye x={17} y={40} r={2.1} asleep={asleep} />
        <Blush x={20.4} y={44} />
      </g>
    </>
  )
}

const frog: SpriteDef = {
  grads: { body: ['#9be36b', '#4fb540'] },
  shadow: { cx: 32, rx: 17 },
  draw: ({ asleep, g }) => (
    <>
      <path className="sprite-leg sprite-leg-a" d="M44 44 C 54 42, 56 50, 50 55 L 42 55 Z" fill="#45a137" />
      <path className="sprite-leg sprite-leg-b" d="M20 44 C 10 42, 8 50, 14 55 L 22 55 Z" fill="#45a137" />
      <ellipse cx={32} cy={42} rx={16} ry={12} fill={g('body')} />
      <ellipse cx={32} cy={46} rx={10} ry={6.4} fill="#e6f8c9" />
      <Leg k="c" x={36} y={48} w={4.6} h={7.4} fill="#5cc148" foot="#45a137" />
      <Leg k="d" x={23} y={48} w={4.6} h={7.4} fill="#5cc148" foot="#45a137" />
      <g className="sprite-head">
        <circle cx={24} cy={28} r={6.4} fill={g('body')} />
        <circle cx={40} cy={28} r={6.4} fill={g('body')} />
        <BigEye x={24} y={27.6} r={4} asleep={asleep} />
        <BigEye x={40} y={27.6} r={4} asleep={asleep} />
        <path d="M24 38 Q32 43 40 38" stroke={INK} strokeWidth={1.2} fill="none" strokeLinecap="round" />
        <Blush x={21} y={37} />
        <Blush x={43} y={37} />
      </g>
    </>
  )
}

const deer: SpriteDef = {
  grads: { body: ['#d8a06a', '#b0743f'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={25} y={43} w={4} h={13} fill="#9a6232" foot="#4a3020" />
      <Leg k="b" x={43} y={43} w={4} h={13} fill="#9a6232" foot="#4a3020" />
      <path className="sprite-tail" d="M50 34 C 54 32, 55 36, 52 38 Z" fill="#fff4e6" />
      <ellipse cx={37} cy={38} rx={14} ry={8.6} fill={g('body')} />
      <circle cx={36} cy={35} r={1.2} fill="#fff4e6" />
      <circle cx={41} cy={33.6} r={1.1} fill="#fff4e6" />
      <circle cx={45} cy={36} r={1} fill="#fff4e6" />
      <circle cx={32} cy={33.4} r={0.9} fill="#fff4e6" />
      <Leg k="c" x={46} y={44} w={4} h={12} fill="#b37c48" foot="#4a3020" />
      <Leg k="d" x={28} y={44} w={4} h={12} fill="#b37c48" foot="#4a3020" />
      <g className="sprite-head">
        <path d="M18 18 L16 10 M18 18 L22 9 M16.6 13 L13 11 M20 12.4 L23.6 12 M26 18 L27 10 M26 18 L31 11 M27 13 L24.6 10.4" stroke="#7a5230" strokeWidth={1.7} fill="none" strokeLinecap="round" />
        <path d="M27 32 L24 22 L30 28 Z" fill="#c78b52" />
        <ellipse cx={14.6} cy={21} rx={4} ry={2.2} transform="rotate(-25 14.6 21)" fill="#c78b52" />
        <ellipse cx={29} cy={21} rx={4} ry={2.2} transform="rotate(25 29 21)" fill="#c78b52" />
        <ellipse cx={21} cy={26} rx={7.6} ry={7} fill={g('body')} />
        <ellipse cx={16} cy={30} rx={4.4} ry={3.4} fill="#f5e0c8" />
        <ellipse cx={13.4} cy={29} rx={1.3} ry={1} fill={INK} />
        <Eye x={19.4} y={24.4} r={2.2} asleep={asleep} />
        <Blush x={23.4} y={29} />
      </g>
    </>
  )
}

const raccoon: SpriteDef = {
  grads: { body: ['#b9bfca', '#858d9c'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={24} y={45} fill="#4a4f5c" />
      <Leg k="b" x={40} y={45} fill="#4a4f5c" />
      <g className="sprite-tail">
        <path d="M47 41 C 54 40, 59 33, 57 25" stroke="#9aa1ad" strokeWidth={6.4} fill="none" strokeLinecap="round" />
        <path d="M52.6 38.4 l3.4 -2.8 M55.6 33.6 l2.8 -1.2 M57 28.4 l2.6 0" stroke="#3a3e48" strokeWidth={2.6} strokeLinecap="round" />
      </g>
      <ellipse cx={37} cy={43} rx={13} ry={9} fill={g('body')} />
      <ellipse cx={33} cy={47} rx={7} ry={3.4} fill="#e4e7ec" />
      <Leg k="c" x={43} y={46} h={9.6} fill="#5a606e" />
      <Leg k="d" x={27} y={46} h={9.6} fill="#5a606e" />
      <g className="sprite-head">
        <path d="M13 25 L13 17 L20 22 Z M23 22 L29 16 L29.6 25 Z" fill="#858d9c" />
        <path d="M14.4 23.4 L14.4 19.6 L18 22.2 Z M24.6 21.8 L27.8 18.8 L28 23 Z" fill="#e4e7ec" />
        <circle cx={21} cy={31} r={10} fill={g('body')} />
        <path d="M11.6 30 C 14 26, 26 26, 29 30 C 27 33, 24 33, 21 31.6 C 18 33, 14 33, 11.6 30 Z" fill="#3a3e48" />
        <ellipse cx={15} cy={35.6} rx={5} ry={3.4} fill="#eef0f4" />
        <ellipse cx={11.4} cy={34.6} rx={1.5} ry={1.1} fill={INK} />
        <Eye x={17.6} y={29.8} r={2.2} asleep={asleep} color="#fff" shine={INK} />
        <Eye x={24.4} y={29.8} r={2.2} asleep={asleep} color="#fff" shine={INK} />
        <Blush x={22.4} y={35.6} />
      </g>
    </>
  )
}

const bear: SpriteDef = {
  grads: { body: ['#a8764a', '#7a4f2c'] },
  shadow: { cx: 34, rx: 19 },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={23} y={44} w={7} h={11} fill="#6a4324" />
      <Leg k="b" x={41} y={44} w={7} h={11} fill="#6a4324" />
      <ellipse cx={37} cy={40} rx={16} ry={12} fill={g('body')} />
      <ellipse cx={33} cy={46} rx={8} ry={4} fill="#c99a6c" />
      <Leg k="c" x={45} y={45} w={7} h={10.4} fill="#80542f" foot="#5a381c" />
      <Leg k="d" x={27} y={45} w={7} h={10.4} fill="#80542f" foot="#5a381c" />
      <g className="sprite-head">
        <circle cx={13.6} cy={21.4} r={4.4} fill="#8a5a33" />
        <circle cx={13.6} cy={21.4} r={2.2} fill="#d8a77a" />
        <circle cx={28.4} cy={21.4} r={4.4} fill="#8a5a33" />
        <circle cx={28.4} cy={21.4} r={2.2} fill="#d8a77a" />
        <circle cx={21} cy={30} r={11} fill={g('body')} />
        <ellipse cx={17.4} cy={34.4} rx={5.6} ry={4.2} fill="#e3c19c" />
        <ellipse cx={15.6} cy={32.6} rx={2} ry={1.4} fill={INK} />
        <path d="M15.6 34 v1.6 m0 0 q-1 1.2 -2.4 1 m2.4 -1 q1 1.2 2.4 1" stroke={INK} strokeWidth={0.9} fill="none" strokeLinecap="round" />
        <Eye x={16.4} y={26.8} r={2.3} asleep={asleep} />
        <Eye x={24.6} y={26.8} r={2.3} asleep={asleep} />
        <Blush x={25.4} y={33} />
      </g>
    </>
  )
}

const KITSUNE_TAILS = ['M46 40 C 56 40, 60 30, 56 20', 'M46 40 C 58 44, 63 36, 62 28', 'M46 40 C 54 34, 54 24, 48 17']

const kitsune: SpriteDef = {
  grads: { body: ['#fffaf2', '#efe2cf'], tail: ['#fffdf8', '#f3dcc0'] },
  draw: ({ asleep, g }) => (
    <>
      <Leg k="a" x={24} y={44} fill="#e8d6bd" foot="#d1453b" />
      <Leg k="b" x={40} y={44} fill="#e8d6bd" foot="#d1453b" />
      <g className="sprite-tail">
        {KITSUNE_TAILS.map((d) => (
          <g key={d}>
            <path d={d} stroke="#e9d4b6" strokeWidth={7.4} fill="none" strokeLinecap="round" />
            <path d={d} stroke={g('tail')} strokeWidth={5.6} fill="none" strokeLinecap="round" />
          </g>
        ))}
        <circle cx={56} cy={20} r={2.6} fill="#e8513f" />
        <circle cx={62} cy={28} r={2.6} fill="#e8513f" />
        <circle cx={48} cy={17} r={2.6} fill="#e8513f" />
      </g>
      <ellipse cx={37} cy={42} rx={13} ry={9} fill={g('body')} />
      <path d="M30 36 q3 -3 6 0 M40 36 q3 -3 6 0" stroke="#e8513f" strokeWidth={1.4} fill="none" strokeLinecap="round" />
      <Leg k="c" x={43} y={45} h={10} fill="#f3e6d3" foot="#d1453b" />
      <Leg k="d" x={27} y={45} h={10} fill="#f3e6d3" foot="#d1453b" />
      <g className="sprite-head">
        <path d="M12.6 27 L12 14.6 L21 22 Z M22 22 L29.6 13.6 L30.6 25.6 Z" fill="#fbf1e2" />
        <path d="M14 24.6 L13.8 18 L18.6 22 Z M23.6 22.2 L28 17.4 L28.6 24 Z" fill="#e8513f" />
        <circle cx={21} cy={31} r={10} fill={g('body')} />
        <path d="M10.8 34 C 14 31, 18 31, 21 34 C 18 37.6, 13.4 37.6, 10.8 34 Z" fill="#fffdf9" />
        <circle cx={10.6} cy={33.6} r={1.4} fill={INK} />
        <path d="M17 27 l3 -1.6 M24.4 27 l3 -1.6" stroke="#e8513f" strokeWidth={1.3} strokeLinecap="round" />
        <path d="M21 22.4 l1.4 2.4 l-1.4 2.4 l-1.4 -2.4 Z" fill="#e8513f" />
        <Eye x={18} y={30} r={2.3} asleep={asleep} />
        <Eye x={25.4} y={30} r={2.3} asleep={asleep} />
        <Blush x={23.6} y={35} />
      </g>
    </>
  )
}

const SPRITES: Record<string, SpriteDef> = {
  chick, cat, dog, rabbit, hamster, turtle, fox, panda, koala, otter, penguin, owl, octopus, peacock, sloth, dragon, unicorn, trex, holycow,
  crab, clownfish, seal, jellyfish, whale, narwhal, hedgehog, frog, deer, raccoon, bear, kitsune
}

export const hasSprite = (species: string) => species in SPRITES

function Sprite({ def, size, mode, rarity }: { def: SpriteDef; size: number; mode: PetMode; rarity?: Rarity }) {
  // Gradient ids unique to this drawing, so several on one page don't share (or lose) them.
  const u = useId().replace(/:/g, '')
  const id = (name: string) => `pet-${u}-${name}`
  const asleep = mode === 'sleep'
  const shadow = def.shadow === false ? null : (def.shadow ?? { cx: 33, rx: 16 })
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={cx('sprite', `sprite-${mode}`)} aria-hidden="true">
      <defs>
        {Object.entries(def.grads).map(([name, [top, bottom]]) => (
          <linearGradient key={name} id={id(name)} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={top} />
            <stop offset="1" stopColor={bottom} />
          </linearGradient>
        ))}
      </defs>
      {shadow && <ellipse cx={shadow.cx} cy={58} rx={shadow.rx} ry={2.6} fill="#000" opacity={0.12} />}
      {def.draw({ asleep, g: (name) => `url(#${id(name)})` })}
      {!asleep && <Sparkles rarity={rarity} />}
    </svg>
  )
}

/** A pet, drawn at `size` px (its emoji if it has no sprite). */
export function PetArt({ species, size, mode = 'idle', rarity, className }: { species: string; size: number; mode?: PetMode; rarity?: Rarity; className?: string }) {
  const def = SPRITES[species]
  if (def)
    return (
      <span className={cx('inline-block shrink-0 align-middle', className)} style={{ width: size, height: size }}>
        <Sprite def={def} size={size} mode={mode} rarity={rarity} />
      </span>
    )
  return (
    <span className={cx('inline-block shrink-0 text-center align-middle', className)} style={{ width: size, height: size, fontSize: size * 0.85, lineHeight: `${size}px` }}>
      {speciesOf(species)?.emoji ?? '🐾'}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Eggs: plain or golden. When hatching, cracks appear one by one (`cracks` 1–3,
// the third running round the middle), then `open` splits it along that crack
// and the top flies off (.egg-top-off in styles.css).

const EGG = 'M32 5.5 C 44 5.5, 52.5 23, 52.5 37.5 C 52.5 50, 43.5 58, 32 58 C 20.5 58, 11.5 50, 11.5 37.5 C 11.5 23, 20 5.5, 32 5.5 Z'
/** The crack round the middle the egg splits along. */
const ZIG: [number, number][] = [[9, 35.5], [15.5, 31], [21.5, 35.5], [27.5, 30.5], [33.5, 35.5], [39.5, 30.5], [45.5, 35.5], [51, 31], [56, 35.5]]
const zigPath = `M${ZIG.map(([x, y]) => `${x} ${y}`).join(' L')}`
const above = `0,0 64,0 64,35.5 ${[...ZIG].reverse().map(([x, y]) => `${x},${y}`).join(' ')} 0,35.5`
const below = `0,64 64,64 64,35.5 ${[...ZIG].reverse().map(([x, y]) => `${x},${y}`).join(' ')} 0,35.5`
const CRACKS = ['M37 13 l2.6 4.2 l-2.4 3 l3 3.4', 'M22.6 21 l3.6 2.4 l-1.2 3.8 l3.8 1.4']

const EGG_LOOK: Record<EggKind, { shell: [string, string]; spot: string; crack: string }> = {
  basic: { shell: ['#fffaf0', '#ecdcbe'], spot: '#dcc39a', crack: '#8a6b3d' },
  golden: { shell: ['#fff4b8', '#f0ae18'], spot: '#e39410', crack: '#9a5f00' },
  ocean: { shell: ['#d9f3ff', '#5fb4ec'], spot: '#ffffff', crack: '#1f5f99' },
  woodland: { shell: ['#e6f3cf', '#8fbf63'], spot: '#6e9a45', crack: '#3f5d22' }
}

export function EggArt({ kind = 'basic', size, cracks = 0, open = false, className }: { kind?: EggKind; size: number; cracks?: number; open?: boolean; className?: string }) {
  const u = useId().replace(/:/g, '')
  const look = EGG_LOOK[kind] ?? EGG_LOOK.basic
  const shell = `egg-${u}-shell`
  const top = `egg-${u}-top`
  const bottom = `egg-${u}-bottom`
  const body = (
    <>
      <path d={EGG} fill={`url(#${shell})`} />
      <ellipse cx={22} cy={42} rx={2.4} ry={1.8} fill={look.spot} />
      <ellipse cx={40} cy={47} rx={1.8} ry={1.4} fill={look.spot} />
      <ellipse cx={42} cy={24} rx={2} ry={1.5} fill={look.spot} />
      <ellipse cx={30} cy={50.5} rx={1.4} ry={1.1} fill={look.spot} />
      {kind === 'ocean' && <path d="M14 40 q4.5 -3 9 0 t9 0 t9 0 t9 0 M16 47 q4 -2.6 8 0 t8 0 t8 0 t8 0" stroke="#fff" strokeWidth={1.6} fill="none" opacity={0.75} strokeLinecap="round" />}
      {kind === 'woodland' && <path d="M38 14 c5 1 7 6 4 10 c-4 -1 -6 -5 -4 -10 Z M18 44 c-1 -5 3 -8 7 -7 c0 4 -3 7 -7 7 Z" fill="#5d8a37" opacity={0.85} />}
      <ellipse cx={24} cy={17} rx={3.6} ry={6.4} transform="rotate(24 24 17)" fill="#fff" opacity={0.6} />
      {CRACKS.slice(0, Math.min(cracks, 2)).map((d) => (
        <path key={d} className="egg-crack" d={d} stroke={look.crack} strokeWidth={1.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {cracks >= 3 && <path className="egg-crack egg-crack-long" d={zigPath} stroke={look.crack} strokeWidth={1.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
    </>
  )
  return (
    <span className={cx('inline-block shrink-0 align-middle', className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" className="overflow-visible">
        <defs>
          <linearGradient id={shell} x1="0" y1="0" x2="0.4" y2="1">
            <stop offset="0" stopColor={look.shell[0]} />
            <stop offset="1" stopColor={look.shell[1]} />
          </linearGradient>
          <clipPath id={top} clipPathUnits="userSpaceOnUse">
            <polygon points={above} />
          </clipPath>
          <clipPath id={bottom} clipPathUnits="userSpaceOnUse">
            <polygon points={below} />
          </clipPath>
        </defs>
        <ellipse cx={32} cy={59} rx={14} ry={2.4} fill="#000" opacity={0.12} />
        {open ? (
          <>
            <g className="egg-bottom-fade" clipPath={`url(#${bottom})`}>
              {body}
            </g>
            <g className="egg-top-off" clipPath={`url(#${top})`}>
              {body}
            </g>
          </>
        ) : (
          body
        )}
        {kind === 'golden' && !open && (
          <g className="sprite-sparkles" fill="#ffd54a">
            <path d="M8 14 l1 2.2 l2.2 1 l-2.2 1 l-1 2.2 l-1 -2.2 l-2.2 -1 l2.2 -1 Z" />
            <path d="M56 22 l0.8 1.8 l1.8 0.8 l-1.8 0.8 l-0.8 1.8 l-0.8 -1.8 l-1.8 -0.8 l1.8 -0.8 Z" />
          </g>
        )}
      </svg>
    </span>
  )
}
