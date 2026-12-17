import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { call, isApp } from './api'
import { useAppState, type AppState, type Task } from './state'
import { colorOf, dueTxt, fgOf, lt } from './tasks'
import { useTaskUi } from '@/components/dash/TaskDialog'

// Erinnerungs-Popups oben rechts baut app.py (reminder_show). Klicks dort kommen über __remDone(key, minuten, aktion) zurück.
// Andere Teile (Kalender, Trinken, Augenschutz) melden sich über onRemDone mit ihrem Schlüssel-Präfix an.

declare global {
  interface Window {
    __remDone?: (key: string, m?: number, a?: string) => void
  }
}

type Handler = (key: string, m: number | undefined, a: string | undefined) => void
const handlers = new Map<string, Handler>()
/** Rückmeldungen für Popups mit Schlüssel „prefix|…“ empfangen */
export function onRemDone(prefix: string, fn: Handler) {
  handlers.set(prefix, fn)
  return () => void handlers.delete(prefix)
}
if (typeof window !== 'undefined')
  window.__remDone = (key, m, a) => {
    const p = key.split('|')[0]
    if (p === 'drinktest') return
    ;(handlers.get(p) ?? (key.includes('|') ? handlers.get('*') : undefined))?.(key, m, a)
  }

function beep() {
  try {
    const a = new AudioContext(), o = a.createOscillator(), g = a.createGain()
    o.frequency.value = 880
    g.gain.setValueAtTime(0.15, a.currentTime)
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.6)
    o.connect(g)
    g.connect(a.destination)
    o.start()
    o.stop(a.currentTime + 0.6)
  } catch {
    /* ohne Ton */
  }
}

/** Fällige Aufgaben-Erinnerungen (t.rems) prüfen und als Popup zeigen. Unsichtbar. */
export function TaskReminders() {
  const { S, update } = useAppState()
  const ui = useTaskUi()
  const sRef = useRef<AppState | null>(S)
  sRef.current = S

  useEffect(() => {
    const act = (id: string, a?: string, m?: number) => {
      const t = (sRef.current?.tasks ?? []).find((x) => x.id === id)
      if (!t) return
      if (a === 'done') {
        if (t.arch) return
        update((s) => ({ ...s, tasks: (s.tasks ?? []).map((x) => (x.id === id ? { ...x, done: true, arch: true, doneAt: Date.now() } : x)) }))
        toast(`✓ „${t.title}“ erledigt – ab ins Archiv`)
      } else if (a === 'snooze') {
        const at = lt(Date.now() + (m || 10) * 6e4)
        update((s) => ({ ...s, tasks: (s.tasks ?? []).map((x) => (x.id === id ? { ...x, rems: [...new Set([...(x.rems ?? []), at])].sort() } : x)) }))
      } else if (a === 'open' && !t.arch) ui.edit(id)
    }

    const show = async (t: Task, at: string) => {
      const c = colorOf(t), it = t.items ?? []
      if (await isApp()) {
        await call('reminder_show', 'task|' + t.id + '|' + at, {
          kind: 'task', id: '', subject: t.title, location: (t.text || '').split('\n')[0].slice(0, 80), pri: '',
          due: t.due ? 'fällig ' + dueTxt(t) : '', prog: it.length ? it.filter((i) => i.d).length + '/' + it.length + ' erledigt' : '',
          start: at + ':00', end: '', color: c, fg: fgOf(c), lead: 15,
        })
        return
      }
      beep()
      toast('🔔 ' + t.title, { duration: Infinity, action: { label: 'Erledigt', onClick: () => act(t.id, 'done') }, cancel: { label: '+10 Min', onClick: () => act(t.id, 'snooze', 10) } })
    }

    const off = onRemDone('task', (key, m, a) => act(key.split('|')[1], a, m))
    const tick = () => {
      const s = sRef.current
      if (!s) return
      const n = Date.now()
      const fire: [Task, string][] = []
      for (const t of s.tasks ?? []) {
        if (t.arch || !(t.rems ?? []).length) continue
        const due = t.rems!.filter((r) => { const a = new Date(r).getTime(); return isNaN(a) || a <= n })
        if (!due.length) continue
        const at = due.filter((r) => !isNaN(+new Date(r))).pop()
        if (at) fire.push([t, at])
        else fire.push([t, ''])
      }
      if (!fire.length) return
      const ids = new Set(fire.map(([t]) => t.id))
      update((st) => ({ ...st, tasks: (st.tasks ?? []).map((t) => (ids.has(t.id) ? { ...t, rems: (t.rems ?? []).filter((r) => { const a = new Date(r).getTime(); return !(isNaN(a) || a <= n) }) } : t)) }))
      for (const [t, at] of fire) if (at) void show(t, at)
    }
    const id = window.setInterval(tick, 15_000)
    const first = window.setTimeout(tick, 3000)
    return () => {
      off()
      window.clearInterval(id)
      window.clearTimeout(first)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return null
}
