import { useCallback, useEffect, useState } from 'react'
import { Printer, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { call } from '@/lib/api'
import { useAppState } from '@/lib/state'
import { cn } from '@/lib/utils'

type P = { name: string; offline: boolean; toner: boolean; note: string }
const st = (p: P) => (p.offline ? 'off' : p.toner ? 'tn' : 'ok')
const LBL = { off: 'offline', tn: 'kein Toner', ok: 'bereit' } as const
const DOT = { off: 'bg-red-500', tn: 'bg-amber-400', ok: 'bg-emerald-400' } as const

/** Drucker: Zusammenfassung als Balken, darunter nur Probleme; Klick zeigt alle. Abfrage alle 2 min (wie früher). */
export function PrintersCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const cfg = (S?.pr as { host?: string; hide?: string } | undefined) ?? {}
  const [list, setList] = useState<P[] | null>(null)
  const [err, setErr] = useState('')
  const [all, setAll] = useState(false)
  const [ed, setEd] = useState<{ host: string; hide: string } | null>(null)

  const load = useCallback(async () => {
    const r = await call<{ ok: boolean; items?: P[]; error?: string }>('printers', cfg.host ?? '', cfg.hide ?? '')
    if (r?.ok) { setList(r.items ?? []); setErr('') } else { setList([]); setErr('Druckerstatus nicht abrufbar.') }
  }, [cfg.host, cfg.hide])

  useEffect(() => {
    if (!S) return
    void load()
    const id = setInterval(() => void load(), 12e4)
    return () => clearInterval(id)
  }, [!!S, load]) // eslint-disable-line react-hooks/exhaustive-deps

  const L = list ?? []
  const n = { off: L.filter((p) => st(p) === 'off').length, tn: L.filter((p) => st(p) === 'tn').length, ok: L.filter((p) => st(p) === 'ok').length }
  const probs = L.filter((p) => st(p) !== 'ok' || p.note)
  const sorted = [...L].sort((a, b) => ({ off: 0, tn: 1, ok: 2 })[st(a)] - ({ off: 0, tn: 1, ok: 2 })[st(b)] || a.name.localeCompare(b.name))

  return (
    <section className={cn('tile flex min-h-0 flex-col p-5', className)}>
      <header className="mb-3 flex items-center gap-2">
        <span className="flex items-center gap-2 text-sm text-[var(--ink)]">
          <Printer className="size-4 text-[var(--glut)]" /> Drucker
        </span>
        <button aria-label="Druckserver und Filter" title="Druckserver und Filter" onClick={() => setEd({ host: cfg.host ?? '', hide: cfg.hide ?? '' })} className="gloss ml-2 grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
          <Settings2 className="size-3.5" />
        </button>
        <button onClick={() => L.length && setAll(true)} className="ml-auto text-right" title="Klick: alle Drucker einzeln">
          <div className="text-[34px] leading-none font-medium text-[var(--glut)] tabular-nums">
            {list ? n.ok : '–'}<span className="ml-1 text-base font-normal text-[var(--ink-2)]">/ {L.length}</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--ink-2)]">bereit</div>
        </button>
      </header>
      {err ? (
        <p className="py-4 text-center text-xs text-[var(--ink-3)]">{err}</p>
      ) : (
        <>
          <div className="flex h-2.5 gap-[3px] overflow-hidden rounded-full">
            {(['ok', 'tn', 'off'] as const).map((k) => n[k] > 0 && <span key={k} className={cn(DOT[k], k === 'ok' && 'opacity-60')} style={{ flex: n[k] }} />)}
            {!L.length && <span className="flex-1 bg-white/5" />}
          </div>
          <div className="mt-2 flex gap-4 text-[11px] text-[var(--ink-2)]">
            {(['ok', 'tn', 'off'] as const).map((k) => (
              <span key={k} className="flex items-center gap-1.5"><span className={cn('size-2 rounded-full', DOT[k])} />{n[k]} {LBL[k]}</span>
            ))}
          </div>
          <ScrollArea className="mt-2 min-h-0 flex-1">
            {probs.map((p) => (
              <div key={p.name} className="flex items-center gap-2 py-1 text-xs">
                <span className={cn('size-2 shrink-0 rounded-full', DOT[st(p)])} />
                <span className="truncate text-[var(--ink)]">{p.name}</span>
                <span className="ml-auto shrink-0 text-[var(--ink-3)]">{st(p) === 'ok' ? p.note : LBL[st(p)]}</span>
              </div>
            ))}
          </ScrollArea>
        </>
      )}

      <Dialog open={all} onOpenChange={setAll}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Drucker – alle ({L.length})</DialogTitle>
            <DialogDescription>{cfg.host ? 'Druckserver ' + cfg.host : 'Drucker dieses PCs'}</DialogDescription>
          </DialogHeader>
          <ul className="max-h-[60vh] overflow-y-auto">
            {sorted.map((p) => (
              <li key={p.name} className="flex items-center gap-3 border-b border-white/[0.06] py-2 text-sm">
                <span className={cn('size-2.5 shrink-0 rounded-full', DOT[st(p)])} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className={cn('text-xs', p.note && st(p) === 'ok' ? 'text-amber-400' : 'text-muted-foreground')}>{p.note && st(p) === 'ok' ? p.note : LBL[st(p)]}</span>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <Dialog open={!!ed} onOpenChange={(o) => !o && setEd(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Drucker</DialogTitle>
            <DialogDescription>Status kommt per WMI vom Druckserver oder von diesem PC.</DialogDescription>
          </DialogHeader>
          {ed && (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                update((s) => ({ ...s, pr: { host: ed.host.trim().replace(/^\\+/, ''), hide: ed.hide.trim() } }))
                setEd(null)
                setList(null)
              }}
            >
              <div className="grid gap-1.5">
                <Label htmlFor="pr-h">Druckserver (Hostname, leer = dieser PC)</Label>
                <Input id="pr-h" autoFocus value={ed.host} onChange={(e) => setEd({ ...ed, host: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="pr-x">Drucker ausblenden (Namensteile, mit Komma getrennt)</Label>
                <Input id="pr-x" value={ed.hide} onChange={(e) => setEd({ ...ed, hide: e.target.value })} />
              </div>
              <DialogFooter>
                <Button type="button" variant="secondary" onClick={() => setEd(null)}>Abbrechen</Button>
                <Button type="submit">Speichern</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
