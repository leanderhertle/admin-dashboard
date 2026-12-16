import { ArrowDownToLine, CheckCircle2, CircleAlert, ExternalLink, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import { useUpdate } from '@/lib/update'

const mb = (b: number) => (b / 1048576).toFixed(1).replace('.', ',') + ' MB'

/** Zahnrad → Nach Updates suchen (wie in mortel): installierte Version, automatisch prüfen, prüfen, installieren */
export function UpdateDialog() {
  const { cfg, info, checking, prog, open, setOpen, setNewsOpen, setAuto, check, install } = useUpdate()
  const busy = prog?.state === 'download' || prog?.state === 'verify' || prog?.state === 'install'

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nach Updates suchen</DialogTitle>
          <DialogDescription>
            Installiert: Version <span className="font-medium text-foreground">{cfg?.version ?? '…'}</span>. Updates kommen direkt von GitHub
            und sind signiert.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="flex items-center justify-between gap-4">
            <div className="grid gap-0.5">
              <Label htmlFor="upd-auto">Beim Start nach Updates suchen</Label>
              <span className="text-xs text-muted-foreground">Das Dashboard fragt, bevor etwas installiert wird</span>
            </div>
            <Switch id="upd-auto" checked={cfg?.auto ?? true} onCheckedChange={(v) => void setAuto(v)} />
          </div>

          <div className="rounded-lg border p-3 text-sm">
            {checking ? (
              <span className="flex items-center gap-2 text-muted-foreground">
                <RefreshCw className="size-4 animate-spin" /> Suche nach Updates…
              </span>
            ) : !info ? (
              <span className="text-muted-foreground">Noch nicht gesucht.</span>
            ) : !info.ok ? (
              <span className="flex items-center gap-2 text-destructive">
                <CircleAlert className="size-4" /> {info.error}
              </span>
            ) : info.newer ? (
              <div className="grid gap-1.5">
                <span className="flex items-center gap-2 font-medium">
                  <ArrowDownToLine className="size-4 text-[var(--glut)]" /> Version {info.latest} ist verfügbar
                  {!!info.asset?.size && <span className="font-normal text-muted-foreground">· {mb(info.asset.size)}</span>}
                </span>
                {!!info.notes?.length && (
                  <ul className="max-h-32 list-disc overflow-auto pl-5 text-xs text-muted-foreground">
                    {info.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <span className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-400" /> Du hast die neueste Version.
              </span>
            )}
            {prog?.state === 'download' && (
              <div className="mt-3 grid gap-1">
                <Progress value={prog.total ? (prog.done / prog.total) * 100 : 0} />
                <span className="text-xs text-muted-foreground">
                  Lade herunter… {mb(prog.done)}
                  {prog.total ? ` von ${mb(prog.total)}` : ''}
                </span>
              </div>
            )}
            {prog?.state === 'verify' && (
              <p className="mt-2 flex items-center gap-1.5 text-xs">
                <ShieldCheck className="size-3.5" /> Prüfe Signatur…
              </p>
            )}
            {prog?.state === 'install' && <p className="mt-2 text-xs">Installiere… das Dashboard startet gleich neu.</p>}
            {prog?.state === 'error' && <p className="mt-2 text-xs text-destructive">{prog.error}</p>}
          </div>
          {!cfg?.frozen && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ExternalLink className="size-3.5" /> Läuft gerade als Skript – suchen geht, installieren nur in der installierten App.
            </p>
          )}
        </div>

        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" onClick={() => setNewsOpen(true)}>
            <Sparkles /> Was ist neu
          </Button>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => void check()} disabled={checking || busy}>
              <RefreshCw /> Nach Updates suchen
            </Button>
            {info?.newer && (
              <Button onClick={() => void install()} disabled={busy}>
                Installieren
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
