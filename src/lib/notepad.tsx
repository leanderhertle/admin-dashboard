import { useEffect } from 'react'
import { toast } from 'sonner'
import { call, isApp } from './api'
import { useAppState } from './state'

/** Notizblock (Fenster baut app.py): Strg+Shift+N registrieren und den letzten Zustand wiederherstellen. Unsichtbar. */
export function NotepadKey() {
  const { S } = useAppState()
  const loaded = !!S
  useEffect(() => {
    if (!loaded) return
    void (async () => {
      if (!(await isApp())) return
      const r = await call<{ ok: boolean; error?: string }>('set_hotkey', 'Strg+Shift+N', 'np')
      if (r && !r.ok) toast('Notizblock-Kürzel Strg+Shift+N: ' + r.error)
      await call('np_restore')
    })()
  }, [loaded])
  return null
}
