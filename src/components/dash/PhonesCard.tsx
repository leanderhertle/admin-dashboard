import { useState } from 'react'
import { Pencil, Phone as PhoneIcon, Plus, Search, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useAppState, type Phone } from '@/lib/state'
import { uid } from '@/lib/tasks'
import { cn } from '@/lib/utils'

const FIELDS: [keyof Phone, string][] = [['name', 'Name'], ['abt', 'Abteilung'], ['ext', 'Durchwahl'], ['mob', 'Mobil'], ['mail', 'E-Mail']]

export async function copyTxt(t: string, msg?: string) {
  try {
    await navigator.clipboard.writeText(t)
  } catch {
    const a = document.createElement('textarea')
    a.value = t
    a.style.cssText = 'position:fixed;opacity:0'
    document.body.appendChild(a)
    a.select()
    document.execCommand('copy')
    a.remove()
  }
  toast(msg ?? `📋 „${t}“ kopiert`)
}

/** Telefonliste: Suche über alle Felder, Klick auf einen Wert kopiert ihn. */
export function PhonesCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const [q, setQ] = useState('')
  const [ed, setEd] = useState<Phone | null>(null)
  const all = S?.phones ?? []
  const list = all
    .filter((p) => [p.name, p.abt, p.ext, p.mob, p.mail].join(' ').toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name))

  const save = () => {
    if (!ed || !ed.name.trim()) return
    update((s) => {
      const L = s.phones ?? []
      return { ...s, phones: L.some((p) => p.id === ed.id) ? L.map((p) => (p.id === ed.id ? ed : p)) : [...L, ed] }
    })
    setEd(null)
  }
  const del = (id: string) => update((s) => ({ ...s, phones: (s.phones ?? []).filter((p) => p.id !== id) }))
  const Val = ({ v, className: c }: { v?: string; className?: string }) =>
    v ? (
      <button title="Klick = kopieren" onClick={() => void copyTxt(v)} className={cn('truncate text-left hover:text-[var(--glut)]', c)}>
        {v}
      </button>
    ) : null

  return (
    <section className={cn('tile flex min-h-0 flex-col p-5', className)}>
      <header className="mb-3 flex items-center gap-2">
        <span className="flex items-center gap-2 text-sm text-[var(--ink)]">
          <PhoneIcon className="size-4 text-[var(--glut)]" /> Telefonliste
        </span>
        <button aria-label="Kontakt hinzufügen" title="Kontakt hinzufügen" onClick={() => setEd({ id: uid(), name: '', abt: '', ext: '', mob: '', mail: '' })} className="gloss ml-2 grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
          <Plus className="size-4" />
        </button>
        <div className="relative ml-auto w-56">
          <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
          <Input
            placeholder="Name, Abteilung oder Durchwahl"
            className="h-8 rounded-full pl-8 text-xs"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && q && (e.preventDefault(), setQ(''))}
          />
          {q && (
            <button aria-label="Suche leeren" onClick={() => setQ('')} className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--ink-3)] hover:text-[var(--ink)]">
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </header>
      <ScrollArea className="min-h-0 flex-1 pr-2">
        {!list.length && <p className="py-6 text-center text-xs text-[var(--ink-3)]">{all.length ? 'Kein Treffer.' : 'Noch keine Kontakte.'}</p>}
        <ul>
          {list.map((p) => (
            <li key={p.id} className="group grid grid-cols-[minmax(0,1.3fr)_auto_minmax(0,1.4fr)_auto] items-center gap-3 border-b border-white/[0.05] py-2 text-sm">
              <div className="min-w-0">
                <Val v={p.name} className="block font-medium text-[var(--ink)]" />
                <div className="truncate text-[11px] text-[var(--ink-3)]">{p.abt}</div>
              </div>
              <Val v={p.ext} className="text-lg font-medium text-[var(--ink)] tabular-nums" />
              <div className="flex min-w-0 flex-col items-end text-[11px] text-[var(--ink-2)]">
                <Val v={p.mob} className="max-w-full" />
                <Val v={p.mail} className="max-w-full" />
              </div>
              <span className="flex opacity-0 group-hover:opacity-100">
                <button aria-label="Bearbeiten" onClick={() => setEd({ ...p })} className="grid size-6 place-items-center rounded-md text-[var(--ink-3)] hover:text-[var(--ink)]">
                  <Pencil className="size-3.5" />
                </button>
                <button aria-label="Löschen" onClick={() => del(p.id)} className="grid size-6 place-items-center rounded-md text-[var(--ink-3)] hover:text-red-400">
                  <Trash2 className="size-3.5" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      </ScrollArea>

      <Dialog open={!!ed} onOpenChange={(o) => !o && setEd(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Kontakt</DialogTitle>
            <DialogDescription>Erscheint in der Telefonliste.</DialogDescription>
          </DialogHeader>
          {ed && (
            <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), save())}>
              {FIELDS.map(([k, l], i) => (
                <div key={k} className="grid gap-1.5">
                  <Label htmlFor={'p-' + k}>{l}</Label>
                  <Input id={'p-' + k} autoFocus={i === 0} value={(ed[k] as string) ?? ''} onChange={(e) => setEd({ ...ed, [k]: e.target.value })} />
                </div>
              ))}
              <DialogFooter>
                <Button type="button" variant="secondary" onClick={() => setEd(null)}>Abbrechen</Button>
                <Button type="submit" disabled={!ed.name.trim()}>Speichern</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
