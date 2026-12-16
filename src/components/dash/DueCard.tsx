import { CalendarClock } from 'lucide-react'
import { useAppState } from '@/lib/state'
import { dueDays, openTasks } from '@/lib/tasks'
import { Big, Tile } from './Tile'

const DAYS = ['M', 'D', 'M', 'D', 'F', 'S', 'S']

/** Wie „Heart“ im Vorbild: fällige Aufgaben dieser Woche als gelbe Blöcke je Wochentag. */
export function DueCard() {
  const { S } = useAppState()
  const open = openTasks(S)
  const today = (new Date().getDay() + 6) % 7 // 0 = Montag
  const perDay = Array.from({ length: 7 }, () => 0)
  let late = 0
  for (const t of open) {
    const d = dueDays(t.due)
    if (d === null) continue
    if (d < 0) late++
    else if (today + d < 7) perDay[today + d]++
  }
  const week = perDay.reduce((a, b) => a + b, 0)
  const rows = Math.max(4, ...perDay)

  return (
    <Tile title="Fällig" icon={CalendarClock} iconColor="#ff6b6b" meta="diese Woche">
      <div className="flex h-full gap-4">
        <div className="flex flex-col justify-end">
          <Big unit="Aufg.">{week}</Big>
          <div className={late ? 'mt-1.5 text-xs text-red-400' : 'mt-1.5 text-xs text-[var(--ink-2)]'}>
            {late ? `● ${late} überfällig` : 'nichts überfällig'}
          </div>
        </div>
        <div className="flex min-w-0 flex-1 items-end justify-end gap-1.5">
          {perDay.map((n, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
              <div className="flex w-full flex-col-reverse gap-[3px]">
                {Array.from({ length: rows }, (_, k) => (
                  <span
                    key={k}
                    className="h-3.5 w-full rounded-[3px]"
                    style={{ background: k < n ? 'var(--glut-2)' : 'rgb(255 255 255 / 0.05)', opacity: i < today ? 0.4 : 1 }}
                  />
                ))}
              </div>
              <span className={i === today ? 'text-[10px] font-medium text-[var(--ink)]' : 'text-[10px] text-[var(--ink-3)]'}>{DAYS[i]}</span>
            </div>
          ))}
        </div>
      </div>
    </Tile>
  )
}
