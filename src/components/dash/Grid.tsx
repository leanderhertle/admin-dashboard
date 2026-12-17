import { useEffect, useRef, useState, type ReactNode } from 'react'
import { GripHorizontal, Layers, Plus, RotateCcw, X } from 'lucide-react'
import {
  Cloud, Folder, Home, Inbox, LayoutGrid, LineChart, Phone, Server, Star, Users, type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAppState } from '@/lib/state'
import { COLS, DEFAULT_VIEWS, ROWS, fits, freeSpot, tid, viewsOf, type Tile, type View } from '@/lib/views'
import { cn } from '@/lib/utils'
import { Hero } from './Hero'
import { ServerCard } from './ServerCard'
import { WeatherCard } from './WeatherCard'
import { DueCard } from './DueCard'
import { DayGauge } from './DayGauge'
import { TasksCard } from './TasksCard'
import { LatencyCard } from './LatencyCard'
import { MailCard } from './MailCard'
import { CalendarCard } from './CalendarCard'
import { PhonesCard } from './PhonesCard'
import { PrintersCard } from './PrintersCard'
import { DrivesCard } from './DrivesCard'
import { AdCard, BackupCard, CertsCard, NetCard, NewsCard, PasswordCard, SnippetsCard } from './ItCards'

// ---------- Kachel-Katalog ----------
type W = { name: string; hint: string; w: number; h: number; el: (ver: string) => ReactNode }
const H = 'h-full'
export const WIDGETS: Record<string, W> = {
  hero: { name: 'Uhr und Begrüßung', hint: 'Große Uhr mit Datum und Wetter', w: 12, h: 2, el: (v) => <Hero version={v} /> },
  server: { name: 'Server', hint: 'Erreichbarkeit der Server', w: 3, h: 2, el: () => <ServerCard /> },
  weather: { name: 'Wetter', hint: 'Aktuell und Vorhersage', w: 3, h: 2, el: () => <WeatherCard /> },
  due: { name: 'Fällig', hint: 'Was heute und bald ansteht', w: 3, h: 2, el: () => <DueCard /> },
  day: { name: 'Arbeitstag', hint: 'Fortschritt des Arbeitstags', w: 3, h: 4, el: () => <DayGauge /> },
  tasks: { name: 'Aufgaben', hint: 'Offene Aufgaben mit Erinnerungen', w: 5, h: 2, el: () => <TasksCard /> },
  latency: { name: 'Antwortzeiten', hint: 'Verlauf der Server-Antwortzeiten', w: 4, h: 2, el: () => <LatencyCard /> },
  mail: { name: 'Posteingang', hint: 'Outlook-Mails', w: 4, h: 4, el: () => <MailCard className={H} /> },
  cal: { name: 'Kalender', hint: 'Outlook-Woche', w: 8, h: 4, el: () => <CalendarCard className={H} /> },
  phones: { name: 'Telefonliste', hint: 'Durchsuchbar, Klick kopiert', w: 6, h: 4, el: () => <PhonesCard className={H} /> },
  printers: { name: 'Drucker', hint: 'Status vom Druckserver', w: 3, h: 2, el: () => <PrintersCard className={H} /> },
  drives: { name: 'Laufwerke', hint: 'Belegung der Freigaben', w: 3, h: 2, el: () => <DrivesCard className={H} /> },
  certs: { name: 'Zertifikate', hint: 'Ablaufdaten', w: 3, h: 2, el: () => <CertsCard className={H} /> },
  backup: { name: 'Backup', hint: 'Letzte Sicherungen', w: 3, h: 2, el: () => <BackupCard className={H} /> },
  ad: { name: 'Active Directory', hint: 'Gesperrte Konten', w: 3, h: 2, el: () => <AdCard className={H} /> },
  net: { name: 'Netzwerk', hint: 'Ping, Ports, Subnetz-Rechner', w: 3, h: 2, el: () => <NetCard className={H} /> },
  pw: { name: 'Passwort-Generator', hint: 'Sichere Passwörter', w: 3, h: 2, el: () => <PasswordCard className={H} /> },
  snip: { name: 'Textbausteine', hint: 'Klick kopiert', w: 3, h: 2, el: () => <SnippetsCard className={H} /> },
  news: { name: 'IT-News', hint: 'Meldungen aus deinen Quellen', w: 3, h: 4, el: () => <NewsCard className={H} /> },
}

export const ICONS: Record<string, LucideIcon> = {
  home: Home, inbox: Inbox, server: Server, phone: Phone, grid: LayoutGrid, star: Star, chart: LineChart, users: Users, folder: Folder, cloud: Cloud,
}

// ---------- Ansichten speichern ----------
export function useViews() {
  const { S, update } = useAppState()
  const views = viewsOf(S)
  const save = (fn: (v: View[]) => View[]) => update((s) => ({ ...s, rvw: fn(viewsOf(s)) }))
  const setTiles = (vid: string, fn: (t: Tile[]) => Tile[]) => save((vs) => vs.map((v) => (v.id === vid ? { ...v, tiles: fn(v.tiles) } : v)))
  return { views, save, setTiles }
}

// ---------- Raster ----------
type Drag = { id: string; mode: 'move' | 'size'; sx: number; sy: number; o: Tile; p: Tile }

export function ViewGrid({ view, edit, ver, onAdd }: { view: View; edit: boolean; ver: string; onAdd: (stackOn?: string) => void }) {
  const { setTiles } = useViews()
  const ref = useRef<HTMLElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)

  const cell = () => {
    const r = ref.current!.getBoundingClientRect()
    const gap = 16
    return { cw: (r.width + gap) / COLS, ch: (r.height + gap) / ROWS }
  }
  const down = (e: React.PointerEvent, t: Tile, mode: Drag['mode']) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag({ id: t.id, mode, sx: e.clientX, sy: e.clientY, o: t, p: t })
  }
  const move = (e: React.PointerEvent) => {
    if (!drag) return
    const { cw, ch } = cell()
    const dx = Math.round((e.clientX - drag.sx) / cw)
    const dy = Math.round((e.clientY - drag.sy) / ch)
    const o = drag.o
    const p =
      drag.mode === 'move'
        ? { ...o, x: Math.max(0, Math.min(COLS - o.w, o.x + dx)), y: Math.max(0, Math.min(ROWS - o.h, o.y + dy)) }
        : { ...o, w: Math.max(1, Math.min(COLS - o.x, o.w + dx)), h: Math.max(1, Math.min(ROWS - o.y, o.h + dy)) }
    if (p.x !== drag.p.x || p.y !== drag.p.y || p.w !== drag.p.w || p.h !== drag.p.h) setDrag({ ...drag, p })
  }
  const up = () => {
    if (!drag) return
    const p = drag.p
    if (fits(p, view.tiles)) setTiles(view.id, (ts) => ts.map((t) => (t.id === p.id ? p : t)))
    setDrag(null)
  }
  const ok = drag ? fits(drag.p, view.tiles) : true
  const remove = (id: string) => setTiles(view.id, (ts) => ts.filter((t) => t.id !== id))
  const setOn = (id: string, on: number) => setTiles(view.id, (ts) => ts.map((t) => (t.id === id ? { ...t, on } : t)))
  const dropTab = (id: string, k: string) =>
    setTiles(view.id, (ts) => ts.map((t) => (t.id === id ? { ...t, ks: t.ks.filter((x) => x !== k), on: 0 } : t)))

  return (
    <main
      ref={ref}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => setDrag(null)}
      className="relative grid min-h-0 flex-1 gap-4"
      style={{ gridTemplateColumns: `repeat(${COLS},minmax(0,1fr))`, gridTemplateRows: `repeat(${ROWS},minmax(0,1fr))` }}
    >
      {edit &&
        Array.from({ length: COLS * ROWS }, (_, i) => (
          <div
            key={'c' + i}
            className="rounded-2xl border border-dashed border-white/[.07]"
            style={{ gridColumn: (i % COLS) + 1, gridRow: Math.floor(i / COLS) + 1 }}
          />
        ))}
      {view.tiles.map((t) => {
        const r = drag?.id === t.id ? drag.p : t
        const ks = t.ks.filter((k) => WIDGETS[k])
        const on = Math.min(t.on ?? 0, Math.max(0, ks.length - 1))
        const k = ks[on]
        return (
          <div
            key={t.id}
            className={cn('relative flex min-h-0 min-w-0 flex-col gap-2', drag?.id === t.id && 'z-20')}
            style={{ gridColumn: `${r.x + 1} / span ${r.w}`, gridRow: `${r.y + 1} / span ${r.h}` }}
          >
            {ks.length > 1 && (
              <div className="flex shrink-0 gap-1.5 overflow-x-auto">
                {ks.map((x, i) => (
                  <button
                    key={x}
                    onClick={() => setOn(t.id, i)}
                    className={cn(
                      'flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-xs',
                      i === on ? 'bg-[var(--ink)] text-[#14110e]' : 'gloss text-[var(--ink-2)] hover:text-[var(--ink)]',
                    )}
                  >
                    {WIDGETS[x].name}
                    {edit && (
                      <X className="size-3 opacity-60 hover:opacity-100" onClick={(e) => (e.stopPropagation(), dropTab(t.id, x))} />
                    )}
                  </button>
                ))}
              </div>
            )}
            <div className="min-h-0 flex-1 [&>*]:h-full [&>*]:min-h-0">{k ? WIDGETS[k].el(ver) : null}</div>
            {edit && (
              <div
                className={cn(
                  'absolute inset-0 z-10 flex flex-col rounded-[22px] bg-[#0b0908]/55 ring-2 backdrop-blur-[2px]',
                  drag?.id === t.id ? (ok ? 'ring-[var(--glut)]' : 'ring-red-500') : 'ring-white/15',
                )}
              >
                <div
                  onPointerDown={(e) => down(e, t, 'move')}
                  className="flex cursor-grab items-center gap-2 rounded-t-[22px] px-3 py-2 active:cursor-grabbing"
                >
                  <GripHorizontal className="size-4 text-[var(--ink-2)]" />
                  <span className="truncate text-sm font-medium text-[var(--ink)]">{ks.map((x) => WIDGETS[x].name).join(' · ') || 'Leer'}</span>
                  <span className="ml-auto flex gap-1" onPointerDown={(e) => e.stopPropagation()}>
                    <button title="Weitere Kachel als Reiter stapeln" onClick={() => onAdd(t.id)} className="grid size-7 place-items-center rounded-full bg-white/10 hover:bg-white/20">
                      <Layers className="size-3.5" />
                    </button>
                    <button title="Kachel entfernen" onClick={() => remove(t.id)} className="grid size-7 place-items-center rounded-full bg-white/10 hover:bg-red-500/70">
                      <X className="size-3.5" />
                    </button>
                  </span>
                </div>
                <div className="flex-1 cursor-grab active:cursor-grabbing" onPointerDown={(e) => down(e, t, 'move')} />
                <div
                  title="Größe ändern"
                  onPointerDown={(e) => down(e, t, 'size')}
                  className="absolute right-1.5 bottom-1.5 size-5 cursor-nwse-resize rounded-br-[18px] border-r-[3px] border-b-[3px] border-[var(--glut)]"
                />
                <span className="absolute bottom-2 left-3 text-xs text-[var(--ink-3)]">{r.w} × {r.h}</span>
              </div>
            )}
          </div>
        )
      })}
    </main>
  )
}

// ---------- Kachel hinzufügen / stapeln ----------
export function AddTileDialog({ view, stackOn, open, onClose }: { view: View; stackOn?: string; open: boolean; onClose: () => void }) {
  const { setTiles } = useViews()
  const used = new Set(view.tiles.flatMap((t) => t.ks))
  const target = view.tiles.find((t) => t.id === stackOn)
  const pick = (k: string) => {
    if (target) {
      setTiles(view.id, (ts) => ts.map((t) => (t.id === target.id ? { ...t, ks: [...t.ks.filter((x) => x !== k), k], on: t.ks.length } : t)))
      return onClose()
    }
    const w = WIDGETS[k]
    const spot = freeSpot(view.tiles, w.w, w.h)
    if (!spot) return alert('Kein Platz mehr frei. Mach eine Kachel kleiner oder staple die neue als Reiter auf eine bestehende.')
    setTiles(view.id, (ts) => [...ts, { id: tid(), ks: [k], ...spot }])
    onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{target ? 'Als Reiter stapeln' : 'Kachel hinzufügen'}</DialogTitle>
          <DialogDescription>
            {target ? 'Die gewählte Kachel teilt sich den Platz mit der bestehenden, umgeschaltet wird über Reiter.' : 'Die Kachel kommt auf den ersten freien Platz. Danach kannst du sie verschieben und in der Größe ändern.'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(WIDGETS).map(([k, w]) => (
            <button
              key={k}
              onClick={() => pick(k)}
              disabled={!!target?.ks.includes(k)}
              className="gloss flex flex-col items-start rounded-2xl px-3.5 py-2.5 text-left hover:ring-1 hover:ring-[var(--glut)] disabled:opacity-40"
            >
              <span className="flex w-full items-center text-sm font-medium text-[var(--ink)]">
                {w.name}
                {used.has(k) && <span className="ml-auto text-[10px] font-normal text-[var(--ink-3)]">schon da</span>}
              </span>
              <span className="text-xs text-[var(--ink-2)]">{w.hint}</span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------- Ansicht anlegen / umbenennen / löschen ----------
export function ViewDialog({ view, open, onClose, onPick }: { view: View | null; open: boolean; onClose: () => void; onPick: (id: string) => void }) {
  const { views, save } = useViews()
  const [name, setName] = useState('')
  const [icon, setIcon] = useState('grid')
  useEffect(() => {
    if (!open) return
    setName(view?.name ?? 'Neue Ansicht')
    setIcon(view?.icon ?? 'grid')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const ok = () => {
    const n = name.trim() || 'Ansicht'
    if (view) save((vs) => vs.map((v) => (v.id === view.id ? { ...v, name: n, icon } : v)))
    else {
      const id = 'v' + tid()
      save((vs) => [...vs, { id, name: n, icon, tiles: [] }])
      onPick(id)
    }
    onClose()
  }
  const del = () => {
    if (!view || !confirm(`Ansicht „${view.name}“ mit allen Kacheln löschen?`)) return
    const rest = views.filter((v) => v.id !== view.id)
    save(() => rest)
    onPick(rest[0].id)
    onClose()
  }
  const reset = () => {
    const d = DEFAULT_VIEWS.find((v) => v.id === view?.id)
    if (!d || !confirm('Kacheln dieser Ansicht auf den Ausgangszustand zurücksetzen?')) return
    save((vs) => vs.map((v) => (v.id === d.id ? { ...v, tiles: d.tiles } : v)))
    onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{view ? 'Ansicht bearbeiten' : 'Neue Ansicht'}</DialogTitle>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), ok())}>
          <div className="grid gap-1.5">
            <Label htmlFor="vname">Name</Label>
            <Input id="vname" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <div className="grid gap-1.5">
            <Label>Symbol</Label>
            <div className="flex flex-wrap gap-2">
              {Object.entries(ICONS).map(([k, I]) => (
                <button
                  type="button"
                  key={k}
                  onClick={() => setIcon(k)}
                  className={cn('grid size-10 place-items-center rounded-full', icon === k ? 'bg-[var(--ink)] text-[#14110e]' : 'gloss text-[var(--ink-2)]')}
                >
                  <I className="size-4" />
                </button>
              ))}
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex gap-2">
              {view && views.length > 1 && (
                <Button type="button" variant="ghost" className="text-red-400" onClick={del}>
                  Löschen
                </Button>
              )}
              {view && DEFAULT_VIEWS.some((v) => v.id === view.id) && (
                <Button type="button" variant="ghost" onClick={reset}>
                  <RotateCcw /> Zurücksetzen
                </Button>
              )}
            </div>
            <Button type="submit">
              {view ? 'Speichern' : <><Plus /> Anlegen</>}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
