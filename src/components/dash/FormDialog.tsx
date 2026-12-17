import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

// Kleiner Formular-Dialog für Kachel-Einstellungen (wie ask() im alten Dashboard)

export type Field = { k: string; label: string; type?: 'text' | 'area' | 'num' | 'bool'; hint?: string; mono?: boolean }
export type Vals = Record<string, string | number | boolean>

export function FormDialog({
  open, title, desc, fields, values, onSave, onClose, extra,
}: {
  open: boolean; title: string; desc?: string; fields: Field[]; values: Vals
  onSave: (v: Vals) => void; onClose: () => void; extra?: React.ReactNode
}) {
  const [v, setV] = useState<Vals>(values)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setV(values) }, [open])
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {desc && <DialogDescription>{desc}</DialogDescription>}
        </DialogHeader>
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), onSave(v))}>
          {fields.map((f, i) =>
            f.type === 'bool' ? (
              <div key={f.k} className="flex items-center justify-between gap-4">
                <Label htmlFor={'fd-' + f.k}>{f.label}</Label>
                <Switch id={'fd-' + f.k} checked={!!v[f.k]} onCheckedChange={(x) => setV({ ...v, [f.k]: x })} />
              </div>
            ) : (
              <div key={f.k} className="grid gap-1.5">
                <Label htmlFor={'fd-' + f.k}>{f.label}</Label>
                {f.hint && <span className="-mt-1 text-xs text-muted-foreground">{f.hint}</span>}
                {f.type === 'area' ? (
                  <Textarea id={'fd-' + f.k} rows={5} className={f.mono ? 'font-mono text-xs' : ''} autoFocus={i === 0} value={String(v[f.k] ?? '')} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} />
                ) : (
                  <Input id={'fd-' + f.k} type={f.type === 'num' ? 'number' : 'text'} autoFocus={i === 0} value={String(v[f.k] ?? '')} onChange={(e) => setV({ ...v, [f.k]: f.type === 'num' ? +e.target.value : e.target.value })} />
                )}
              </div>
            ),
          )}
          {extra}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Abbrechen</Button>
            <Button type="submit">Speichern</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
