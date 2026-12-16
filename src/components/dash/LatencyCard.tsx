import { Activity } from 'lucide-react'
import { HIST, useServers } from '@/lib/servers'

/** Breite Kachel unten rechts (Platz von „Focus Activity“): Antwortzeiten aller Server als Wellenform. */
export function LatencyCard() {
  const { servers, hist, last } = useServers()
  const rounds = Math.max(0, ...servers.map((s) => hist[s.id]?.length ?? 0))
  // je Prüfrunde alle Server nacheinander -> viele dünne Balken wie eine Tonspur
  const bars: { v: number; down: boolean; latest: boolean; empty?: boolean }[] = []
  // feste Anzahl Plätze (12 min), noch nicht gemessene links als kleine Punkte -> gleichmäßig feine Spur
  for (let k = 0; k < (HIST - rounds) * servers.length; k++) bars.push({ v: 0, down: false, latest: false, empty: true })
  for (let r = 0; r < rounds; r++) {
    for (const s of servers) {
      const h = hist[s.id] ?? []
      const x = h[h.length - rounds + r]
      if (x) bars.push({ v: x.ms ?? 0, down: !x.up, latest: r === rounds - 1 })
    }
  }
  const ups = servers.map((s) => ({ s, r: last(s.id) })).filter((x) => x.r?.up)
  const avg = ups.length ? Math.round(ups.reduce((a, x) => a + (x.r!.ms ?? 0), 0) / ups.length) : null
  const fast = ups.reduce<(typeof ups)[0] | null>((a, x) => (!a || (x.r!.ms ?? 0) < (a.r!.ms ?? 0) ? x : a), null)
  const slow = ups.reduce<(typeof ups)[0] | null>((a, x) => (!a || (x.r!.ms ?? 0) > (a.r!.ms ?? 0) ? x : a), null)
  // Höhe logarithmisch, sonst drückt ein langsamer Server (NAS ~1,5 s) alle anderen platt
  const lg = (v: number) => Math.log10(Math.max(v, 5))
  const top = Math.max(lg(50), ...bars.filter((b) => !b.empty).map((b) => lg(b.v)))

  return (
    <section className="tile flex min-h-0 flex-col p-5">
      <header className="flex items-start">
        <span className="flex items-center gap-2 text-sm text-[var(--ink)]">
          <Activity className="size-4 text-[var(--glut)]" /> Antwortzeiten
        </span>
        <div className="ml-auto text-right">
          <div className="text-[34px] leading-none font-medium text-[var(--glut)] tabular-nums">
            {avg ?? '–'}
            <span className="ml-1 text-base font-normal text-[var(--ink-2)]">ms</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--ink-2)]">Durchschnitt jetzt</div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 items-center gap-[2px] py-3">
        {rounds === 0 ? (
          <span className="mx-auto text-xs text-[var(--ink-3)]">erste Messung läuft…</span>
        ) : (
          bars.map((b, i) => (
            <span
              key={i}
              className="min-w-[1px] flex-1 rounded-full"
              style={{
                height: b.empty ? '3px' : b.down ? '100%' : `${Math.max(6, (lg(b.v) / top) * 100)}%`,
                background: b.empty ? 'rgb(255 255 255 / 0.08)' : b.down ? '#ef4444' : b.latest ? 'var(--glut)' : 'rgb(244 238 230 / 0.28)',
              }}
            />
          ))
        )}
      </div>

      <footer className="flex justify-between text-[11px] text-[var(--ink-3)]">
        <div>
          schnellster
          <div className="mt-0.5 text-base text-[var(--ink)]">{fast ? `${fast.s.name} · ${fast.r!.ms} ms` : '–'}</div>
        </div>
        <div className="text-right">
          langsamster
          <div className="mt-0.5 text-base text-[var(--ink)]">{slow ? `${slow.s.name} · ${slow.r!.ms} ms` : '–'}</div>
        </div>
      </footer>
    </section>
  )
}
