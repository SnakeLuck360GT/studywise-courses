import { useMemo } from 'react'
import { encode } from 'uqr'

/** A QR code, dark on white whatever the theme (phones read it either way round, but not all of them). size: any CSS length (a number is pixels). */
export function Qr({ text, size, label, className }: { text: string; size: number | string; label: string; className?: string }) {
  const { path, n } = useMemo(() => {
    const { data } = encode(text, { ecc: typeof size === 'string' ? 'L' : 'M', border: 2 })
    return { n: data.length, path: data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('') }
  }, [text, size])
  return (
    <svg viewBox={`0 0 ${n} ${n}`} style={{ width: size, height: size }} role="img" aria-label={label} shapeRendering="crispEdges" className={className ?? 'rounded-lg'}>
      <rect width={n} height={n} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}
