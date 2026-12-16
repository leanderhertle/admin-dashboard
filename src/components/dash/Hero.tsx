import { useEffect, useState } from 'react'
import { ArrowDownToLine, CalendarDays, Sunrise, Sunset } from 'lucide-react'
import { useUpdate } from '@/lib/update'
import { useWeather, wxInfo } from '@/lib/weather'

const greet = (h: number) => (h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 14 ? 'Mahlzeit' : h < 18 ? 'Guten Tag' : 'Guten Abend')

/** Kopfbereich: Gruß und große, dünne Uhr in der Mitte, rechts Datum und Wetter als Pillen. */
export function Hero({ version }: { version: string }) {
  const [now, setNow] = useState(() => new Date())
  const { w } = useWeather()
  const upd = useUpdate()
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  const cur = w ? wxInfo(w.code, w.day) : null

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-end gap-2 text-xs text-[var(--ink-2)]">
        {upd.info?.newer && (
          <button onClick={() => upd.setOpen(true)} className="flex items-center gap-2 rounded-full bg-[var(--glut)] px-3.5 py-2 font-medium text-[#1a0d03]">
            <ArrowDownToLine className="size-4" /> Update {upd.info.latest}
          </button>
        )}
        {w && cur && (
          <span className="gloss flex items-center gap-2 rounded-full px-3.5 py-2">
            <cur.icon className="size-4 text-[var(--glut-2)]" />
            <span className="text-[var(--ink)]">{Math.round(w.t)}°</span> {cur.text}
            <span className="mx-1 text-[var(--ink-3)]">|</span>
            <Sunrise className="size-3.5" /> {w.rise}
            <Sunset className="ml-1 size-3.5" /> {w.set}
          </span>
        )}
        <span className="gloss flex items-center gap-2 rounded-full px-3.5 py-2">
          <CalendarDays className="size-4" />
          <span className="text-[var(--ink)]">{now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        </span>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center pb-4 [text-shadow:0_2px_24px_rgb(0_0_0/0.75),0_1px_3px_rgb(0_0_0/0.6)]">
        <div className="text-xl font-medium text-[var(--ink)]">{greet(now.getHours())} 👋</div>
        <div className="mt-1 text-[clamp(72px,9vw,150px)] leading-none font-extralight tracking-tight text-[var(--ink)]/90 tabular-nums">
          {hh}
          <span className="text-[var(--ink-3)]">:</span>
          {mm}
        </div>
        <div className="mt-2 text-xs text-[var(--ink-3)]">Admin Dashboard · React {version}</div>
      </div>
    </div>
  )
}
