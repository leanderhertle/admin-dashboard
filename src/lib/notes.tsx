import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { toast } from 'sonner'
import { call, isApp } from './api'
import { useAppState, type AppState, type Task } from './state'
import { autoRems, colorOf, dueTxt, fgOf, RMO, rmOf, type Rm } from './tasks'
import { useTaskUi } from '@/components/dash/TaskDialog'

// Sticky Notes: eine Aufgabe als eigenes, immer-oben-Fenster (baut app.py: note_open/note_push/note_close).
// S.notes = { [taskId]: Position/Größe }. Das Notizfenster meldet sich über __noteEv / __noteGeo zurück.

declare global {
  interface Window {
    __noteEv?: (id: string, k: string, a?: unknown) => void
    __noteGeo?: (id: string, g: object) => void
    __ntFlyGo?: (id: string) => void
  }
}

const ntData = (t: Task) => {
  const c = colorOf(t)
  return { id: t.id, title: t.title, text: t.text || '', items: t.items || [], pri: t.due ? '📅 ' + dueTxt(t) : '', due: t.due || '', rm: rmOf(t), rems: t.rems || [], c, fg: fgOf(c) }
}

type Ctx = { pinned: (id: string) => boolean; pin: (t: Task) => void; unpin: (id: string) => void }
const NotesCtx = createContext<Ctx>({ pinned: () => false, pin: () => {}, unpin: () => {} })
export const useNotes = () => useContext(NotesCtx)

export function NotesProvider({ children }: { children: ReactNode }) {
  const { S, update } = useAppState()
  const ui = useTaskUi()
  const sRef = useRef<AppState | null>(S)
  sRef.current = S
  const app = useRef(false)
  const opened = useRef(false)

  useEffect(() => {
    void isApp().then((a) => (app.current = a))
  }, [])

  const notes = (S?.notes ?? {}) as Record<string, object>
  const pinned = (id: string) => app.current && !!notes[id]

  const unpin = (id: string) => {
    update((s) => {
      const n = { ...((s.notes ?? {}) as Record<string, object>) }
      delete n[id]
      return { ...s, notes: n }
    })
    void call('note_close', id)
  }

  const pin = async (t: Task) => {
    if (!(await isApp())) return void toast('Sticky Notes gibt es nur in der installierten App.')
    update((s) => ({ ...s, notes: { ...((s.notes ?? {}) as Record<string, object>), [t.id]: {} } }))
    await call('note_push', t.id, ntData(t))
    await call('note_open', t.id, t.title, {}, null)
    toast(`„${t.title}“ ist jetzt eine Sticky Note – oben anfassen und auf einen Bildschirm ziehen`)
  }

  // Inhalt der offenen Notizen aktuell halten; erledigte/gelöschte Aufgaben schließen ihre Notiz.
  // Beim ersten Laden alle gemerkten Notizen wieder öffnen (wie das alte Dashboard beim Start).
  useEffect(() => {
    if (!S) return
    void (async () => {
      if (!(await isApp())) return
      const ns = (S.notes ?? {}) as Record<string, object>
      const gone: string[] = []
      for (const id of Object.keys(ns)) {
        const t = (S.tasks ?? []).find((x) => x.id === id)
        if (!t || t.arch) {
          gone.push(id)
          void call('note_close', id)
          continue
        }
        await call('note_push', id, ntData(t))
        if (!opened.current) await call('note_open', id, t.title, ns[id] || {}, null)
      }
      opened.current = true
      if (gone.length)
        update((s) => {
          const n = { ...((s.notes ?? {}) as Record<string, object>) }
          gone.forEach((g) => delete n[g])
          return { ...s, notes: n }
        })
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [S?.tasks, S?.notes])

  useEffect(() => {
    const patch = (id: string, fn: (t: Task) => Task) => update((s) => ({ ...s, tasks: (s.tasks ?? []).map((t) => (t.id === id ? fn(t) : t)) }))
    window.__noteEv = (id, k, a) => {
      const t = (sRef.current?.tasks ?? []).find((x) => x.id === id)
      if (!t || k === 'close') return unpin(id)
      if (k === 'it') patch(id, (x) => ({ ...x, items: (x.items ?? []).map((y, j) => (j === +String(a) ? { ...y, d: !y.d } : y)) }))
      else if (k === 'done') {
        patch(id, (x) => ({ ...x, done: true, arch: true, doneAt: Date.now() }))
        toast(`✓ „${t.title}“ erledigt – ab ins Archiv`)
      } else if (k === 'save') {
        let v: { title?: string; text?: string; due?: string; rm?: string; items?: string[] | string; rems?: string[] }
        try {
          v = JSON.parse(String(a))
        } catch {
          return
        }
        if (!v || !String(v.title || '').trim()) return
        patch(id, (x) => {
          const prev = x.items ?? []
          const rm: Rm = (RMO as readonly string[]).includes(v.rm ?? '') ? (v.rm as Rm) : 'automatisch'
          const due = v.due || ''
          const items = (Array.isArray(v.items) ? v.items : String(v.items || '').split('\n'))
            .map((s) => String(s).trim())
            .filter(Boolean)
            .map((s) => ({ t: s, d: !!prev.find((p) => p.t === s && p.d) }))
          const rems = rm === 'keine' ? [] : rm === 'automatisch' ? autoRems(due) : [...new Set(v.rems || [])].sort()
          if (rm === 'automatisch' && !due) toast('Hinweis: Ohne Fälligkeit gibt es keine automatischen Erinnerungen.')
          return { ...x, title: String(v.title).trim(), text: v.text || '', due, rm, items, rems, pri: undefined }
        })
      } else if (k === 'edit') ui.edit(id)
    }
    window.__noteGeo = (id, g) => {
      if ((sRef.current?.notes as Record<string, object> | undefined)?.[id]) update((s) => ({ ...s, notes: { ...((s.notes ?? {}) as Record<string, object>), [id]: g } }))
    }
    window.__ntFlyGo = () => {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <NotesCtx.Provider value={{ pinned, pin: (t) => void pin(t), unpin }}>{children}</NotesCtx.Provider>
}
