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
          { id: '4', title: 'Backup-Test', arch: true, done: true, doneAt: Date.now() - 864e5, cr: Date.now() - 5 * 864e5 },
        ],
        phones: [
          { id: 'p1', name: 'Anna Berger', abt: 'Buchhaltung', ext: '214', mob: '0151 2345678', mail: 'a.berger@example.com' },
          { id: 'p2', name: 'Tom Krause', abt: 'Lager', ext: '330', mob: '', mail: 't.krause@example.com' },
          { id: 'p3', name: 'Empfang', abt: 'Zentrale', ext: '100', mob: '', mail: '' },
        ],
      })
    case 'save_state':
      return null
    case 'printers':
      return { ok: true, items: [
        { name: 'Kyocera 2.OG', offline: false, toner: false, note: '' },
        { name: 'HP Empfang', offline: false, toner: true, note: '' },
        { name: 'Brother Lager', offline: true, toner: false, note: '' },
        { name: 'Kyocera EG', offline: false, toner: false, note: 'Papier fast leer' },
      ] }
    case 'certs': {
      const now = Date.now() / 1e3
      return { ok: true, items: [
        { n: 'Exchange', v: 'mail.example.com', t: 'cert', exp: now + 12 * 86400, cn: 'mail.example.com', iss: 'R11' },
        { n: 'VPN', v: 'vpn.example.com:4443', t: 'cert', exp: now + 90 * 86400 },
        { n: 'example.com', v: 'example.com', t: 'dom', exp: now + 200 * 86400 },
      ] }
    }
    case 'backup_status':
      return { ok: true, items: [
        { h: 'veeam01', job: 'Fileserver täglich', res: 'Success', t: new Date(Date.now() - 6 * 36e5).toISOString() },
        { h: 'veeam01', job: 'SQL stündlich', res: 'Warning', t: new Date(Date.now() - 36e5).toISOString(), msg: 'Job finished with Warning. Job details: Snapshot dauerte länger als erwartet.' },
      ] }
    case 'ad_status':
      return { ok: true, locked: [], exp: [{ u: 'tkrause', n: 'Tom Krause', t: new Date(Date.now() + 30 * 36e5).toISOString() }] }
    case 'net_check':
      return { up: true, ms: 4, ip: '10.0.0.5' }
    case 'news':
      return { ok: true, errors: [], items: [
        { t: 'Kritische Lücke in Veeam Backup & Replication', l: 'https://example.com/1', s: 'heise', d: new Date().toISOString() },
        { t: '[hoch] Mehrere Schwachstellen in Firefox', l: 'https://example.com/2', s: 'BSI', d: new Date(Date.now() - 864e5).toISOString() },
        { t: 'Neue Phishing-Welle gegen Microsoft-365-Konten', l: 'https://example.com/3', s: 'BleepingComputer', d: new Date(Date.now() - 2 * 864e5).toISOString() },
      ] }
    case 'diskstats':
      return { ok: true, items: [
        { name: 'C:', path: 'C:\\', remote: false, ok: true, total: 512e9, used: 301e9, free: 211e9, pct: 58.8 },
        { name: 'Fileserver', path: '\\\\fs01\\d$', remote: true, ok: true, total: 4e12, used: 3.5e12, free: 0.5e12, pct: 87.5 },
        { name: 'Archiv', path: 'P:', remote: true, ok: false, error: 'keine Antwort' },
      ] }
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
