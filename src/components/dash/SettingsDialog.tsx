import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { call, isApp } from '@/lib/api'
import { hsh, useGuard } from '@/lib/lock'
import { NativeSelect } from '@/components/ui/textarea'
import { useAppState } from '@/lib/state'

// Einstellungen wie im alten Dashboard (cfg()). Gleiche Felder in state.json, damit beide Versionen sie verstehen.
// Netz-Browser und SF-Leiste haben eigene Einstellungen an der Leiste.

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
  // Netz-Browser (Globus in der SF-Leiste): läuft über ein eigenes Netz, Liste kommt von app.py (wb_nets)
  const [wb, setWb] = useState<{ opts: string[]; cur: string } | null>(null)
  const [wbn, setWbn] = useState('')
  const guard = useGuard()
  const [v, setV] = useState({ la: '12:00', lb: '12:30', wa: '07:30', wb: '16:30', hk: 'Strg+Shift+L', lauf: '', tre: true, trm: 10, pw: '', d: 0, eye: false, aw: 'aus', aws: 20, awc: 0 })

  useEffect(() => {
    if (!open) return
    const br = ((S?.br as Br | undefined) ?? { a: '12:00', b: '12:30', d: 0 }) as Br
    const wz = ((S?.wz as Wz | undefined) ?? { a: '07:30', b: '16:30' }) as Wz
    setV({ la: br.a, lb: br.b, wa: wz.a, wb: wz.b, hk: (S?.hk as string | undefined) ?? 'Strg+Shift+L', lauf: (S?.lauf as string) ?? '', tre: S?.tre !== 0, trm: (S?.trm as number | undefined) ?? 10, pw: '', d: +(br.d ?? 0) || 0, eye: !!(S?.eye as { on?: number } | undefined)?.on, aw: (S?.aw as string) || 'aus', aws: (S?.aws as number) || 20, awc: (S?.awc as number) || 0 })
    setAs(null)
    setWb(null)
    void (async () => {
      if (!(await isApp())) return
      call<{ opts: string[]; cur: string }>('wb_nets').then((r) => { if (r?.opts) { setWb(r); setWbn(r.cur) } }).catch(() => {})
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
      br: { ...((s.br as Br | undefined) ?? {}), a: v.la, b: v.lb, d: Math.max(0, Math.round(v.d) || 0) },
      aw: v.aw,
      aws: Math.max(5, Math.round(v.aws) || 20),
      awc: Math.max(0, Math.round(v.awc) || 0),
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
    let msg = ''
    if (wb && wbn !== wb.cur && !(await call<boolean>('wb_set_net', wbn))) msg = 'Netz für den Browser nicht gespeichert – bitte noch einmal wählen'
    const awOld = [(S?.aw as string) || 'aus', (S?.aws as number) || 20, (S?.awc as number) || 0].join('|')
    if (awOld !== [v.aw, Math.max(5, v.aws || 20), v.awc || 0].join('|')) {
      if (v.aw !== 'aus' && !(await guard.ensurePw())) { update((s) => ({ ...s, aw: 'aus' })); msg = 'Auto-Sperre aus – dafür braucht es ein Passwort' }
      else msg = await guard.awSync(true, { aw: v.aw, aws: Math.max(5, v.aws || 20), awc: v.awc || 0 })
    }
    if (v.eye !== !!(S?.eye as { on?: number } | undefined)?.on) msg = msg || (await guard.eyeSet(v.eye, true))
    setOpen(false)
    toast(msg || 'Gespeichert')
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
            <Row label="Trink-Erinnerung" hint="alle … Minuten, 0 = aus">
              <Input type="number" min={0} className="w-20" value={v.d} onChange={(e) => setV({ ...v, d: +e.target.value })} />
            </Row>
            <Row label="Augenschutz" hint="alle 20 Min 1 Min alle Bildschirme schwarz, mind. 3 Min pro Stunde">
              <Switch checked={v.eye} onCheckedChange={(x) => setV({ ...v, eye: x })} />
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
            <Row label="Automatisch sperren, wenn ich weg bin">
              <NativeSelect className="w-44" value={v.aw} onChange={(e) => setV({ ...v, aw: e.target.value })}>
                <option>aus</option>
                <option>Kamera</option>
                <option>nur Inaktivität</option>
              </NativeSelect>
            </Row>
            {v.aw !== 'aus' && (
              <Row label="… sperren nach Sekunden" hint={v.aw === 'Kamera' ? 'ohne Person vor der Kamera' : 'ohne Eingabe'}>
                <div className="flex items-center gap-2">
                  <Input type="number" min={5} className="w-20" value={v.aws} onChange={(e) => setV({ ...v, aws: +e.target.value })} />
                  {v.aw === 'Kamera' && <Input type="number" min={0} title="Kamera-Nr. (0 = Standard)" aria-label="Kamera-Nummer" className="w-16" value={v.awc} onChange={(e) => setV({ ...v, awc: +e.target.value })} />}
                </div>
              </Row>
            )}
            {wb && (
              <>
                <Separator />
                <div className="grid gap-1.5">
                  <Label htmlFor="wbn">Netz-Browser läuft über</Label>
                  <NativeSelect id="wbn" value={wbn} onChange={(e) => setWbn(e.target.value)}>
                    {wb.opts.map((o) => <option key={o}>{o}</option>)}
                  </NativeSelect>
                  <span className="text-xs text-muted-foreground">Der Browser aus der Salesforce-Leiste geht nur über dieses Netz (z. B. ein WLAN). Ist es nicht verbunden, bleibt er gesperrt.</span>
                </div>
                <Separator />
              </>
            )}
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
