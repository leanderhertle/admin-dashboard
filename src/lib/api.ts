// Brücke zum Python-Backend (app.py, Klasse Api -> window.pywebview.api).
// Im normalen Browser (npm run dev) gibt es kein pywebview: dann liefern Beispieldaten,
// damit sich die Oberfläche auch ohne App bauen und ansehen lässt.

type PyApi = Record<string, (...args: unknown[]) => Promise<unknown>>

declare global {
  interface Window {
    pywebview?: { api: PyApi }
  }
}

let ready: Promise<PyApi | null> | null = null

/** Wartet auf pywebview; nach 2,5 s ohne pywebview -> Browser-Modus mit Beispieldaten. */
export function bridge(): Promise<PyApi | null> {
  if (!ready) {
    ready = new Promise((resolve) => {
      if (window.pywebview?.api) return resolve(window.pywebview.api)
      const done = () => resolve(window.pywebview?.api ?? null)
      window.addEventListener('pywebviewready', done, { once: true })
      setTimeout(done, 2500)
    })
  }
  return ready
}

export const isApp = async () => (await bridge()) !== null

export async function call<T>(name: string, ...args: unknown[]): Promise<T> {
  const api = await bridge()
  if (api && typeof api[name] === 'function') return (await api[name](...args)) as T
  return mock(name, args) as T
}

// ---------- Beispieldaten für den Browser-Modus ----------
function mock(name: string, args: unknown[]): unknown {
  switch (name) {
    case 'version':
      return 'dev'
    case 'load_state':
      return JSON.stringify({
        servers: [
          { id: 'a', name: 'DC01', host: 'dc01', role: 'Domain Controller' },
          { id: 'b', name: 'FS01', host: 'fs01', role: 'Dateiserver' },
          { id: 'c', name: 'SQL02', host: 'sql02', port: 1433, role: 'Datenbank' },
          { id: 'd', name: 'EXCH', host: 'exch', role: 'Mail' },
        ],
        tasks: [
          { id: '1', title: 'Lizenz verlängern', pri: 'Hoch', due: '2026-12-18', items: [{ t: 'Angebot holen', d: true }, { t: 'Bestellen', d: false }] },
          { id: '2', title: 'Drucker 2.OG', text: 'Toner und Trommel prüfen' },
          { id: '3', title: 'AD aufräumen', pri: 'Niedrig' },
        ],
      })
    case 'save_state':
      return null
    case 'upd_get':
      return { repo: 'leanderhertle/admin-dashboard', auto: true, version: 'dev', frozen: false }
    case 'upd_set':
      return { ok: true, repo: 'leanderhertle/admin-dashboard', auto: !!args[0], version: 'dev', frozen: false }
    case 'upd_check':
      // Beispiel, damit Hinweis und Update-Fenster in der Vorschau sichtbar sind
      return {
        ok: true, current: 'dev', latest: '9.9.9', newer: true, date: '', asset: { url: '', name: 'Beispiel.exe', size: 57_000_000 },
        notes: ['Beispiel-Update in der Browser-Vorschau.', 'Installieren geht nur in der installierten App.'],
      }
    case 'upd_install':
      return { ok: false, error: 'Browser-Vorschau' }
    case 'check_servers': {
      const list = (args[0] as { id: string }[]) ?? []
      return list.map((s, i) => ({ id: s.id, up: i !== 2, ms: i !== 2 ? 5 + i * 4 : null }))
    }
    default:
      return null
  }
}
