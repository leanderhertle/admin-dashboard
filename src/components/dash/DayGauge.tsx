import { useEffect, useState } from 'react'
import { Coffee, Moon, Sun, Sunrise } from 'lucide-react'
import { smooth } from './Tile'
import { useAppState } from '@/lib/state'

// Arbeitszeit aus den Einstellungen (S.wz), Standard 07:30–16:30
const toH = (s: string | undefined, d: number) => (s && /^\d{1,2}:\d{2}$/.test(s) ? +s.split(':')[0] + +s.split(':')[1] / 60 : d)

const fmt = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`

/** Wie die „Speed“-Kachel im Vorbild: Tacho mit Strichen, zeigt wie weit der Arbeitstag ist. */
export function DayGauge() {
  const { S } = useAppState()
  const wz = S?.wz as { a?: string; b?: string } | undefined
  const START = toH(wz?.a, 7.5)
  const END = Math.max(START + 0.5, toH(wz?.b, 16.5))
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(id)
  }, [])
  const h = now.getHours() + now.getMinutes() / 60
  const pct = Math.max(0, Math.min(1, (h - START) / (END - START)))
  const left = Math.max(0, END - h)
  const N = 56
  const A0 = -130
  const A1 = 130
  const R = 92
  const ang = A0 + (A1 - A0) * pct
  const phase = h < START ? 'vor Dienstbeginn' : h >= END ? 'Feierabend 🎉' : `noch ${Math.floor(left)} h ${Math.round((left % 1) * 60)} min`
  const steps = [
    { i: Sunrise, t: fmt(START), on: h >= START },
    { i: Coffee, t: '12:00', on: h >= 12 },
    { i: Sun, t: '14:00', on: h >= 14 },
    { i: Moon, t: fmt(END), on: h >= END },
  ]
  const wave = (amp: number, ph: number) =>
    smooth(Array.from({ length: 9 }, (_, i) => [i * 20, 14 + Math.sin(i * 0.9 + ph) * amp] as [number, number]))

  return (
    <section className="tile flex min-h-0 flex-col overflow-hidden p-5">
      <div className="flex justify-center gap-2">
        {steps.map((s) => (
          <span
            key={s.t}
            title={s.t}
            className={s.on ? 'grid size-9 place-items-center rounded-full bg-[var(--glut)]/90 text-[#1a0d03]' : 'gloss grid size-9 place-items-center rounded-full text-[var(--ink-2)]'}
          >
            <s.i className="size-4" />
          </span>
        ))}
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        <svg viewBox="-110 -110 220 190" className="h-full max-h-[260px] w-full">
          {Array.from({ length: N + 1 }, (_, i) => {
            const a = ((A0 + ((A1 - A0) * i) / N - 90) * Math.PI) / 180
            const big = i % 7 === 0
            const r1 = R - (big ? 16 : 11)
            const on = i / N <= pct
            return (
              <line
                key={i}
                x1={Math.cos(a) * r1}
                y1={Math.sin(a) * r1}
                x2={Math.cos(a) * R}
                y2={Math.sin(a) * R}
                stroke={on ? 'var(--ink)' : 'rgb(255 255 255 / 0.16)'}
                strokeWidth={big ? 2.4 : 1.6}
                strokeLinecap="round"
              />
            )
          })}
          <g transform={`rotate(${ang})`}>
            <path d={`M0,${-R + 22} l-5,12 l10,0 z`} fill="var(--glut)" />
          </g>
          <text x="0" y="-62" textAnchor="middle" fontSize="10" fill="var(--ink-2)">Arbeitstag</text>
          <text x="0" y="6" textAnchor="middle" fontSize="40" fontWeight="500" fill="var(--ink)">
            {Math.round(pct * 100)}%
          </text>
          <g transform="translate(-56,22) scale(0.7)">
            <path d={wave(7, 0)} fill="none" stroke="var(--glut)" strokeWidth="1.6" opacity="0.9" />
            <path d={wave(5, 1.8)} fill="none" stroke="var(--glut-2)" strokeWidth="1.4" opacity="0.7" />
            <path d={wave(4, 3.4)} fill="none" stroke="#f9a8d4" strokeWidth="1.2" opacity="0.45" />
          </g>
        </svg>
      </div>

      <div className="text-center">
        <div className="text-[17px] font-medium">{phase}</div>
        <div className="mt-1 text-[11px] text-[var(--ink-2)]">
          Arbeitszeit {fmt(START)} – {fmt(END)}
        </div>
      </div>
    </section>
  )
}
