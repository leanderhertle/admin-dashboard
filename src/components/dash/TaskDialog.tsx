import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Archive, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, Textarea } from '@/components/ui/textarea'
import { useAppState, type Task } from '@/lib/state'
import { autoRems, COL, colorOf, CUSTOM, freeColor, lt, RMO, rmOf, uid, type Rm } from '@/lib/tasks'

// Aufgabe anlegen/bearbeiten und Archiv – Felder wie im alten Dashboard (TF in dashboard.html)

type Ui = { edit: (id?: string) => void; archive: () => void }
const TaskUi = createContext<Ui>({ edit: () => {}, archive: () => {} })
export const useTaskUi = () => useContext(TaskUi)

type Form = { title: string; text: string; items: string; dueD: string; dueT: string; rm: Rm; color: string; cc: string; rems: string[] }

const empty = (): Form => ({ title: '', text: '', items: '', dueD: '', dueT: '', rm: 'automatisch', color: 'Violett', cc: '#8b7bff', rems: [] })

export function TaskUiProvider({ children }: { children: ReactNode }) {
  const { S, update } = useAppState()
  const [editId, setEditId] = useState<string | null>(null) // '' = neue Aufgabe
  const [arcOpen, setArcOpen] = useState(false)
  const [f, setF] = useState<Form>(empty)

  const tasks = S?.tasks ?? []
  const old = editId ? tasks.find((t) => t.id === editId) : undefined

  useEffect(() => {
    if (editId === null) return
    if (old)
      setF({
        title: old.title ?? '',
        text: old.text ?? '',
        items: (old.items ?? []).map((i) => i.t).join('\n'),
        dueD: old.due ? old.due.slice(0, 10) : '',
        dueT: old.due && old.due.length > 10 ? old.due.slice(11, 16) : '',
        rm: rmOf(old),
        color: old.color && (old.color in COL || old.color === CUSTOM) ? old.color : 'Violett',
        cc: /^#[0-9a-f]{6}$/i.test(old.cc ?? '') ? old.cc! : '#8b7bff',
        rems: [...(old.rems ?? [])],
      })
    else {
      const fc = freeColor(tasks)
      setF({ ...empty(), color: fc.color, cc: fc.cc ?? '#8b7bff' })
    }
    // nur beim Öffnen vorbelegen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId])

  const used: Record<string, number> = {}
  for (const x of tasks) {
    if (x.arch || x.id === editId) continue
    const k = x.color && (x.color in COL || x.color === CUSTOM) ? x.color : 'Violett'
    used[k] = (used[k] ?? 0) + 1
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }))

  const saveTask = () => {
    if (!f.title.trim()) return
    const due = f.dueD ? f.dueD + 'T' + (f.dueT || '09:00') : ''
    const prev = old?.items ?? []
    const items = f.items
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((t) => ({ t, d: !!prev.find((p) => p.t === t && p.d) }))
    const rems = f.rm === 'keine' ? [] : f.rm === 'automatisch' ? autoRems(due) : [...new Set(f.rems.filter((r) => r.length >= 16))].sort()
    if (f.rm === 'automatisch' && !due) toast('Hinweis: Ohne Fälligkeit gibt es keine automatischen Erinnerungen.')
    const v: Partial<Task> = { title: f.title.trim(), text: f.text, items, due, rm: f.rm, rems, color: f.color, cc: f.color === CUSTOM ? f.cc : old?.cc }
    update((s) => {
      const list = s.tasks ?? []
      if (old) return { ...s, tasks: list.map((t) => (t.id === old.id ? { ...t, ...v, pri: undefined } : t)) }
      return { ...s, tasks: [...list, { id: uid(), done: false, cr: Date.now(), ...v } as Task] }
    })
    setEditId(null)
  }

  const del = (id: string) => update((s) => ({ ...s, tasks: (s.tasks ?? []).filter((t) => t.id !== id) }))
  const restore = (id: string) =>
    update((s) => ({ ...s, tasks: (s.tasks ?? []).map((t) => (t.id === id ? { ...t, arch: false, done: false, doneAt: undefined } : t)) }))

  const arc = tasks.filter((x) => x.arch).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
  const fmt = (d?: number) =>
    d ? new Date(d).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–'

  return (
    <TaskUi.Provider value={{ edit: (id) => setEditId(id ?? ''), archive: () => setArcOpen(true) }}>
      {children}

      <Dialog open={editId !== null} onOpenChange={(o) => !o && setEditId(null)}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{old ? 'Aufgabe bearbeiten' : 'Neue Aufgabe'}</DialogTitle>
            <DialogDescription>Fällige Aufgaben erinnern dich mit einem Popup oben rechts.</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              saveTask()
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="t-title">Titel</Label>
              <Input id="t-title" autoFocus value={f.title} onChange={(e) => set('title', e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="t-text">Notiz</Label>
              <Textarea id="t-text" rows={3} value={f.text} onChange={(e) => set('text', e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="t-items">Checkliste (ein Punkt pro Zeile)</Label>
              <Textarea id="t-items" rows={3} value={f.items} onChange={(e) => set('items', e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Fällig am (ohne Uhrzeit 09:00)</Label>
              <div className="flex gap-2">
                <Input type="date" max="9999-12-31" value={f.dueD} onChange={(e) => set('dueD', e.target.value)} />
                <Input type="time" className="w-32" value={f.dueT} onChange={(e) => set('dueT', e.target.value)} />
                {f.dueD && (
                  <Button type="button" variant="ghost" size="icon" aria-label="Fälligkeit entfernen" onClick={() => setF((p) => ({ ...p, dueD: '', dueT: '' }))}>
                    <X />
                  </Button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="t-rm">Erinnerungen</Label>
                <NativeSelect id="t-rm" value={f.rm} onChange={(e) => set('rm', e.target.value as Rm)}>
                  {RMO.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="t-col">Farbe</Label>
                <div className="flex gap-2">
                  <NativeSelect id="t-col" value={f.color} onChange={(e) => set('color', e.target.value)}>
                    {[...Object.keys(COL), CUSTOM].map((k) => (
                      <option key={k} value={k}>
                        {k} {used[k] ? `(${used[k]}× verwendet)` : '(frei)'}
                      </option>
                    ))}
                  </NativeSelect>
                  {f.color === CUSTOM ? (
                    <input type="color" aria-label="Eigene Farbe" className="h-8 w-10 shrink-0 cursor-pointer rounded-lg border bg-transparent" value={f.cc} onChange={(e) => set('cc', e.target.value)} />
                  ) : (
                    <span className="size-8 shrink-0 rounded-lg border" style={{ background: colorOf({ id: '', color: f.color }) }} />
                  )}
                </div>
              </div>
            </div>
            {f.rm === 'selbst wählen' && (
              <div className="grid gap-1.5">
                <Label>Eigene Erinnerungen</Label>
                {(f.rems.length ? f.rems : ['']).map((r, i) => (
                  <div key={i} className="flex gap-2">
                    <Input
                      type="date"
                      max="9999-12-31"
                      value={r.slice(0, 10) || lt(Date.now()).slice(0, 10)}
                      onChange={(e) => {
                        const rems = f.rems.length ? [...f.rems] : ['']
                        rems[i] = e.target.value + 'T' + (rems[i].slice(11, 16) || '')
                        set('rems', rems)
                      }}
                    />
                    <Input
                      type="time"
                      className="w-32"
                      value={r.slice(11, 16)}
                      onChange={(e) => {
                        const rems = f.rems.length ? [...f.rems] : ['']
                        rems[i] = (rems[i].slice(0, 10) || lt(Date.now()).slice(0, 10)) + 'T' + e.target.value
                        set('rems', rems)
                      }}
                    />
                    <Button type="button" variant="ghost" size="icon" aria-label="Erinnerung entfernen" onClick={() => set('rems', f.rems.filter((_, k) => k !== i))}>
                      <X />
                    </Button>
                  </div>
                ))}
                <Button type="button" variant="secondary" size="sm" className="justify-self-start" onClick={() => set('rems', [...(f.rems.length ? f.rems : ['']), ''])}>
                  <Plus /> weitere Erinnerung
                </Button>
              </div>
            )}
            <DialogFooter className="mt-1 sm:justify-between">
              {old ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => {
                    del(old.id)
                    setEditId(null)
                  }}
                >
                  <Trash2 /> Löschen
                </Button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setEditId(null)}>
                  Abbrechen
                </Button>
                <Button type="submit" disabled={!f.title.trim()}>
                  Speichern
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={arcOpen} onOpenChange={setArcOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Archive className="size-4" /> Archiv und Historie
            </DialogTitle>
            <DialogDescription>{arc.length ? `${arc.length} erledigte Aufgaben` : 'Noch nichts erledigt.'}</DialogDescription>
          </DialogHeader>
          <ul className="-mx-1 max-h-[60vh] overflow-y-auto px-1">
            {arc.map((x) => (
              <li key={x.id} className="flex items-center gap-3 border-b border-white/[0.06] py-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: colorOf(x) }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{x.title}</div>
                  <div className="text-xs text-muted-foreground">
                    erstellt {fmt(x.cr)} · erledigt {fmt(x.doneAt)}
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={() => restore(x.id)}>
                  <RotateCcw /> Zurück
                </Button>
                <Button variant="ghost" size="icon" aria-label="Endgültig löschen" onClick={() => del(x.id)}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </TaskUi.Provider>
  )
}
