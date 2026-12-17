// Ansichten für den Raster-Editor: jede Ansicht ist ein 12×6-Raster mit Kacheln.
// Gespeichert in S.rvw (eigenes Feld, das alte Dashboard nutzt ein anderes Format), aktive Ansicht in S.rpg.

export const COLS = 12
export const ROWS = 6

export type Tile = { id: string; ks: string[]; on?: number; x: number; y: number; w: number; h: number }
export type View = { id: string; name: string; icon: string; tiles: Tile[] }

let n = 0
export const tid = () => Date.now().toString(36) + (n++).toString(36)
const t = (k: string, x: number, y: number, w: number, h: number): Tile => ({ id: k + x + y, ks: [k], x, y, w, h })

export const DEFAULT_VIEWS: View[] = [
  {
    id: 'home', name: 'Übersicht', icon: 'home',
    tiles: [t('hero', 0, 0, 12, 2), t('server', 0, 2, 3, 2), t('weather', 3, 2, 3, 2), t('due', 6, 2, 3, 2), t('day', 9, 2, 3, 4), t('tasks', 0, 4, 5, 2), t('latency', 5, 4, 4, 2)],
  },
  { id: 'mail', name: 'Mail und Kalender', icon: 'inbox', tiles: [t('mail', 0, 0, 4, 6), t('cal', 4, 0, 8, 6)] },
  {
    id: 'it', name: 'IT-Tools', icon: 'server',
    tiles: [
      t('server', 0, 0, 3, 2), t('certs', 3, 0, 3, 2), t('backup', 6, 0, 3, 2), t('news', 9, 0, 3, 6),
      t('printers', 0, 2, 3, 2), t('drives', 3, 2, 3, 2), t('ad', 6, 2, 3, 2),
      t('net', 0, 4, 3, 2), t('pw', 3, 4, 3, 2), t('snip', 6, 4, 3, 2),
    ],
  },
  { id: 'tel', name: 'Telefonliste', icon: 'phone', tiles: [t('phones', 0, 0, 8, 6), t('tasks', 8, 0, 4, 6)] },
]

export const viewsOf = (S: Record<string, unknown> | null | undefined): View[] => {
  const v = S?.rvw as View[] | undefined
  return Array.isArray(v) && v.length ? v : DEFAULT_VIEWS
}

export const overlaps = (a: Tile, b: Tile) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
export const fits = (r: Tile, others: Tile[]) =>
  r.x >= 0 && r.y >= 0 && r.w >= 1 && r.h >= 1 && r.x + r.w <= COLS && r.y + r.h <= ROWS && !others.some((o) => o.id !== r.id && overlaps(r, o))

/** freien Platz für eine neue Kachel suchen (erst gewünschte Größe, dann kleiner) */
export function freeSpot(tiles: Tile[], w = 3, h = 2): { x: number; y: number; w: number; h: number } | null {
  for (const [ww, hh] of [[w, h], [3, 2], [2, 2], [2, 1], [1, 1]])
    for (let y = 0; y + hh <= ROWS; y++)
      for (let x = 0; x + ww <= COLS; x++) if (fits({ id: '', ks: [], x, y, w: ww, h: hh }, tiles)) return { x, y, w: ww, h: hh }
  return null
}
