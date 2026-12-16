import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { call } from './api'
import { useAppState, type Server } from './state'

// Server-Prüfung einmal zentral (alle 30 s wie im alten Dashboard); mehrere Karten lesen daraus.
export type Res = { id: string; up: boolean; ms: number | null; at: number }
export const HIST = 24 // Messungen je Server (24 × 30 s = 12 min)

type Ctx = { servers: Server[]; hist: Record<string, Res[]>; last: (id: string) => Res | undefined }
const C = createContext<Ctx>({ servers: [], hist: {}, last: () => undefined })

export function ServersProvider({ children }: { children: ReactNode }) {
  const { S } = useAppState()
  const servers = S?.servers
  const [hist, setHist] = useState<Record<string, Res[]>>({})

  useEffect(() => {
    if (!servers?.length) return
    let alive = true
    const check = async () => {
      try {
        const r = await call<Omit<Res, 'at'>[]>('check_servers', servers)
        if (!alive || !r) return
        const at = Date.now()
        setHist((prev) => {
          const next = { ...prev }
          for (const x of r) next[x.id] = [...(prev[x.id] ?? []), { ...x, at }].slice(-HIST)
          return next
        })
      } catch {
        /* nächster Versuch in 30 s */
      }
    }
    check()
    const id = window.setInterval(check, 30_000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [servers])

  const last = (id: string) => {
    const h = hist[id]
    return h ? h[h.length - 1] : undefined
  }
  return <C.Provider value={{ servers: servers ?? [], hist, last }}>{children}</C.Provider>
}

export const useServers = () => useContext(C)
