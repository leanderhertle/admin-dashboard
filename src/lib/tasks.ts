import type { AppState, Task } from './state'

export const PRI: Record<string, number> = { Hoch: 0, Mittel: 1, Niedrig: 2 }
// Farben wie im alten Dashboard (COL in dashboard.html)
export const COL: Record<string, string> = {
  Violett: '#8b7bff', Aqua: '#38e1d0', Amber: '#ffb547', Rot: '#ff5d7a', Blau: '#4aa8ff',
  Grün: '#7bd96b', Orange: '#ff8a3d', Rosa: '#ff7ac8', Gelb: '#ffe14d', Weiß: '#f2f2f7',
}
export const colorOf = (t: Task & { cc?: string }) =>
  t.color === 'Benutzerdefiniert' && /^#[0-9a-f]{6}$/i.test(t.cc ?? '') ? t.cc! : COL[t.color ?? ''] ?? '#a39b91'

export const openTasks = (S: AppState | null) =>
  (S?.tasks ?? []).filter((t) => !t.done && !t.arch).sort((a, b) => (PRI[a.pri ?? 'Mittel'] ?? 1) - (PRI[b.pri ?? 'Mittel'] ?? 1))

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
  const text =
    days === 0 ? 'heute' : days === 1 ? 'morgen' : days < 0 ? `seit ${-days} T` : d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })
  return { text, late: days < 0, soon: days >= 0 && days <= 1 }
}
