import { Check, ListTodo } from 'lucide-react'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useAppState, type Task } from '@/lib/state'
import { colorOf, dueLabel, openTasks } from '@/lib/tasks'
import { cn } from '@/lib/utils'

/** Breite Kachel unten links (Platz von „Wellness Score“): Zahl oben, Aufgaben als ruhige Zeilen. */
export function TasksCard() {
  const { S, update } = useAppState()
  const open = openTasks(S)
  const high = open.filter((t) => t.pri === 'Hoch').length
  const patch = (id: string, fn: (t: Task) => Task) =>
    update((s) => ({ ...s, tasks: (s.tasks ?? []).map((t: Task) => (t.id === id ? fn(t) : t)) }))

  return (
    <section className="tile flex min-h-0 flex-col p-5">
      <header className="flex items-start">
        <span className="flex items-center gap-2 text-sm text-[var(--ink)]">
          <ListTodo className="size-4 text-[var(--glut)]" /> Aufgaben
        </span>
        <div className="ml-auto text-right">
          <div className="text-[34px] leading-none font-medium text-[var(--glut)] tabular-nums">{open.length}</div>
          <div className="mt-1 text-[11px] text-[var(--ink-2)]">offen{high ? ` · ${high} wichtig` : ''}</div>
        </div>
      </header>

      <ScrollArea className="mt-2 min-h-0 flex-1 pr-2">
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-x-4">
          {open.map((t) => {
            const c = colorOf(t)
            const due = dueLabel(t.due)
            const items = t.items ?? []
            const done = items.filter((i) => i.d).length
            return (
              <li key={t.id} className="group flex items-center gap-3 border-b border-white/[0.05] py-2.5">
                <button
                  aria-label="Erledigt"
                  onClick={() => patch(t.id, (x) => ({ ...x, done: true, doneAt: Date.now() }))}
                  className="grid size-[18px] shrink-0 place-items-center rounded-full border-2"
                  style={{ borderColor: c }}
                >
                  <Check className="size-2.5 opacity-0 group-hover:opacity-80" style={{ color: c }} strokeWidth={4} />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm text-[var(--ink)]">{t.title || t.text || 'Ohne Titel'}</div>
                  {(items.length > 0 || (t.title && t.text)) && (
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
                </div>
                {due && (
                  <span className={cn('shrink-0 text-[11px]', due.late ? 'text-red-400' : due.soon ? 'text-[var(--glut-2)]' : 'text-[var(--ink-3)]')}>
                    {due.text}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      </ScrollArea>
    </section>
  )
}
