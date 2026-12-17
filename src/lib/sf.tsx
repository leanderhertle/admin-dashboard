import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/textarea'
import { FormDialog } from '@/components/dash/FormDialog'
import { call, isApp } from './api'
import { useAppState, type AppState } from './state'
import { uid } from './tasks'

// Salesforce-Leiste (eigenes immer-oben-Fenster aus app.py: sf_open/sf_push/sf_close) und eigene Schnellstart-Buttons.
// Buttons: S.sfb (Leiste) und S.cl (Dashboard). Leiste: S.sf = {on, geo, lock, vert, fold}, Kürzel S.sfhk.

export type Btn = { id: string; n: string; t: string; w?: 1; f?: string }
type Sf = { on?: 0 | 1; geo?: object; lock?: 0 | 1; vert?: 0 | 1; fold?: 0 | 1; tip?: 1 }
declare global {
  interface Window {
    __sfEv?: (k: string, a?: unknown) => void
    __sfGeo?: (g: object) => void
    __hkSf?: () => void
  }
}

type Ctx = { on: boolean; toggle: () => void; editBtn: (id: string | null, list: 'cl' | 'sfb') => void; hotkey: () => void; run: (b: Btn) => void }
const SfCtx = createContext<Ctx>({ on: false, toggle: () => {}, editBtn: () => {}, hotkey: () => {}, run: () => {} })
export const useSf = () => useContext(SfCtx)

export function SfProvider({ children }: { children: ReactNode }) {
  const { S, update } = useAppState()
  const sRef = useRef<AppState | null>(S)
  sRef.current = S
  const [ed, setEd] = useState<{ list: 'cl' | 'sfb'; b: Btn; old: boolean } | null>(null)
  const [hk, setHk] = useState(false)
  const sf = (): Sf => ((sRef.current?.sf as Sf | undefined) ?? {})
  const btns = (l: 'cl' | 'sfb') => ((sRef.current?.[l] as Btn[] | undefined) ?? [])
  const setS = (fn: (s: AppState) => AppState) => { update(fn); if (sRef.current) sRef.current = fn(sRef.current) }
  const setSf = (p: Partial<Sf>) => setS((s) => ({ ...s, sf: { ...((s.sf as Sf) ?? {}), ...p } }))

  const push = () => { const c = sf(); void call('sf_push', { btns: btns('sfb'), lock: c.lock ? 1 : 0, vert: c.vert ? 1 : 0, fold: c.fold ? 1 : 0 }) }
  const open = () => { push(); void call('sf_open', sf().geo || {}) }

  const toggle = async () => {
    if (!(await isApp())) return void toast('Die Salesforce-Leiste gibt es nur in der installierten App.')
    const on = !sf().on
    setSf({ on: on ? 1 : 0 })
    if (!on) return void call('sf_close')
    open()
    if (!sf().tip) { setSf({ tip: 1 }); toast('Salesforce-Leiste offen – links anfassen und verschieben, + = Button anlegen, Schloss = Position sperren') }
  }

  const run = async (x: Btn) => {
    if (!x.t) return editBtn(x.id, 'cl')
    const app = await isApp()
    if (x.f && !x.w && app && (await call<boolean>('focus_window', x.f))) return
    if (x.w && /^https?:/.test(x.t)) return void (app ? call('open_window', x.t, x.n) : window.open(x.t, '_blank'))
    if (/^https?:/.test(x.t)) return void window.open(x.t, '_blank')
    if (!app) return void toast('Nur in der installierten App verfügbar.')
    const r = await call<string | null>('launch', x.t)
    if (r) toast('Fehler: ' + r)
  }

  const editBtn = (id: string | null, list: 'cl' | 'sfb') => {
    const o = id ? btns(list).find((x) => x.id === id) : undefined
    setEd({ list, old: !!o, b: o ? { ...o } : { id: uid(), n: '', t: '' } })
  }

  // Ereignisse aus dem Leisten-Fenster; beim Start wieder öffnen, wenn sie offen war
  const loaded = !!S
  useEffect(() => {
    window.__sfEv = (k, a) => {
      if (k === 'close' || k === 'closed') { setSf({ on: 0 }); if (k === 'close') void call('sf_close'); return }
      if (k === 'add') editBtn(null, 'sfb')
      else if (k === 'edit') editBtn(String(a), 'sfb')
      else if (k === 'lock' || k === 'vert' || k === 'fold') { setSf({ [k]: +String(a) ? 1 : 0 }); push() }
      else if (k === 'order') {
        const ids = String(a || '').split(',')
        setS((s) => ({ ...s, sfb: [...((s.sfb as Btn[]) ?? [])].sort((x, y) => { const i = ids.indexOf(x.id), j = ids.indexOf(y.id); return (i < 0 ? 1e9 : i) - (j < 0 ? 1e9 : j) }) }))
        setTimeout(push, 450)
      }
    }
    window.__sfGeo = (g) => setSf({ geo: g })
    window.__hkSf = () => void toggle()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!loaded) return
    void (async () => {
      if (!(await isApp())) return
      if (sf().on) open()
      const k = sRef.current?.sfhk as string | undefined
      if (k) { const r = await call<{ ok: boolean; error?: string }>('set_hotkey', k, 'sf'); if (r && !r.ok) toast('Tastenkürzel Leiste: ' + r.error) }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])

  const saveBtn = () => {
    if (!ed) return
    const b = { ...ed.b, n: ed.b.n.trim(), t: ed.b.t.trim().replace(/^"|"$/g, ''), f: ed.b.f?.trim() || undefined }
    if (!b.n) return void toast('Bitte einen Namen eingeben.')
    if (!b.w) delete b.w
    setS((s) => { const A = (s[ed.list] as Btn[]) ?? []; return { ...s, [ed.list]: ed.old ? A.map((x) => (x.id === b.id ? b : x)) : [...A, b] } })
    setEd(null)
    if (ed.list === 'sfb') setTimeout(push, 50)
  }
  const delBtn = () => {
    if (!ed) return
    const { list, b } = ed
    const A = btns(list), i = A.findIndex((x) => x.id === b.id), o = A[i]
    setS((s) => ({ ...s, [list]: ((s[list] as Btn[]) ?? []).filter((x) => x.id !== b.id) }))
    setEd(null)
    if (list === 'sfb') setTimeout(push, 50)
    toast(`Button „${o?.n}“ gelöscht`, { action: { label: 'Rückgängig', onClick: () => { setS((s) => { const L = [...((s[list] as Btn[]) ?? [])]; L.splice(i, 0, o); return { ...s, [list]: L } }); if (list === 'sfb') setTimeout(push, 50) } } })
  }

  return (
    <SfCtx.Provider value={{ on: !!(S?.sf as Sf | undefined)?.on, toggle: () => void toggle(), editBtn, hotkey: () => setHk(true), run: (b) => void run(b) }}>
      {children}
      <Dialog open={!!ed} onOpenChange={(o) => !o && setEd(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ed?.old ? (ed.list === 'sfb' ? 'Salesforce-Button bearbeiten' : 'Button bearbeiten') : ed?.list === 'sfb' ? 'Neuer Salesforce-Button' : 'Neuer Button'}</DialogTitle>
            <DialogDescription>Öffnet eine Webseite, ein Programm oder einen Befehl.</DialogDescription>
          </DialogHeader>
          {ed && (
            <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), saveBtn())}>
              <div className="grid gap-1.5"><Label htmlFor="b-n">Name</Label><Input id="b-n" autoFocus value={ed.b.n} onChange={(e) => setEd({ ...ed, b: { ...ed.b, n: e.target.value } })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="b-t">URL (https://…), Programm-Pfad oder Befehl</Label><Input id="b-t" value={ed.b.t} onChange={(e) => setEd({ ...ed, b: { ...ed.b, t: e.target.value } })} /></div>
              <div className="grid gap-1.5">
                <Label htmlFor="b-w">URLs öffnen im</Label>
                <NativeSelect id="b-w" value={ed.b.w ? '1' : '0'} onChange={(e) => setEd({ ...ed, b: { ...ed.b, w: e.target.value === '1' ? 1 : undefined } })}>
                  <option value="0">Browser</option>
                  <option value="1">Dashboard-Fenster</option>
                </NativeSelect>
              </div>
              <div className="grid gap-1.5"><Label htmlFor="b-f">Schon offenes Fenster nutzen, wenn sein Titel enthält … (leer = immer neu öffnen)</Label><Input id="b-f" value={ed.b.f ?? ''} onChange={(e) => setEd({ ...ed, b: { ...ed.b, f: e.target.value } })} /></div>
              <DialogFooter className="sm:justify-between">
                {ed.old ? <Button type="button" variant="ghost" className="text-destructive" onClick={delBtn}>Button löschen</Button> : <span />}
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" onClick={() => setEd(null)}>Abbrechen</Button>
                  <Button type="submit">Speichern</Button>
                </div>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <FormDialog open={hk} title="Salesforce-Leiste" onClose={() => setHk(false)} values={{ k: (S?.sfhk as string) ?? '' }}
        fields={[{ k: 'k', label: 'Tastenkürzel zum Öffnen/Schließen', hint: 'z. B. Strg+Alt+S, leer = aus' }]}
        onSave={async (v) => {
          const k = String(v.k).trim()
          const lockHk = ((S?.hk as string | undefined) ?? 'Strg+Shift+L').toLowerCase().replace(/\s/g, '')
          if (k && k.toLowerCase().replace(/\s/g, '') === lockHk) return void toast('Das Kürzel ist schon zum Sperren vergeben.')
          if (await isApp()) { const r = await call<{ ok: boolean; error?: string }>('set_hotkey', k, 'sf'); if (r && !r.ok) return void toast('Tastenkürzel: ' + r.error) }
          update((s) => ({ ...s, sfhk: k }))
          setHk(false)
          toast(k ? `⌨ ${k} öffnet/schließt jetzt die Salesforce-Leiste` : 'Tastenkürzel für die Leiste aus')
        }} />
    </SfCtx.Provider>
  )
}
