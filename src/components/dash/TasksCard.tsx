import { useState } from 'react'
import { Archive, Bell, BellOff, Check, ChevronDown, ListTodo, Pencil, Pin, Plus } from 'lucide-react'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppState, type Task } from '@/lib/state'
import { useNotes } from '@/lib/notes'
import { colorOf, dueLabel, openTasks, rmOf } from '@/lib/tasks'
import { cn } from '@/lib/utils'
import { useTaskUi } from './TaskDialog'

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button aria-label={label} onClick={onClick} className="gloss grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** Breite Kachel unten links: Zahl oben, Aufgaben als ruhige Zeilen. Klick auf eine Zeile klappt Notiz und Checkliste auf. */
export function TasksCard() {
  const { S, update } = useAppState()
  const ui = useTaskUi()
  const notes = useNotes()
  const [openId, setOpenId] = useState<string | null>(null)
  const all = openTasks(S)
  const open = all.filter((t) => !notes.pinned(t.id))
  const late = all.filter((t) => dueLabel(t.due)?.late).length
  const arcN = (S?.tasks ?? []).filter((t) => t.arch).length
  const patch = (id: string, fn: (t: Task) => Task) =>
    update((s) => ({ ...s, tasks: (s.tasks ?? []).map((t: Task) => (t.id === id ? fn(t) : t)) }))

  return (
    <section className="tile flex min-h-0 flex-col p-5">
      <header className="flex items-start gap-2">
        <span className="flex items-center gap-2 text-sm text-[var(--ink)]">
          <ListTodo className="size-4 text-[var(--glut)]" /> Aufgaben
        </span>
        <div className="ml-3 flex gap-1.5">
          <IconBtn label="Neue Aufgabe" onClick={() => ui.edit()}>
            <Plus className="size-4" />
          </IconBtn>
          <IconBtn label={`Archiv und Historie${arcN ? ` (${arcN})` : ''}`} onClick={ui.archive}>
            <Archive className="size-3.5" />
          </IconBtn>
        </div>
        <div className="ml-auto text-right">
          <div className="text-[34px] leading-none font-medium text-[var(--glut)] tabular-nums">{all.length}</div>
          <div className="mt-1 text-[11px] text-[var(--ink-2)]">
            offen{late ? ` · ${late} überfällig` : ''}
            {all.length - open.length ? ` · ${all.length - open.length} als Notiz` : ''}
          </div>
        </div>
      </header>

      <ScrollArea className="mt-2 min-h-0 flex-1 pr-2">
        {open.length === 0 && <p className="py-6 text-center text-xs text-[var(--ink-3)]">Keine offenen Aufgaben.</p>}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] items-start gap-x-4">
          {open.map((t) => {
            const c = colorOf(t)
            const due = dueLabel(t.due)
            const items = t.items ?? []
            const done = items.filter((i) => i.d).length
            const ex = openId === t.id
            const rm = rmOf(t)
            return (
              <li key={t.id} className="group border-b border-white/[0.05] py-2.5">
                <div className="flex items-center gap-3">
                  <button
                    aria-label="Erledigt"
                    onClick={() => patch(t.id, (x) => ({ ...x, done: true, arch: true, doneAt: Date.now() }))}
                    className="grid size-[18px] shrink-0 place-items-center rounded-full border-2"
                    style={{ borderColor: c }}
                  >
                    <Check className="size-2.5 opacity-0 group-hover:opacity-80" style={{ color: c }} strokeWidth={4} />
                  </button>
                  <button className="min-w-0 flex-1 text-left" onClick={() => setOpenId(ex ? null : t.id)} onDoubleClick={() => ui.edit(t.id)}>
                    <div className="flex items-center gap-1.5 truncate text-sm text-[var(--ink)]">
                      <span className="truncate">{t.title || t.text || 'Ohne Titel'}</span>
                      {(items.length > 0 || t.text) && <ChevronDown className={cn('size-3 shrink-0 text-[var(--ink-3)] transition-transform', ex && 'rotate-180')} />}
                    </div>
                    {(items.length > 0 || (t.title && t.text)) && !ex && (
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--ink-3)]">
                        {items.length > 0 && (
                          <span className="flex items-center gap-1.5">
                            <span className="h-[3px] w-8 overflow-hidden rounded-full bg-white/10">
                              <span className="block h-full rounded-full" style={{ width: `${(done / items.length) * 100}%`, background: c }} />
                            </span>
                            {done}/{items.length}
                          </span>
                        )}
                        {t.title && t.text && <span className="truncate">{t.text}</span>}
                      </div>
                    )}
                  </button>
                  <span className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <button aria-label="Als Sticky Note herauslösen" title="Als Sticky Note herauslösen" onClick={() => notes.pin(t)} className="grid size-6 place-items-center rounded-md text-[var(--ink-3)] hover:text-[var(--ink)]">
                      <Pin className="size-3.5" />
                    </button>
                    <button aria-label="Bearbeiten" title="Bearbeiten" onClick={() => ui.edit(t.id)} className="grid size-6 place-items-center rounded-md text-[var(--ink-3)] hover:text-[var(--ink)]">
                      <Pencil className="size-3.5" />
                    </button>
                  </span>
                  {rm === 'keine' ? (
                    <BellOff className="size-3 shrink-0 text-[var(--ink-3)]" aria-label="ohne Erinnerung" />
                  ) : (t.rems ?? []).length ? (
                    <Bell className="size-3 shrink-0 text-[var(--ink-3)]" aria-label="mit Erinnerung" />
                  ) : null}
                  {due && (
                    <span className={cn('shrink-0 text-[11px]', due.late ? 'text-red-400' : due.soon ? 'text-[var(--glut-2)]' : 'text-[var(--ink-3)]')}>
                      {due.text}
                    </span>
                  )}
                </div>
                {ex && (
                  <div className="mt-2 ml-[30px] grid gap-1.5 text-xs">
                    {t.text && <p className="whitespace-pre-wrap text-[var(--ink-2)]">{t.text}</p>}
                    {items.map((it, k) => (
                      <label key={k} className="flex cursor-pointer items-center gap-2 text-[var(--ink)]">
                        <input
                          type="checkbox"
                          className="size-3.5 accent-[var(--glut)]"
                          checked={!!it.d}
                          onChange={(e) => patch(t.id, (x) => ({ ...x, items: (x.items ?? []).map((y, j) => (j === k ? { ...y, d: e.target.checked } : y)) }))}
                        />
                        <span className={cn(it.d && 'text-[var(--ink-3)] line-through')}>{it.t}</span>
                      </label>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </ScrollArea>
    </section>
  )
}
