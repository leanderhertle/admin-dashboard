import { useEffect, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { BUSY, monday, useOutlook, type CalEvent } from '@/lib/outlook'
import { fgOf } from '@/lib/tasks'
import { cn } from '@/lib/utils'

const tm = (s: string) => new Date(s).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
const kw = (d: Date) => {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const n = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - n)
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return Math.ceil(((+t - +y) / 864e5 + 1) / 7)
}

/** Outlook-Wochenkalender: sieben Spalten, ganztägige Termine oben, Klick öffnet in Outlook. */
export function CalendarCard({ className }: { className?: string }) {
  const ol = useOutlook()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 6e4)
    return () => clearInterval(id)
  }, [])
  const m = monday(ol.weekOff)
  const days = Array.from({ length: 7 }, (_, i) => new Date(m.getFullYear(), m.getMonth(), m.getDate() + i))
  const td = new Date(now).setHours(0, 0, 0, 0)
  const by: CalEvent[][] = days.map(() => [])
  for (const x of ol.events) {
    const s0 = new Date(x.start).setHours(0, 0, 0, 0)
    let e = new Date(x.end || x.start).getTime()
    if (x.allday || e === new Date(e).setHours(0, 0, 0, 0)) e -= 1
    const e0 = Math.max(s0, new Date(e).setHours(0, 0, 0, 0))
    days.forEach((d, i) => { if (+d >= s0 && +d <= e0) by[i].push(x) })
  }
  by.forEach((a) => a.sort((p, q) => Number(q.allday) - Number(p.allday) || +new Date(p.start) - +new Date(q.start)))
  const range = `${days[0].toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}–${days[6].toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}`

  return (
    <section className={cn('tile flex min-h-0 flex-col p-5', className)}>
      <header className="mb-3 flex items-center gap-2">
        <span className="flex items-center gap-2 text-sm text-[var(--ink)]">
          <CalendarDays className="size-4 text-[var(--glut)]" /> Kalender
        </span>
        <span className="ml-2 text-xs text-[var(--ink-2)]" title={ol.calName ? 'Kalender: ' + ol.calName : ''}>
          KW {kw(m)} · {range}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <button aria-label="Vorige Woche" onClick={() => ol.setWeekOff(ol.weekOff - 1)} className="gloss grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
            <ChevronLeft className="size-4" />
          </button>
          <button onClick={() => ol.setWeekOff(0)} disabled={!ol.weekOff} className="gloss h-8 rounded-full px-3 text-xs text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-50">
            Heute
          </button>
          <button aria-label="Nächste Woche" onClick={() => ol.setWeekOff(ol.weekOff + 1)} className="gloss grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
            <ChevronRight className="size-4" />
          </button>
        </div>
      </header>

      {!ol.app ? (
        <p className="py-6 text-center text-xs text-[var(--ink-3)]">Outlook gibt es nur in der installierten App.</p>
      ) : ol.calErr ? (
        <p className="py-6 text-center text-xs text-red-400">Kalender: {ol.calErr}</p>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-7 gap-2">
          {days.map((d, i) => {
            const today = +d === td
            return (
              <div key={i} className={cn('flex min-h-0 flex-col gap-1 rounded-xl p-1.5', today ? 'bg-[var(--glut)]/[0.08] ring-1 ring-[var(--glut)]/40' : 'bg-white/[0.025]', +d < td && 'opacity-55')}>
                <div className="flex items-baseline justify-between px-1 pb-1 text-[11px] text-[var(--ink-2)]">
                  <span>{d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '')}</span>
                  <b className={cn('text-base font-medium', today ? 'text-[var(--glut)]' : 'text-[var(--ink)]')}>{d.getDate()}</b>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto [scrollbar-width:thin]">
                  {by[i].map((x) => {
                    const c = x.color || '#ffb547'
                    const run = !x.allday && new Date(x.start) <= now && new Date(x.end) > now
                    return (
                      <button
                        key={x.id + x.start}
                        onClick={() => void ol.open(x.id, x.sid, x.rec ? x.start : '')}
                        title={`${x.subject}${x.location ? ' · ' + x.location : ''}\n${x.allday ? 'ganztägig' : tm(x.start) + '–' + tm(x.end)} · ${BUSY[x.busy] ?? ''}${x.cal ? ' · ' + x.cal : ''}\nKlick = in Outlook öffnen`}
                        className={cn(
                          'shrink-0 rounded-md px-1.5 py-1 text-left text-[11px] leading-tight',
                          x.allday ? 'font-medium' : 'border-l-2 bg-white/[0.05] text-[var(--ink)]',
                          x.busy === 0 && 'opacity-60',
                          run && 'ring-1 ring-[var(--glut)]',
                        )}
                        style={x.allday ? { background: c, color: fgOf(c) } : { borderColor: c }}
                      >
                        {!x.allday && <span className="block text-[10px] text-[var(--ink-3)] tabular-nums">{tm(x.start)}</span>}
                        <span className="line-clamp-2">{x.subject}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
