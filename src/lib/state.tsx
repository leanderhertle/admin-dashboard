import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { call } from './api'

// Zustand wie im alten Dashboard (state.json = Objekt S). Unbekannte Felder bleiben beim
// Speichern erhalten, damit nichts verloren geht, was die React-Version noch nicht kennt.

export type Server = { id: string; name: string; host: string; port?: number | string; role?: string; done?: boolean }
export type TaskItem = { t: string; d?: boolean }
export type Task = {
  id: string
  title?: string
  text?: string
  items?: TaskItem[]
  pri?: string
  color?: string
  cc?: string
  due?: string
  rm?: string
  rems?: string[]
  cr?: number
  done?: boolean
  doneAt?: number
  arch?: boolean
}
export type Phone = { id: string; name: string; abt?: string; ext?: string; mob?: string; mail?: string }
export type AppState = { servers?: Server[]; tasks?: Task[]; phones?: Phone[]; notes?: Record<string, object>; [k: string]: unknown }

type Ctx = { S: AppState | null; update: (fn: (s: AppState) => AppState) => void }
const StateCtx = createContext<Ctx>({ S: null, update: () => {} })

export function StateProvider({ children }: { children: ReactNode }) {
  const [S, setS] = useState<AppState | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    call<string>('load_state').then((j) => {
      let s: AppState = {}
      try {
        s = (j && JSON.parse(j)) || {}
      } catch {
        s = {}
      }
      setS(s)
    })
  }, [])

  const update = useCallback((fn: (s: AppState) => AppState) => {
    setS((prev) => {
      if (!prev) return prev
      const next = fn(prev)
      window.clearTimeout(timer.current)
      // kurz sammeln, dann speichern (app.py schreibt sicher über eine Hilfsdatei)
      timer.current = window.setTimeout(() => call('save_state', JSON.stringify(next)), 400)
      return next
    })
  }, [])

  return <StateCtx.Provider value={{ S, update }}>{children}</StateCtx.Provider>
}

export const useAppState = () => useContext(StateCtx)
