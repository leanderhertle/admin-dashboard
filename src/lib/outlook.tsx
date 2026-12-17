import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { call, isApp } from './api'
import { useAppState, type AppState } from './state'
import { onRemDone } from './reminders'

// Outlook wie im alten Dashboard: Posteingang alle 30 s, Kalenderwoche alle 2 min,
// anstehende Termine jede Minute (für die Terminerinnerung oben rechts). Einstellungen in S.ol.

export type Mail = { id: string; sid: string; from: string; subject: string; time: string; unread: boolean; mtg: boolean }
export type CalEvent = {
  id: string; sid: string; rec: boolean; subject: string; location: string; start: string; end: string
  allday: boolean; busy: number; color: string; cal: string; rem: number | null
}
export type OlCfg = { mail: string; cal: string; n: number; pop: 0 | 1 }
export const BUSY = ['frei', 'mit Vorbehalt', 'gebucht', 'abwesend', 'woanders tätig']

type R<T> = ({ ok: true } & T) | { ok: false; error: string }

const timeout = <T,>(p: Promise<T>, ms = 9e4) =>
  Promise.race([p, new Promise<never>((_, rj) => setTimeout(() => rj('Zeitüberschreitung – Outlook antwortet nicht (siehe outlook.log)'), ms))])
const errTxt = (e: unknown) => (typeof e === 'string' ? e : (e as Error)?.message || String(e))
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const monday = (off = 0) => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * off)
  return d
}
export const olCfg = (S: AppState | null): OlCfg => ({ mail: '', cal: '', n: 8, pop: 1, ...((S?.ol as Partial<OlCfg>) ?? {}) })

type Ctx = {
  app: boolean
  mails: Mail[]
  unread: number
  fresh: Set<string>
  mailErr: string
  mailBusy: boolean
  events: CalEvent[]
  calName: string
  calErr: string
  weekOff: number
  setWeekOff: (n: number) => void
  reloadMail: (sync?: boolean) => void
  reloadCal: () => void
  open: (id: string, sid: string, start?: string) => Promise<void>
  markRead: (m: Mail) => Promise<void>
  localRead: (id: string) => void
}
const OlCtx = createContext<Ctx | null>(null)
export const useOutlook = () => useContext(OlCtx)!

export function OutlookProvider({ children }: { children: ReactNode }) {
  const { S, update } = useAppState()
  const sRef = useRef(S)
  sRef.current = S
  const [app, setApp] = useState(false)
  const [mails, setMails] = useState<Mail[]>([])
  const [unread, setUnread] = useState(0)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [mailErr, setMailErr] = useState('')
  const [mailBusy, setMailBusy] = useState(false)
  const [events, setEvents] = useState<CalEvent[]>([])
  const [calName, setCalName] = useState('')
  const [calErr, setCalErr] = useState('')
  const [weekOff, setWeekOff] = useState(0)
  const seen = useRef<Set<string> | null>(null)
  const top = useRef('')
  const readLocal = useRef(new Map<string, number>()) // gerade gelesen, Outlook meldet evtl. noch „ungelesen“
  const busy = useRef(false)
  const again = useRef(false)
  const upcoming = useRef<CalEvent[]>([])
  const shown = useRef(new Set<string>())

  useEffect(() => void isApp().then(setApp), [])

  const newMail = useCallback(async (L: Mail[]) => {
    void call('attention')
    const c = olCfg(sRef.current)
    if (c.pop === 0) return
    const o = L.slice(0, 3)
    for (const m of [...o].reverse())
      await call('reminder_show', 'mail|' + m.id, { kind: 'mail', id: m.id, sid: m.sid, from: m.from || 'Unbekannt', subject: m.subject, start: m.time, end: '', color: '#1f7ae0', lead: 15 })
    if (L.length > 3)
      await call('reminder_show', 'mail|+' + Date.now(), { kind: 'mail', id: '', sid: '', n: L.length, from: '', subject: `… und ${L.length - 3} weitere neue Mails`, start: '', end: '', color: '#1f7ae0' })
    setTimeout(() => setFresh((f) => { const n = new Set(f); L.forEach((m) => n.delete(m.id)); return n }), 12e4)
  }, [])

  const reloadMail = useCallback(async (sync = false) => {
    if (!(await isApp())) return
    if (busy.current) { again.current = true; return }
    busy.current = true
    setMailBusy(true)
    try {
      const c = olCfg(sRef.current)
      const r = await timeout(call<R<{ mails: Mail[]; unread: number; store: string }>>('ol_mail', c.mail || '', c.n || 8, sync))
      if (!r.ok) throw r.error
      const nf = seen.current ? r.mails.filter((m) => !seen.current!.has(m.id) && m.unread && m.time >= top.current) : []
      seen.current = seen.current ?? new Set()
      for (const m of r.mails) { seen.current.add(m.id); if (m.time > top.current) top.current = m.time }
      let ur = r.unread
      const now = Date.now()
      readLocal.current.forEach((t, id) => { if (now - t > 9e4) readLocal.current.delete(id) })
      for (const m of r.mails) if (m.unread && readLocal.current.has(m.id)) { m.unread = false; ur = Math.max(0, ur - 1) }
      setMails(r.mails)
      setUnread(ur)
      setMailErr('')
      if (nf.length) {
        setFresh((f) => new Set([...f, ...nf.map((m) => m.id)]))
        void newMail(nf)
      }
    } catch (e) {
      setMailErr(errTxt(e))
    } finally {
      busy.current = false
      setMailBusy(false)
      if (again.current) { again.current = false; setTimeout(() => void reloadMail(), 300) }
    }
  }, [newMail])

  const calBusy = useRef(false)
  const weekRef = useRef(0)
  weekRef.current = weekOff
  const reloadCal = useCallback(async () => {
    if (!(await isApp()) || calBusy.current) return
    calBusy.current = true
    try {
      const r = await timeout(call<R<{ events: CalEvent[]; cal: string }>>('ol_cal', olCfg(sRef.current).cal || '', ymd(monday(weekRef.current))))
      if (!r.ok) throw r.error
      setEvents(r.events)
      setCalName(r.cal)
      setCalErr('')
    } catch (e) {
      setCalErr(errTxt(e))
    } finally {
      calBusy.current = false
    }
  }, [])

  const localRead = useCallback((id: string) => {
    readLocal.current.set(id, Date.now())
    setFresh((f) => { if (!f.has(id)) return f; const n = new Set(f); n.delete(id); return n })
    setMails((L) => {
      const m = L.find((x) => x.id === id)
      if (!m?.unread) return L
      setUnread((u) => Math.max(0, u - 1))
      return L.map((x) => (x.id === id ? { ...x, unread: false } : x))
    })
  }, [])

  const open = useCallback(async (id: string, sid: string, start = '') => {
    const r = await call<string | null>('ol_open', id, sid || '', start || '')
    if (r) toast('Öffnen fehlgeschlagen: ' + r)
    else if (!start) { localRead(id); setTimeout(() => void reloadMail(), 3000) }
  }, [localRead, reloadMail])

  const markRead = useCallback(async (m: Mail) => {
    const r = await call<string | null>('ol_mark_read', m.id, m.sid)
    if (r) toast('Outlook: ' + r)
    else localRead(m.id)
    setTimeout(() => void reloadMail(), 1200)
  }, [localRead, reloadMail])

  // Rückmeldung aus app.py, wenn im Mail-Popup „gelesen“ gedrückt wurde
  useEffect(() => {
    const w = window as unknown as { __olMarked?: (id: string, ok: boolean, err?: string) => void }
    w.__olMarked = (id, ok, err) => {
      if (ok) localRead(id)
      else toast('Outlook: ' + (err || 'Gelesen-Status nicht übernommen'))
      setTimeout(() => void reloadMail(), 1200)
    }
    const offMail = onRemDone('mail', (_k, _m, a) => { if (a === 'inbox') setTimeout(() => void reloadMail(), 1500) })
    // Terminerinnerungen: Schlüssel = „EntryID|Start“ (ohne Präfix) -> Fallback-Handler
    const offCal = onRemDone('*', (key, m) => {
      shown.current.delete(key)
      update((s) => ({ ...s, rd: { ...((s.rd as Record<string, number>) ?? {}), [key]: m ? Date.now() + m * 6e4 : 1 } }))
    })
    return () => { offMail(); offCal() }
  }, [localRead, reloadMail, update])

  // Abfragen im Takt
  const loaded = !!S
  useEffect(() => {
    if (!loaded) return
    void reloadMail()
    void reloadCal()
    const a = setInterval(() => void reloadMail(), 3e4)
    const b = setInterval(() => void reloadCal(), 12e4)
    return () => { clearInterval(a); clearInterval(b) }
  }, [loaded, reloadMail, reloadCal])
  useEffect(() => void reloadCal(), [weekOff, reloadCal])
  // Woche ist vorbei (Montag) -> wieder auf die aktuelle Woche springen
  useEffect(() => {
    let mon = +monday()
    const id = setInterval(() => { if (+monday() !== mon) { mon = +monday(); setWeekOff(0); void reloadCal() } }, 6e4)
    return () => clearInterval(id)
  }, [reloadCal])

  // Terminerinnerung oben rechts (S.tre an/aus, S.trm = Minuten vorher bei Terminen ohne eigene Erinnerung)
  useEffect(() => {
    if (!loaded) return
    const up = async () => {
      const s = sRef.current
      if (!(await isApp()) || s?.tre === 0) return
      try {
        const r = await timeout(call<R<{ events: CalEvent[] }>>('ol_upcoming', olCfg(s).cal || ''), 6e4)
        if (r && r.ok) upcoming.current = r.events
      } catch { /* nächster Versuch in einer Minute */ }
    }
    const tick = () => {
      const s = sRef.current
      if (!app || !s || s.tre === 0) return
      const n = Date.now()
      const rd = (s.rd as Record<string, number>) ?? {}
      for (const e of upcoming.current) {
        const st = new Date(e.start).getTime()
        const lead = e.rem != null ? e.rem : ((s.trm as number | undefined) ?? 10)
        if (e.rem == null && !lead) continue
        const key = e.id + '|' + e.start
        const d = rd[key]
        if (d === 1 || shown.current.has(key)) continue
        const due = typeof d === 'number' ? d : st - lead * 6e4
        if (n >= due && n < new Date(e.end).getTime() && n < st + 30 * 6e4) {
          shown.current.add(key)
          void call('reminder_show', key, { ...e, lead: lead || 15, color: e.color || '' })
        }
      }
      // alte Einträge aufräumen
      const old = Object.keys(rd).filter((k) => !(new Date(k.split('|').pop()!).getTime() > n - 2 * 864e5))
      if (old.length) update((x) => { const r2 = { ...((x.rd as Record<string, number>) ?? {}) }; old.forEach((k) => delete r2[k]); return { ...x, rd: r2 } })
    }
    void up()
    const a = setInterval(() => void up(), 6e4)
    const b = setInterval(tick, 15e3)
    return () => { clearInterval(a); clearInterval(b) }
  }, [loaded, app, update])

  return (
    <OlCtx.Provider
      value={{ app, mails, unread, fresh, mailErr, mailBusy, events, calName, calErr, weekOff, setWeekOff, reloadMail: (s) => void reloadMail(s), reloadCal: () => void reloadCal(), open, markRead, localRead }}
    >
      {children}
    </OlCtx.Provider>
  )
}
