import { useCallback, useEffect, useState } from 'react'
import { HardDrive, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import { call } from '@/lib/api'
import { useAppState } from '@/lib/state'
import { cn } from '@/lib/utils'

type D = { name: string; path: string; remote: boolean; ok: boolean; error?: string; total?: number; used?: number; free?: number; pct?: number }
const fB = (b = 0) => (b >= 1e12 ? (b / 1e12).toFixed(1) + ' TB' : b >= 1e9 ? Math.round(b / 1e9) + ' GB' : Math.round(b / 1e6) + ' MB')
const col = (v: number) => (v < 80 ? 'var(--glut-2)' : v < 90 ? '#fbbf24' : '#ef4444')

/** Netzlaufwerke und Laufwerke: Belegung je Laufwerk als Balken. Festlegen über „Name | Pfad“ je Zeile (S.dsk). */
export function DrivesCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const dsk = (S?.dsk as string | undefined) ?? ''
  const [items, setItems] = useState<D[] | null>(null)
  const [err, setErr] = useState('')
  const [ed, setEd] = useState<string | null>(null)

  const load = useCallback(async () => {
    const targets = dsk.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0]).map(([n, p]) => ({ n: p ? n : '', p: p || n }))
    const r = await call<{ ok: boolean; items?: D[]; error?: string }>('diskstats', targets)
    if (r?.ok) { setItems(r.items ?? []); setErr('') } else setErr(r?.error ?? 'Fehler')
  }, [dsk])

  useEffect(() => {
    if (!S) return
    void load()
    const id = setInterval(() => void load(), 6e4)
    return () => clearInterval(id)
  }, [!!S, load]) // eslint-disable-line react-hooks/exhaustive-deps

  const on = (items ?? []).filter((d) => d.ok && d.total)
  const T = on.reduce((a, d) => a + (d.total ?? 0), 0)
  const U = on.reduce((a, d) => a + (d.used ?? 0), 0)
  const full = on.filter((d) => (d.pct ?? 0) >= 99.5).length

  return (
    <section className={cn('tile flex min-h-0 flex-col p-5', className)}>
      <header className="mb-3 flex items-center gap-2">
        <span className="flex items-center gap-2 text-sm text-[var(--ink)]">
          <HardDrive className="size-4 text-[var(--glut)]" /> Speicher
        </span>
        <button aria-label="Netzlaufwerke und Laufwerke festlegen" title="Netzlaufwerke und Laufwerke festlegen" onClick={() => setEd(dsk)} className="gloss ml-2 grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
          <Settings2 className="size-3.5" />
        </button>
        <div className="ml-auto text-right">
          <div className="text-[34px] leading-none font-medium text-[var(--glut)] tabular-nums">
            {T ? Math.round((U / T) * 100) : '–'}<span className="ml-1 text-base font-normal text-[var(--ink-2)]">%</span>
          </div>
          <div className={cn('mt-1 text-[11px]', full ? 'text-red-400' : 'text-[var(--ink-2)]')}>{full ? `${full} voll` : T ? `${fB(T - U)} frei` : 'belegt'}</div>
        </div>
      </header>
      {err ? (
        <p className="py-4 text-center text-xs text-[var(--ink-3)]">{err}</p>
      ) : (
        <ScrollArea className="min-h-0 flex-1 pr-2">
          {(items ?? []).map((d) => (
            <div key={d.path} className="py-1.5 text-xs" title={d.path}>
              <div className="flex items-baseline gap-2">
                <span className="truncate text-[var(--ink)]">{d.name}</span>
                <span className="ml-auto shrink-0 text-[var(--ink-3)]">
                  {d.ok ? <><b className="font-medium" style={{ color: col(d.pct ?? 0) }}>{Math.round(d.pct ?? 0)} %</b> · {fB(d.free)} frei / {fB(d.total)}</> : d.error || 'nicht erreichbar'}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                {d.ok && <div className="h-full rounded-full" style={{ width: `${d.pct}%`, background: col(d.pct ?? 0) }} />}
              </div>
            </div>
          ))}
          {items && !items.length && <p className="py-4 text-center text-xs text-[var(--ink-3)]">Keine Laufwerke gefunden.</p>}
        </ScrollArea>
      )}

      <Dialog open={ed !== null} onOpenChange={(o) => !o && setEd(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Netzlaufwerke und Laufwerke</DialogTitle>
            <DialogDescription>Je Zeile: Name | Pfad, z. B. „Fileserver | \\fs01\d$“ oder „Daten | P:“. Leer = alle Laufwerke dieses PCs.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="dsk">Laufwerke</Label>
            <Textarea id="dsk" rows={6} className="font-mono text-xs" value={ed ?? ''} onChange={(e) => setEd(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEd(null)}>Abbrechen</Button>
            <Button onClick={() => { update((s) => ({ ...s, dsk: (ed ?? '').trim() })); setEd(null); setItems(null) }}>Speichern</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
