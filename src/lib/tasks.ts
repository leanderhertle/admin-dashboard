import type { AppState, Task } from './state'

export const PRI: Record<string, number> = { Hoch: 0, Mittel: 1, Niedrig: 2 }
// Farben wie im alten Dashboard (COL in dashboard.html)
export const COL: Record<string, string> = {
  Violett: '#8b7bff', Aqua: '#38e1d0', Amber: '#ffb547', Rot: '#ff5d7a', Blau: '#4aa8ff',
  Grün: '#7bd96b', Orange: '#ff8a3d', Rosa: '#ff7ac8', Gelb: '#ffe14d', Weiß: '#f2f2f7',
}
export const CUSTOM = 'Benutzerdefiniert'
export const colorOf = (t: Task) =>
  t.color === CUSTOM && /^#[0-9a-f]{6}$/i.test(t.cc ?? '') ? t.cc! : COL[t.color ?? ''] ?? COL.Violett
/** Schriftfarbe, die auf der Farbe c lesbar ist */
export const fgOf = (c: string) => {
  const n = parseInt(c.slice(1), 16)
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150 ? '#14122e' : '#fff'
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

/** Ortszeit als 'YYYY-MM-DDTHH:MM' (Format der Erinnerungen im alten Dashboard) */
export const lt = (ms: number) => new Date(ms - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16)

// Erinnerungen: automatisch (1 Tag + 1 Std vorher + zur Fälligkeit), selbst gewählt oder keine
export const RMO = ['automatisch', 'selbst wählen', 'keine'] as const
export type Rm = (typeof RMO)[number]
export const autoRems = (due?: string) => {
  const d = due ? new Date(due).getTime() : NaN
  if (isNaN(d)) return []
  const n = Date.now()
  return [d - 864e5, d - 36e5, d].filter((x) => x > n).map(lt)
}
export const rmOf = (t: Task): Rm => (t.rm as Rm) || ((t.rems ?? []).length ? 'selbst wählen' : 'keine')

export const openTasks = (S: AppState | null) =>
  (S?.tasks ?? [])
    .filter((t) => !t.done && !t.arch)
    .sort((a, b) => {
      // Fälligkeit zuerst (früheste oben), dann Priorität aus älteren Ständen
      const da = a.due ? +new Date(a.due) : Infinity
      const db = b.due ? +new Date(b.due) : Infinity
      if (da !== db) return da - db
      return (PRI[a.pri ?? 'Mittel'] ?? 1) - (PRI[b.pri ?? 'Mittel'] ?? 1)
    })

/** Tage bis zur Fälligkeit (0 = heute, negativ = überfällig), null = kein Datum */
export function dueDays(due?: string): number | null {
  if (!due) return null
  const d = new Date(due.length <= 10 ? due + 'T00:00:00' : due)
  if (isNaN(+d)) return null
  d.setHours(0, 0, 0, 0)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((+d - +today) / 86_400_000)
}

export function dueLabel(due?: string) {
  const days = dueDays(due)
  if (days === null) return null
  const d = new Date(due!.length <= 10 ? due + 'T00:00:00' : due!)
  const time = due!.length > 10 ? ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : ''
  const text =
    (days === 0 ? 'heute' : days === 1 ? 'morgen' : days < 0 ? `seit ${-days} T` : d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })) +
    (days >= 0 ? time : '')
  const late = due!.length > 10 ? +d < Date.now() : days < 0
  return { text, late, soon: !late && days >= 0 && days <= 1 }
}

/** Text wie im alten Dashboard (Popups, Sticky Notes): „heute 09:00“, „morgen 14:00“, „18.12. 09:00“ */
export function dueTxt(t: Task) {
  if (!t.due) return ''
  const d = new Date(t.due)
  if (isNaN(+d)) return ''
  const n = dueDays(t.due)!
  const hh = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  return (n === 0 ? 'heute' : n === 1 ? 'morgen' : n === -1 ? 'gestern' : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })) + ' ' + hh
}

/** Neue Aufgabe: Farbe vorschlagen, die gerade keine offene Aufgabe hat; sonst eine eigene, möglichst weit weg */
export function freeColor(tasks: Task[]): { color: string; cc?: string } {
  const used = tasks.filter((x) => !x.arch)
  const n = new Set(used.map((x) => (x.color && (x.color in COL || x.color === CUSTOM) ? x.color : 'Violett')))
  const f = Object.keys(COL).find((k) => !n.has(k))
  if (f) return { color: f }
  const hue = (h: string) => {
    const r = parseInt(h.slice(1, 3), 16) / 255, g = parseInt(h.slice(3, 5), 16) / 255, b = parseInt(h.slice(5, 7), 16) / 255
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
    if (!d) return null
    const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
    return (x * 60 + 360) % 360
  }
  const hs = used.map((x) => hue(colorOf(x))).filter((v): v is number => v != null)
  let best = 0, bd = -1
  for (let h = 0; h < 360; h += 5) {
    const d = Math.min(...hs.map((v) => Math.min(Math.abs(h - v), 360 - Math.abs(h - v))), 360)
    if (d > bd) { bd = d; best = h }
  }
  const s = 0.85, l = 0.65, a = s * Math.min(l, 1 - l)
  const f2 = (k: number) => {
    const q = (k + best / 30) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(q - 3, 9 - q, 1)))).toString(16).padStart(2, '0')
  }
  return { color: CUSTOM, cc: '#' + f2(0) + f2(8) + f2(4) }
}
