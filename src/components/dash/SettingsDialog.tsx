import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { call, isApp } from '@/lib/api'
import { hsh } from '@/lib/lock'
import { useAppState } from '@/lib/state'

// Einstellungen wie im alten Dashboard (cfg()). Gleiche Felder in state.json, damit beide Versionen sie verstehen.
// Noch nicht hier (kommt mit Etappe 3): Trink-Erinnerung, Augenschutz, Auto-Sperre, untere Leiste, Netz-Browser.

type Br = { a: string; b: string; d: number }
type Wz = { a: string; b: string }
const Ctx = createContext<{ open: () => void }>({ open: () => {} })
export const useSettings = () => useContext(Ctx)

const hm = /^\d{1,2}:\d{2}$/

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="grid gap-0.5">
        <Label>{label}</Label>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { S, update } = useAppState()
  const [open, setOpen] = useState(false)
  const [as, setAs] = useState<boolean | null>(null)
  const [v, setV] = useState({ la: '12:00', lb: '12:30', wa: '07:30', wb: '16:30', hk: 'Strg+Shift+L', lauf: '', tre: true, trm: 10, pw: '' })

  useEffect(() => {
    if (!open) return
    const br = ((S?.br as Br | undefined) ?? { a: '12:00', b: '12:30', d: 0 }) as Br
    const wz = ((S?.wz as Wz | undefined) ?? { a: '07:30', b: '16:30' }) as Wz
    setV({ la: br.a, lb: br.b, wa: wz.a, wb: wz.b, hk: (S?.hk as string | undefined) ?? 'Strg+Shift+L', lauf: (S?.lauf as string) ?? '', tre: S?.tre !== 0, trm: (S?.trm as number | undefined) ?? 10, pw: '' })
    setAs(null)
    void (async () => {
      if (!(await isApp())) return
      const r = await call<{ ok: boolean; on?: boolean }>('autostart')
      if (r?.ok) setAs(!!r.on)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const save = async () => {
    if (![v.la, v.lb, v.wa, v.wb].every((x) => hm.test(x))) return void toast('Bitte Uhrzeiten als HH:MM eingeben.')
    const pwh = v.pw ? await hsh(v.pw) : undefined
    const hkOld = (S?.hk as string | undefined) ?? 'Strg+Shift+L'
    update((s) => ({
      ...s,
      br: { ...((s.br as Br | undefined) ?? { d: 0 }), a: v.la, b: v.lb },
      wz: { a: v.wa, b: v.wb },
      hk: v.hk.trim(),
      lauf: v.lauf,
      tre: v.tre ? 1 : 0,
      trm: Math.max(0, Math.round(v.trm) || 0),
      ...(pwh ? { pwh } : {}),
    }))
    if (v.hk.trim() !== hkOld && (await isApp())) {
      const r = await call<{ ok: boolean; error?: string }>('set_hotkey', v.hk.trim(), 'lock')
      if (r && !r.ok) toast('Tastenkürzel: ' + r.error)
    }
    setOpen(false)
    toast('Gespeichert')
  }

  const setAuto = async (on: boolean) => {
    const r = await call<{ ok: boolean; on?: boolean; error?: string }>('autostart', on)
    if (r?.ok) setAs(!!r.on)
    else toast('Autostart nicht änderbar: ' + (r?.error ?? '?'))
  }

  return (
    <Ctx.Provider value={{ open: () => setOpen(true) }}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Einstellungen</DialogTitle>
            <DialogDescription>Gilt für die React-Version. Hintergrund und Updates findest du direkt im Zahnrad-Menü.</DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), void save())}>
            {as !== null && (
              <Row label="Mit Windows starten" hint="Autostart für deinen Benutzer">
                <Switch checked={as} onCheckedChange={(x) => void setAuto(x)} />
              </Row>
            )}
            <Row label="Arbeitszeit" hint="für die Kachel Arbeitstag">
              <div className="flex items-center gap-1.5">
                <Input type="time" className="w-28" value={v.wa} onChange={(e) => setV({ ...v, wa: e.target.value })} />–
                <Input type="time" className="w-28" value={v.wb} onChange={(e) => setV({ ...v, wb: e.target.value })} />
              </div>
            </Row>
            <Row label="Mittagspause" hint="Hinweis 15 Minuten vorher">
              <div className="flex items-center gap-1.5">
                <Input type="time" className="w-28" value={v.la} onChange={(e) => setV({ ...v, la: e.target.value })} />–
                <Input type="time" className="w-28" value={v.lb} onChange={(e) => setV({ ...v, lb: e.target.value })} />
              </div>
            </Row>
            <Separator />
            <Row label="Terminerinnerung oben rechts">
              <Switch checked={v.tre} onCheckedChange={(x) => setV({ ...v, tre: x })} />
            </Row>
            {v.tre && (
              <Row label="… bei Terminen ohne Outlook-Erinnerung" hint="Minuten vorher, 0 = keine">
                <Input type="number" min={0} className="w-20" value={v.trm} onChange={(e) => setV({ ...v, trm: +e.target.value })} />
              </Row>
            )}
            <Separator />
            <Row label="Tastenkürzel zum Sperren" hint="z. B. Strg+Shift+L, leer = aus">
              <Input className="w-40" value={v.hk} onChange={(e) => setV({ ...v, hk: e.target.value })} />
            </Row>
            <div className="grid gap-1.5">
              <Label htmlFor="lauf">Laufband-Text im Sperrbildschirm (leer = aus)</Label>
              <Input id="lauf" value={v.lauf} onChange={(e) => setV({ ...v, lauf: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="npw">Neues Passwort (leer = unverändert)</Label>
              <Input id="npw" type="password" autoComplete="new-password" value={v.pw} onChange={(e) => setV({ ...v, pw: e.target.value })} />
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Abbrechen</Button>
              <Button type="submit">Speichern</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  )
}
