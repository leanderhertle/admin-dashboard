import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { call, isApp } from './api'
import { useAppState } from './state'

// Sperre (Strg+Shift+L, änderbar über S.hk) und Pause (Strg+Shift+P), wie im alten Dashboard.
// Das Abdecken aller Monitore macht app.py (cover_screens, Abdeckfenster mit der alten Oberfläche).
// Das Passwort prüft dieses Fenster: app.py ruft __covTry/__covUnlock, wenn auf der Abdeckung getippt wird.
// Passwort-Hash S.pwh ist derselbe wie im alten Dashboard (SHA-256 von "adm" + Passwort).

declare global {
  interface Window {
    __hkLock?: () => void
    __hkPz?: () => void
    __covIn?: (() => void) | null
    __covTry?: (p: string) => void
    __covUnlock?: (p: string) => void
  }
}

const PZ_MIN = 50
const DEFAULT_HK = 'Strg+Shift+L'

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

const bisText = (end: number) => 'bis ' + new Date(end).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr'

/** Unsichtbar bis auf den Dialog „Passwort festlegen“ (nur nötig, wenn noch keins gespeichert ist). */
export function LockKeys() {
  const { S, update } = useAppState()
  const sRef = useRef(S)
  sRef.current = S
  const mode = useRef<null | 'pause' | 'lock'>(null)
  const pzEnd = useRef(0)
  const [ask, setAsk] = useState<null | ((pwh: string | null) => void)>(null)
  const [pw, setPw] = useState('')

  /** gespeicherten Hash liefern oder erst ein Passwort festlegen lassen */
  const ensurePw = useCallback(async (): Promise<string | null> => {
    const have = sRef.current?.pwh as string | undefined
    if (have) return have
    return new Promise((resolve) => {
      setPw('')
      setAsk(() => resolve)
    })
  }, [])

  const cover = useCallback((on: boolean) => {
    const s = sRef.current ?? {}
    const lock = mode.current === 'lock'
    void call('cover_screens', on, {
      lock,
      pw: !!s.pwh,
      bis: !lock && pzEnd.current ? bisText(pzEnd.current) : '',
      lauf: (s.lauf as string) || '',
      bg: (s.bg as string) || '',
    })
  }, [])

  const start = useCallback(
    async (what: 'pause' | 'lock') => {
      if (mode.current === 'lock') return
      if (mode.current === 'pause' && what === 'pause') return
      if (!(await ensurePw())) return
      if (what === 'pause') pzEnd.current = Date.now() + PZ_MIN * 60_000
      mode.current = what
      cover(true) // ist schon abgedeckt (Pause -> Sperre), aktualisiert app.py nur die Anzeige
    },
    [cover, ensurePw],
  )

  const unlock = useCallback(() => {
    if (!mode.current) return
    mode.current = null
    pzEnd.current = 0
    void call('cover_screens', false)
  }, [])

  // Funktionen, die app.py per evaluate_js aufruft
  useEffect(() => {
    window.__hkLock = () => void start('lock')
    window.__hkPz = () => void start('pause')
    window.__covIn = null // altes Dashboard schaltete hier auf Pausenansicht um; die React-Seite bleibt, wie sie ist
    window.__covTry = async (p) => {
      const h = sRef.current?.pwh
      if (p && h && mode.current && (await hsh(p)) === h) unlock()
    }
    window.__covUnlock = async (p) => {
      const h = sRef.current?.pwh
      if (h && (await hsh(p || '')) !== h) return void call('cover_bad')
      unlock()
    }
  }, [start, unlock])

  // Tastenkürzel systemweit registrieren (einmal, sobald der Zustand geladen ist)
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
    })()
  }, [loaded])

  const finish = async (ok: boolean) => {
    const resolve = ask
    setAsk(null)
    if (!resolve) return
    if (!ok || !pw) return resolve(null)
    const h = await hsh(pw)
    update((s) => ({ ...s, pwh: h }))
    sRef.current = { ...(sRef.current ?? {}), pwh: h }
    resolve(h)
  }

  return (
    <Dialog open={!!ask} onOpenChange={(o) => !o && void finish(false)}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Passwort festlegen</DialogTitle>
          <DialogDescription>Damit entsperrst du Pause und Sperre. Es gilt auch im alten Dashboard.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void finish(true)
          }}
          className="grid gap-4"
        >
          <Input type="password" autoFocus placeholder="Neues Passwort" value={pw} onChange={(e) => setPw(e.target.value)} />
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => void finish(false)}>
              Abbrechen
            </Button>
            <Button type="submit" disabled={!pw}>
              Festlegen
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
