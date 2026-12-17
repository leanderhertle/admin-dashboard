import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useServers } from '@/lib/servers'
import { useAppState, type Server } from '@/lib/state'
import { uid } from '@/lib/tasks'
import { cn } from '@/lib/utils'

/** Alle Server (offline zuerst) mit Antwortzeit; anlegen, bearbeiten, löschen. Felder wie im alten Dashboard (SF). */
export function ServerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { update } = useAppState()
  const { servers, last } = useServers()
  const [ed, setEd] = useState<Server | null>(null)
  const o = (id: string) => { const l = last(id); return l ? (l.up ? 2 : 0) : 1 }
  const L = [...servers].sort((a, b) => o(a.id) - o(b.id) || a.name.localeCompare(b.name))

  const save = () => {
    if (!ed || !ed.name.trim() || !ed.host.trim()) return
    const v = { ...ed, name: ed.name.trim(), host: ed.host.trim(), port: ed.port ? +ed.port || '' : '' }
    update((s) => {
      const A = s.servers ?? []
      return { ...s, servers: A.some((x) => x.id === v.id) ? A.map((x) => (x.id === v.id ? v : x)) : [...A, v] }
    })
    setEd(null)
  }

  return (
    <>
      <Dialog open={open && !ed} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Server – alle ({L.length})</DialogTitle>
            <DialogDescription>Geprüft wird alle 30 Sekunden per Ping oder, mit Port, per TCP-Verbindung.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-[60vh] overflow-y-auto">
            {L.map((s) => {
              const l = last(s.id)
              return (
                <li key={s.id} className="group flex items-center gap-3 border-b border-white/[0.06] py-2 text-sm">
                  <span className={cn('size-2.5 shrink-0 rounded-full', !l ? 'bg-white/20' : l.up ? 'bg-emerald-400' : 'bg-red-500')} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{s.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{s.role}</div>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    {s.host}{s.port ? ':' + s.port : ''}
                    <div>{l ? (l.up ? `${l.ms} ms` : 'offline') : '…'}</div>
                  </div>
                  <Button variant="ghost" size="icon" aria-label="Bearbeiten" onClick={() => setEd({ ...s, port: s.port ?? '', role: s.role ?? '' })}>
                    <Pencil />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label="Löschen" onClick={() => update((x) => ({ ...x, servers: (x.servers ?? []).filter((y) => y.id !== s.id) }))}>
                    <Trash2 />
                  </Button>
                </li>
              )
            })}
            {!L.length && <p className="py-4 text-center text-sm text-muted-foreground">Noch keine Server.</p>}
          </ul>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEd({ id: uid(), name: '', host: '', port: '', role: '' })}>
              <Plus /> Server hinzufügen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!ed} onOpenChange={(x) => !x && setEd(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Server</DialogTitle>
            <DialogDescription>Ohne Port wird gepingt.</DialogDescription>
          </DialogHeader>
          {ed && (
            <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), save())}>
              {([['name', 'Name'], ['host', 'Host oder IP'], ['port', 'Port (leer = Ping)'], ['role', 'Was macht der Server?']] as const).map(([k, l], i) => (
                <div key={k} className="grid gap-1.5">
                  <Label htmlFor={'s-' + k}>{l}</Label>
                  <Input id={'s-' + k} autoFocus={i === 0} type={k === 'port' ? 'number' : 'text'} min={1} max={65535} value={String(ed[k] ?? '')} onChange={(e) => setEd({ ...ed, [k]: e.target.value })} />
                </div>
              ))}
              <DialogFooter>
                <Button type="button" variant="secondary" onClick={() => setEd(null)}>Abbrechen</Button>
                <Button type="submit" disabled={!ed.name.trim() || !ed.host.trim()}>Speichern</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
