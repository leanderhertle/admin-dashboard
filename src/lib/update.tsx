import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { call } from './api'

// Updates aus GitHub (app.py -> updater.py). Prüft beim Start und alle 6 h, wenn „automatisch“ an ist.
export type UpdCfg = { repo: string; has_token: boolean; auto: boolean; version: string; frozen: boolean }
export type UpdInfo = {
  ok: boolean; error?: string; current?: string; latest?: string; newer?: boolean; notes?: string; date?: string
  asset?: { id: number; name: string; size: number } | null
}
export type UpdProg = { state: 'idle' | 'download' | 'install' | 'error'; done: number; total: number; error: string }

type Ctx = {
  cfg: UpdCfg | null
  info: UpdInfo | null
  checking: boolean
  prog: UpdProg | null
  open: boolean
  setOpen: (v: boolean) => void
  save: (repo: string, token: string | null, auto: boolean) => Promise<{ ok: boolean; error?: string }>
  check: () => Promise<void>
  install: () => Promise<void>
}
const C = createContext<Ctx>(null as unknown as Ctx)

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [cfg, setCfg] = useState<UpdCfg | null>(null)
  const [info, setInfo] = useState<UpdInfo | null>(null)
  const [checking, setChecking] = useState(false)
  const [prog, setProg] = useState<UpdProg | null>(null)
  const [open, setOpen] = useState(false)

  const check = useCallback(async () => {
    setChecking(true)
    try {
      setInfo(await call<UpdInfo>('upd_check'))
    } catch (e) {
      setInfo({ ok: false, error: String(e) })
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    call<UpdCfg>('upd_get').then((c) => {
      setCfg(c)
      if (c?.auto && c.repo && c.has_token) check()
    })
  }, [check])

  useEffect(() => {
    if (!cfg?.auto || !cfg.repo || !cfg.has_token) return
    const id = window.setInterval(check, 6 * 60 * 60 * 1000)
    return () => window.clearInterval(id)
  }, [cfg, check])

  // während des Downloads Fortschritt abfragen
  useEffect(() => {
    if (prog?.state !== 'download') return
    const id = window.setInterval(async () => setProg(await call<UpdProg>('upd_progress')), 400)
    return () => window.clearInterval(id)
  }, [prog?.state])

  const save = async (repo: string, token: string | null, auto: boolean) => {
    const r = await call<UpdCfg & { ok: boolean; error?: string }>('upd_set', repo, token, auto)
    if (r?.ok) setCfg(r)
    return r ?? { ok: false, error: 'keine Antwort' }
  }

  const install = async () => {
    const r = await call<{ ok: boolean; error?: string }>('upd_install')
    if (r?.ok) setProg({ state: 'download', done: 0, total: info?.asset?.size ?? 0, error: '' })
    else setProg({ state: 'error', done: 0, total: 0, error: r?.error ?? 'unbekannter Fehler' })
  }

  return <C.Provider value={{ cfg, info, checking, prog, open, setOpen, save, check, install }}>{children}</C.Provider>
}

export const useUpdate = () => useContext(C)
