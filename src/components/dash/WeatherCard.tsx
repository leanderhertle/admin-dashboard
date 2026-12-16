import { CloudSun } from 'lucide-react'
import { useWeather, wxInfo } from '@/lib/weather'
import { Big, smooth, Tile } from './Tile'

/** Wie „Sleep“ im Vorbild: Temperatur groß, zwei weiche Linien (Temperatur, gefühlt) über 24 h. */
export function WeatherCard() {
  const { w, err } = useWeather()
  if (!w) {
    return (
      <Tile title="Wetter" icon={CloudSun} iconColor="var(--glut-2)">
        <p className="text-xs text-[var(--ink-2)]">{err ? 'Wetter gerade nicht erreichbar, neuer Versuch in 1 min.' : 'Wird geladen…'}</p>
      </Tile>
    )
  }
  const cur = wxInfo(w.code, w.day)
  const hs = w.hours
  const all = hs.flatMap((h) => [h.t, h.feel])
  const lo = Math.floor(Math.min(...all)) - 1
  const hi = Math.ceil(Math.max(...all)) + 1
  const W = 220
  const H = 86
  const x = (i: number) => (i / Math.max(hs.length - 1, 1)) * W
  const y = (v: number) => H - ((v - lo) / Math.max(hi - lo, 1)) * H
  const tPath = smooth(hs.map((h, i) => [x(i), y(h.t)]))
  const fPath = smooth(hs.map((h, i) => [x(i), y(h.feel)]))
  const peak = hs.reduce((a, b) => (b.t > a.t ? b : a), hs[0])
  const ticks = [0, 6, 12, 18].filter((i) => i < hs.length)

  return (
    <Tile title="Wetter" icon={CloudSun} iconColor="var(--glut-2)" meta="nächste 24 h">
      <div className="flex h-full gap-4">
        <div className="flex flex-col justify-end">
          <Big unit="°C">{Math.round(w.t)}</Big>
          <div className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--ink-2)]">
            <cur.icon className="size-3.5 text-[var(--glut-2)]" /> {cur.text}, max {Math.round(peak.t)}° um {peak.time}
          </div>
        </div>
        <div className="relative min-w-0 flex-1">
          <svg viewBox={`-4 -6 ${W + 8} ${H + 12}`} preserveAspectRatio="none" className="absolute inset-x-0 top-5 bottom-5 h-[calc(100%-40px)] w-full overflow-visible">
            {[lo + 1, Math.round((lo + hi) / 2), hi - 1].map((v) => (
              <g key={v}>
                <line x1="0" x2={W} y1={y(v)} y2={y(v)} stroke="rgb(255 255 255 / 0.06)" strokeDasharray="2 4" />
              </g>
            ))}
            <path d={fPath} fill="none" stroke="#d9f99d" strokeOpacity="0.75" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <path d={tPath} fill="none" stroke="var(--glut-2)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          </svg>
          {/* Beschriftung als HTML, damit die gestreckte SVG-Fläche die Schrift nicht verzerrt */}
          <div className="absolute inset-x-0 bottom-0 flex justify-between text-[10px] text-[var(--ink-3)]">
            {ticks.map((i) => (
              <span key={i}>{hs[i].time.slice(0, 2)}</span>
            ))}
            <span>{hs[hs.length - 1].time.slice(0, 2)}</span>
          </div>
          <div className="absolute top-0 right-0 flex gap-3 text-[10px] text-[var(--ink-3)]">
            <span className="flex items-center gap-1"><i className="h-0.5 w-3 rounded bg-[var(--glut-2)]" />Temp.</span>
            <span className="flex items-center gap-1"><i className="h-0.5 w-3 rounded bg-lime-200/75" />gefühlt</span>
          </div>
        </div>
      </div>
    </Tile>
  )
}
