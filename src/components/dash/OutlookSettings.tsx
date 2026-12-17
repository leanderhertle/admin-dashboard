import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/textarea'
import { call } from '@/lib/api'
import { olCfg, useOutlook } from '@/lib/outlook'
import { useAppState } from '@/lib/state'

type Store = { name: string; default: boolean; inbox: boolean; cal: boolean }

/** Postfach, Anzahl Mails, Kalender, Popup bei neuen Mails, Klickverhalten (wie olSet im alten Dashboard) */
export function OutlookSettings({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { S, update } = useAppState()
  const ol = useOutlook()
  const [stores, setStores] = useState<Store[] | null>(null)
  const [v, setV] = useState({ mail: '', cal: '', n: 8, pop: true, mtc: false })

  useEffect(() => {
    if (!open) return
    const c = olCfg(S)
    setV({ mail: c.mail, cal: c.cal, n: c.n || 8, pop: c.pop !== 0, mtc: !!S?.mtc })
    setStores(null)
    void call<{ ok: boolean; stores?: Store[]; error?: string }>('ol_stores').then((r) => {
      if (r?.ok) setStores(r.stores ?? [])
      else {
        toast('Postfächer nicht lesbar: ' + (r?.error ?? 'nur in der installierten App'))
        setStores([])
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const save = () => {
    update((s) => ({ ...s, ol: { mail: v.mail, cal: v.cal, n: Math.min(30, Math.max(1, v.n || 8)), pop: v.pop ? 1 : 0 }, mtc: v.mtc ? 1 : 0 }))
    onOpenChange(false)
    setTimeout(() => {
      ol.reloadMail()
      ol.reloadCal()
    }, 600)
  }

  const star = (s: Store) => s.name + (s.default ? ' ★' : '')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Outlook</DialogTitle>
          <DialogDescription>★ = Outlook-Standard</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label>Postfach für den Posteingang</Label>
            <NativeSelect value={v.mail} onChange={(e) => setV({ ...v, mail: e.target.value })}>
              <option value="">Standard (Outlook-Vorgabe)</option>
              {stores?.filter((s) => s.inbox).map((s) => <option key={s.name} value={s.name}>{star(s)}</option>)}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label>Wie viele Mails anzeigen? (1–30)</Label>
            <Input type="number" min={1} max={30} value={v.n} onChange={(e) => setV({ ...v, n: +e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label>Kalender</Label>
            <NativeSelect value={v.cal} onChange={(e) => setV({ ...v, cal: e.target.value })}>
              <option value="">Standard (Outlook-Vorgabe)</option>
              {stores?.filter((s) => s.cal).map((s) => <option key={s.name} value={s.name}>{star(s)}</option>)}
              <option value="*">Alle Kalender zusammen</option>
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label>Popup bei neuen Mails</Label>
            <NativeSelect value={v.pop ? 'an' : 'aus'} onChange={(e) => setV({ ...v, pop: e.target.value === 'an' })}>
              <option>an</option>
              <option>aus</option>
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label>Klick auf eine Mail öffnet sie …</Label>
            <NativeSelect value={v.mtc ? 'd' : 'o'} onChange={(e) => setV({ ...v, mtc: e.target.value === 'd' })}>
              <option value="o">in Outlook</option>
              <option value="d">im Lesefenster des Dashboards</option>
            </NativeSelect>
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>Abbrechen</Button>
          <Button onClick={save} disabled={stores === null}>Speichern</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
