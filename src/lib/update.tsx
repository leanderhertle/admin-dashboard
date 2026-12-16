import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { call } from './api'

// Updates aus dem öffentlichen GitHub-Repository (app.py -> updater.py), Vorbild mortel:
// 4 s nach dem Start (und danach alle 6 h) prüfen, wenn „automatisch“ an ist; neue Version -> Hinweis unten rechts
// mit „Installieren“. Installiert wird nur nach Klick.
export type UpdCfg = { repo: string; auto: boolean; version: string; frozen: boolean }
export type UpdInfo = {
  ok: boolean; error?: string; current?: string; latest?: string; newer?: boolean; notes?: string[]; date?: string
  asset?: { url: string; name: string; size: number } | null
}
export type UpdProg = { state: 'idle' | 'download' | 'verify' | 'install' | 'error'; done: number; total: number; error: string }

type Ctx = {
  cfg: UpdCfg | null
  info: UpdInfo | null
  checking: boolean
  prog: UpdProg | null
  open: boolean
  setOpen: (v: boolean) => void
  newsOpen: boolean
  setNewsOpen: (v: boolean) => void
  setAuto: (auto: boolean) => Promise<void>
  check: () => Promise<UpdInfo | null>
  install: () => Promise<void>
}
const C = createContext<Ctx>(null as unknown as Ctx)

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [cfg, setCfg] = useState<UpdCfg | null>(null)
  const [info, setInfo] = useState<UpdInfo | null>(null)
  const [checking, setChecking] = useState(false)
  const [prog, setProg] = useState<UpdProg | null>(null)
  const [open, setOpen] = useState(false)
  const [newsOpen, setNewsOpen] = useState(false)
  const toasted = useRef('')

  const check = useCallback(async () => {
    setChecking(true)
    try {
      const i = await call<UpdInfo>('upd_check')
      setInfo(i)
      return i
    } catch (e) {
      setInfo({ ok: false, error: String(e) })
      return null
    } finally {
      setChecking(false)
    }
  }, [])

  const install = useCallback(async () => {
    setOpen(true) // Fortschritt im Update-Fenster zeigen
    const r = await call<{ ok: boolean; error?: string }>('upd_install')
    if (r?.ok) setProg({ state: 'download', done: 0, total: 0, error: '' })
    else setProg({ state: 'error', done: 0, total: 0, error: r?.error ?? 'unbekannter Fehler' })
  }, [])

  // automatische Prüfung: Hinweis nur einmal je Version
  const autoCheck = useCallback(async () => {
    const i = await check()
    if (!i?.ok || !i.newer || !i.latest || toasted.current === i.latest) return
    toasted.current = i.latest
    toast(`Admin Dashboard ${i.latest} ist da`, {
      description: i.notes?.[0] ?? 'Eine neue Version ist verfügbar.',
      duration: Infinity,
      action: { label: 'Installieren', onClick: () => void install() },
      cancel: { label: 'Details', onClick: () => setOpen(true) },
    })
  }, [check, install])

  useEffect(() => {
    call<UpdCfg>('upd_get').then((c) => setCfg(c))
  }, [])

  useEffect(() => {
    if (!cfg?.auto) return
    const t = window.setTimeout(autoCheck, 4000)
    const id = window.setInterval(autoCheck, 6 * 60 * 60 * 1000)
    return () => {
      window.clearTimeout(t)
      window.clearInterval(id)
    }
  }, [cfg?.auto, autoCheck])

  // während Download und Prüfung Fortschritt abfragen
  useEffect(() => {
    if (prog?.state !== 'download' && prog?.state !== 'verify') return
    const id = window.setInterval(async () => setProg(await call<UpdProg>('upd_progress')), 400)
    return () => window.clearInterval(id)
  }, [prog?.state])

  const setAuto = async (auto: boolean) => {
    const r = await call<UpdCfg & { ok: boolean }>('upd_set', auto)
    if (r?.ok) setCfg(r)
  }

  return (
    <C.Provider value={{ cfg, info, checking, prog, open, setOpen, newsOpen, setNewsOpen, setAuto, check, install }}>
      {children}
    </C.Provider>
  )
}

export const useUpdate = () => useContext(C)
