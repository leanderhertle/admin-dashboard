import { Server } from 'lucide-react'
import { HIST, useServers } from '@/lib/servers'
import { Big, Tile } from './Tile'

/** Wie „Activity“ im Vorbild: große Zahl links, rechts je Server eine Zeitleiste der letzten Prüfungen. */
export function ServerCard() {
  const { servers, hist, last } = useServers()
  const known = servers.filter((s) => last(s.id))
  const up = known.filter((s) => last(s.id)!.up).length
  const down = known.length - up

  return (
    <Tile title="Server" icon={Server} meta="letzte 12 min">
      <div className="flex h-full gap-4">
        <div className="flex flex-col justify-end">
          <Big unit={`/ ${servers.length}`}>{known.length ? up : '–'}</Big>
          <div className={down ? 'mt-1.5 text-xs text-red-400' : 'mt-1.5 text-xs text-[var(--ink-2)]'}>
            {down ? `${down} nicht erreichbar` : 'alle online'}
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-[5px]">
          {servers.map((s) => {
            const h = hist[s.id] ?? []
            return (
              <div key={s.id} className="flex items-center gap-2">
                <span className="w-24 shrink-0 truncate text-right text-[11px] text-[var(--ink-2)]">{s.name}</span>
                <div className="flex h-2.5 flex-1 gap-[2px]">
                  {Array.from({ length: HIST }, (_, i) => {
                    const r = h[h.length - HIST + i]
                    const bg = !r ? 'rgb(255 255 255 / 0.05)' : r.up ? 'var(--glut)' : '#ef4444'
                    const op = !r ? 1 : r.up ? 0.35 + 0.65 * Math.min(1, 80 / Math.max(r.ms ?? 80, 1)) : 1
                    return <span key={i} className="flex-1 rounded-[2px]" style={{ background: bg, opacity: op }} />
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </Tile>
  )
}
