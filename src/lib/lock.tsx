import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { call, isApp } from './api'
import { useAppState, type AppState } from './state'
import { onRemDone } from './reminders'

// Sperre (Strg+Shift+L, änderbar über S.hk), Pause (Strg+Shift+P), Mittagspause, Augenschutz, Trink-Erinnerung
// und automatisches Sperren – wie im alten Dashboard. Das Abdecken aller Monitore macht app.py (cover_screens,
// Abdeckfenster mit der bisherigen Oberfläche, bleibt unverändert). Das Passwort prüft dieses Fenster:
// app.py ruft __covTry/__covUnlock, wenn auf der Abdeckung getippt wird. S.pwh = SHA-256 von "adm" + Passwort.

declare global {
  interface Window {
    __hkLock?: () => void
    __hkPz?: () => void
    __covIn?: (() => void) | null
    __covTry?: (p: string) => void
    __covUnlock?: (p: string) => void
    __awLock?: () => void
  }
}

const PZ_MIN = 50
const DEFAULT_HK = 'Strg+Shift+L'
// Augenschutz: stur nach Uhr alle 20 Min 1 Min; 30 s vorher Popup; Verschieben 10 Min; max. 5 Min am Stück
const EYE_IV = 20 * 6e4, EYE_LEN = 60, EYE_PRE = 30e3, EYE_SN = 10 * 6e4, EYE_MAX = 300
type Eye = { on: 0 | 1; t0?: number; k?: number; debt?: number; due?: number }
type Br = { a?: string; b?: string; d?: number }

export async function hsh(p: string) {
  try {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('adm' + p))
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
  } catch {
    let h = 5381
    for (const ch of 'adm' + p) h = (h * 33) ^ ch.charCodeAt(0)
    return 'x' + (h >>> 0)
  }
}

const hmT = (t: number) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
const mm = (s?: string) => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + m }

type Ctx = {
  mode: null | 'pause' | 'lock'
  eyeOn: boolean
  start: (w: 'pause' | 'lock') => void
  eyeSet: (on: boolean, quiet?: boolean) => Promise<string>
  awSync: (test?: boolean, cfg?: { aw: string; aws: number; awc: number }) => Promise<string>
  ensurePw: () => Promise<string | null>
}
const GuardCtx = createContext<Ctx>({ mode: null, eyeOn: false, start: () => {}, eyeSet: async () => '', awSync: async () => '', ensurePw: async () => null })
export const useGuard = () => useContext(GuardCtx)

export function LockKeys({ children }: { children?: ReactNode }) {
  const { S, update } = useAppState()
  const sRef = useRef<AppState | null>(S)
  sRef.current = S
  const mode = useRef<null | 'pause' | 'lock'>(null)
  const [modeS, setModeS] = useState<null | 'pause' | 'lock'>(null)
  const manual = useRef(false) // Pause per Taste (sonst Mittagspause)
  const pzEnd = useRef(0)
  const unk = useRef('') // Tag, an dem entsperrt wurde -> Mittagspause startet heute nicht nochmal
  const eye = useRef({ on: false, end: 0, t: 0, pop: '', wl: false, wlt: 0, last: Date.now() })
  const [eyeOnS, setEyeOnS] = useState(false)
  const lastDrink = useRef(Date.now())
  const lastWarn = useRef('')
  const [ask, setAsk] = useState<null | ((pwh: string | null) => void)>(null)
  const [pw, setPw] = useState('')

  const setS = (fn: (s: AppState) => AppState) => { update(fn); if (sRef.current) sRef.current = fn(sRef.current) }
  const E = () => ((sRef.current?.eye as Eye | undefined) ?? { on: 0 })
  const setE = (e: Eye) => setS((s) => ({ ...s, eye: e }))
  const br = () => ({ a: '12:00', b: '12:30', d: 0, ...((sRef.current?.br as Br | undefined) ?? {}) })

  /** gespeicherten Hash liefern oder erst ein Passwort festlegen lassen */
  const ensurePw = useCallback(async (): Promise<string | null> => {
    const have = sRef.current?.pwh as string | undefined
    if (have) return have
    return new Promise((resolve) => {
      setPw('')
      setAsk(() => resolve)
    })
  }, [])

  const cover = useCallback(() => {
    const s = sRef.current ?? {}
    const lock = mode.current === 'lock'
    const ey = eye.current.on && !mode.current
    const bis = pzEnd.current ? 'bis ' + hmT(pzEnd.current) + ' Uhr' : manual.current ? '' : 'bis ' + br().b + ' Uhr'
    void call('cover_screens', !!(mode.current || eye.current.on),
      ey ? { eye: 1, end: eye.current.end, pw: !!s.pwh, bg: (s.bg as string) || '' }
        : { lock, pw: !!s.pwh, bis: !lock && mode.current ? bis : '', lauf: (s.lauf as string) || '', bg: (s.bg as string) || '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setMode = (m: null | 'pause' | 'lock') => { mode.current = m; setModeS(m) }

  // ---------- Augenschutz ----------
  const eyeSlot = (k: number) => (E().t0 ?? 0) + k * EYE_IV
  const eyeNext = (N: number) => eyeSlot(Math.floor((N - (E().t0 ?? 0)) / EYE_IV) + 1)
  const eyeHour = (N: number) => (E().t0 ?? 0) + Math.ceil((N - (E().t0 ?? 0)) / 36e5 - 1e-9) * 36e5
  const eyeCan = () => { const N = E().due ?? 0, h = eyeHour(N); return N < h && Math.min(N + EYE_SN, eyeNext(N)) <= h }
  const eyePopClose = () => { const k = eye.current.pop; if (!k) return; eye.current.pop = ''; void call('reminder_close', k) }
  const eyeStop = (done: boolean) => {
    if (!eye.current.on) return
    clearTimeout(eye.current.t)
    eye.current.on = false
    setEyeOnS(false)
    const e = E()
    if (e.on) setE({ ...e, debt: done ? 0 : Math.min(EYE_MAX, Math.ceil(Math.max(0, eye.current.end - Date.now()) / 1e3)) })
    cover()
  }
  const eyeStart = () => {
    const e = E()
    eyePopClose()
    const s = Math.min(EYE_MAX, Math.max(EYE_LEN, e.debt || EYE_LEN))
    setE({ ...e, due: 0 })
    eye.current.on = true
    setEyeOnS(true)
    eye.current.end = Date.now() + s * 1e3 + 600
    cover()
    clearTimeout(eye.current.t)
    eye.current.t = window.setTimeout(() => eyeStop(true), eye.current.end - Date.now())
  }
  const eyeSnooze = (key: string) => {
    const e = E()
    if (!e.on || !e.due || key !== 'eye|' + e.due || !eyeCan()) return
    const due = Math.min(e.due + EYE_SN, eyeNext(e.due))
    eye.current.pop = ''
    setE({ ...e, due })
    toast('👁 Augenpause verschoben auf ' + hmT(due))
  }
  const eyeRest = () => {
    if (mode.current || eye.current.wl) return true
    const n = new Date(), m = n.getHours() * 60 + n.getMinutes(), { a, b } = br()
    return !!(a && b && m >= mm(a) && m < mm(b) && unk.current !== n.toDateString())
  }
  const eyeSet = async (on: boolean, quiet?: boolean) => {
    if (on) {
      if (!(await ensurePw())) return 'Augenschutz aus – dafür braucht es ein Passwort (Notausgang)'
      setE({ on: 1, t0: Date.now(), k: 0, debt: 0, due: 0 })
    } else {
      setE({ on: 0 })
      eyePopClose()
      if (eye.current.on) eyeStop(true)
    }
    const m = on ? '👁 Augenschutz an – erste Augenpause um ' + hmT(Date.now() + EYE_IV) : 'Augenschutz aus'
    if (!quiet) toast(m)
    return m
  }

  // ---------- Pause / Sperre ----------
  const start = useCallback(async (what: 'pause' | 'lock', man = true) => {
    if (mode.current === 'lock') return
    if (mode.current === 'pause' && what === 'pause') return
    if (!(await ensurePw())) return
    if (eye.current.on) { eye.current.on = false; setEyeOnS(false); clearTimeout(eye.current.t); const e = E(); if (e.on) setE({ ...e, debt: 0 }) }
    if (what === 'pause') { manual.current = man; pzEnd.current = man ? Date.now() + PZ_MIN * 60_000 : 0 }
    setMode(what)
    cover() // ist schon abgedeckt (Pause -> Sperre), aktualisiert app.py nur die Anzeige
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cover, ensurePw])

  const unlock = useCallback(() => {
    if (!mode.current) return
    setMode(null)
    pzEnd.current = 0
    unk.current = new Date().toDateString()
    cover()
  }, [cover])

  // ---------- automatisch sperren (Erkennung läuft in app.py) ----------
  const awSync = async (test = false, cfg?: { aw: string; aws: number; awc: number }) => {
    const s = sRef.current ?? {}
    const aw = cfg?.aw ?? ((s.aw as string) || 'aus'), aws = cfg?.aws ?? ((s.aws as number) || 20), awc = cfg?.awc ?? ((s.awc as number) || 0)
    if (!(await isApp())) return ''
    try {
      const r = await call<{ ok: boolean; error?: string; face?: boolean }>('presence', aw, aws, awc, test)
      if (r && !r.ok) return 'Auto-Sperre: ' + r.error
      if (!test || aw === 'aus') return test ? 'Gespeichert – Auto-Sperre aus' : ''
      if (aw !== 'Kamera') return `Auto-Sperre an – sperrt nach ${aws} s ohne Eingabe`
      return r?.face === false ? 'Auto-Sperre an – aber gerade kein Gesicht erkannt (Licht/Kamera prüfen)' : 'Auto-Sperre an – Kamera erkennt dich ✓'
    } catch (e) {
      return 'Auto-Sperre: ' + e
    }
  }

  // Funktionen, die app.py per evaluate_js aufruft
  useEffect(() => {
    window.__hkLock = () => void start('lock')
    window.__hkPz = () => void start('pause')
    window.__covIn = null
    window.__covTry = async (p) => {
      const h = sRef.current?.pwh
      if (p && h && (mode.current || eye.current.on) && (await hsh(p)) === h) window.__covUnlock?.(p)
    }
    window.__covUnlock = async (p) => {
      const h = sRef.current?.pwh
      if (h && (await hsh(p || '')) !== h) return void call('cover_bad')
      if (eye.current.on && !mode.current) return eyeStop(false) // Notausgang: Restzeit an die nächste Pause hängen
      unlock()
    }
    window.__awLock = () => { const s = sRef.current; if (!mode.current && s?.pwh && ((s.aw as string) || 'aus') !== 'aus') void start('lock') }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, unlock])

  // Rückmeldungen der Popups (Augenschutz, Trinken)
  useEffect(() => {
    const a = onRemDone('eye', (key, _m, act) => {
      if (eye.current.pop === key) eye.current.pop = act === 'auto' ? '' : key
      if (act === 'snooze') eyeSnooze(key)
      else if (act === 'now') { const e = E(); if (e.on && key === 'eye|' + e.due && !eye.current.on && !eyeRest()) eyeStart() }
    })
    const b = onRemDone('drink', (_k, m, act) => {
      if (act === 'drink') {
        const d = new Date().toDateString()
        setS((s) => { const c = (s.drk as { d: string; n: number } | undefined); return { ...s, drk: { d, n: (c && c.d === d ? c.n : 0) + 1 } } })
      } else if (act === 'snooze') {
        const dd = +(br().d ?? 0) || 45
        lastDrink.current = Date.now() - Math.max(0, dd - (m || 10)) * 6e4
      }
    })
    return () => { a(); b() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Tastenkürzel systemweit registrieren, Auto-Sperre einrichten (einmal, sobald der Zustand geladen ist)
  const loaded = !!S
  useEffect(() => {
    if (!loaded) return
    ;(async () => {
      if (!(await isApp())) return
      const hk = (sRef.current?.hk as string | undefined) ?? DEFAULT_HK
      const r1 = hk ? await call<{ ok: boolean; error?: string }>('set_hotkey', hk, 'lock') : null
      if (r1 && !r1.ok) toast('Tastenkürzel Sperre: ' + r1.error)
      const r2 = await call<{ ok: boolean; error?: string }>('set_hotkey', 'Strg+Shift+P', 'pz')
      if (r2 && !r2.ok) toast('Pause-Kürzel Strg+Shift+P: ' + r2.error)
      if (((sRef.current?.aw as string) || 'aus') !== 'aus') { const m = await awSync(); if (m) toast(m) }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])

  // Takt: Augenschutz jede Sekunde, Mittagspause und Trinken alle 20 s (wie früher)
  useEffect(() => {
    if (!loaded) return
    const eyeTick = () => {
      const e = E(), n = Date.now(), gap = n - eye.current.last
      eye.current.last = n
      if (!e.on || !e.t0 || eye.current.on) return
      if (n - eye.current.wlt > 4e3) { eye.current.wlt = n; void call<boolean>('win_locked').then((v) => (eye.current.wl = !!v)).catch(() => {}) }
      const k = Math.floor((n + EYE_PRE - e.t0) / EYE_IV) // Takt 30 s vorher zählen -> Hinweis-Popup kommt rechtzeitig
      // PC war aus/im Ruhezustand (Lücke > 90 s): verpasste Pausen gelten als erledigt
      if (gap > 9e4 && (k > (e.k || 0) || (e.due && n >= e.due))) { eyePopClose(); return setE({ ...e, k: Math.max(e.k || 0, k), debt: 0, due: 0 }) }
      let cur = e
      if (k > (e.k || 0)) { cur = { ...e, k, debt: Math.min(EYE_MAX, (e.debt || 0) + EYE_LEN), due: !e.due || e.due > eyeSlot(k) ? eyeSlot(k) : e.due }; setE(cur) }
      if (!cur.due) return
      if (eyeRest()) { if (n >= cur.due) { eyePopClose(); setE({ ...cur, due: 0, debt: 0 }) } return }
      if (n >= cur.due - EYE_PRE && eye.current.pop !== 'eye|' + cur.due) {
        const key = 'eye|' + cur.due
        eye.current.pop = key
        void call('reminder_show', key, { kind: 'eye', due: cur.due, pre: EYE_PRE, secs: Math.min(EYE_MAX, Math.max(EYE_LEN, cur.debt || EYE_LEN)), can: eyeCan(), color: '#1f8f86' })
      }
      if (n >= cur.due) eyeStart()
    }
    const sched = () => {
      const n = new Date(), m = n.getHours() * 60 + n.getMinutes(), day = n.toDateString(), { a, b, d } = br()
      if (!mode.current && +(d ?? 0) && Date.now() - lastDrink.current >= +(d ?? 0) * 6e4) {
        lastDrink.current = Date.now()
        const c = (sRef.current?.drk as { d: string; n: number } | undefined)
        void call('reminder_show', 'drink|' + Date.now(), { kind: 'drink', n: c && c.d === day ? c.n : 0, goal: 8, every: +(d ?? 0), start: '', end: '', color: '#19b3cf' })
      }
      if (m === mm(a) - 15 && lastWarn.current !== day) { lastWarn.current = day; toast('🍽️ In 15 Minuten ist Mittagspause') }
      // Mittagspause endet NICHT von selbst – nur per Entsperren (mit Passwort)
      if (a && b && m >= mm(a) && m < mm(b) && !mode.current && unk.current !== day && sRef.current?.pwh) void start('pause', false)
    }
    const x = setInterval(eyeTick, 1000), y = setInterval(sched, 2e4)
    return () => { clearInterval(x); clearInterval(y) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, start])

  const finish = async (ok: boolean) => {
    const resolve = ask
    setAsk(null)
    if (!resolve) return
    if (!ok || !pw) return resolve(null)
    const h = await hsh(pw)
    setS((s) => ({ ...s, pwh: h }))
    resolve(h)
  }

  return (
    <GuardCtx.Provider value={{ mode: modeS, eyeOn: eyeOnS, start: (w) => void start(w), eyeSet, awSync, ensurePw }}>
      {children}
      <Dialog open={!!ask} onOpenChange={(o) => !o && void finish(false)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Passwort festlegen</DialogTitle>
            <DialogDescription>Damit entsperrst du Pause und Sperre. Es gilt auch im alten Dashboard.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); void finish(true) }} className="grid gap-4">
            <Input type="password" autoFocus placeholder="Neues Passwort" value={pw} onChange={(e) => setPw(e.target.value)} />
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => void finish(false)}>Abbrechen</Button>
              <Button type="submit" disabled={!pw}>Festlegen</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </GuardCtx.Provider>
  )
}
