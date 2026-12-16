import { useEffect, useState } from 'react'
import { ArrowDownToLine, CheckCircle2, CircleAlert, ExternalLink, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import { useUpdate } from '@/lib/update'

const mb = (b: number) => (b / 1048576).toFixed(1).replace('.', ',') + ' MB'

/** Einstellungen → Updates: Repository, Token, automatisch prüfen, jetzt prüfen/installieren */
export function UpdateDialog() {
  const { cfg, info, checking, prog, open, setOpen, save, check, install } = useUpdate()
  const [repo, setRepo] = useState('')
  const [token, setToken] = useState('')
  const [auto, setAuto] = useState(true)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (open && cfg) {
      setRepo(cfg.repo)
      setAuto(cfg.auto)
      setToken('')
      setMsg('')
    }
  }, [open, cfg])

  const onSave = async () => {
    const r = await save(repo, token ? token : null, auto)
    setMsg(r.ok ? 'Gespeichert' : r.error ?? 'Fehler')
    if (r.ok) {
      setToken('')
      if (repo) check()
    }
  }

  const busy = prog?.state === 'download' || prog?.state === 'install'

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Updates</DialogTitle>
          <DialogDescription>
            Installiert ist Version <span className="font-medium text-foreground">{cfg?.version ?? '…'}</span>. Neue Versionen kommen aus
            deinem privaten GitHub-Repository (Workflow „Release bauen“).
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="upd-repo">Repository</Label>
            <Input id="upd-repo" placeholder="besitzer/admin-dashboard" value={repo} onChange={(e) => setRepo(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="upd-token">Zugangs-Token {cfg?.has_token && <span className="font-normal text-muted-foreground">(gespeichert, leer lassen = behalten)</span>}</Label>
            <Input id="upd-token" type="password" placeholder={cfg?.has_token ? '••••••••••••' : 'github_pat_…'} value={token} onChange={(e) => setToken(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              Fine-grained Token, nur dieses Repository, Recht „Contents: Read-only“. Wird verschlüsselt auf diesem PC gespeichert.
            </p>
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="upd-auto">Beim Start und alle 6 Stunden prüfen</Label>
            <Switch id="upd-auto" checked={auto} onCheckedChange={setAuto} />
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onSave}>
              Speichern
            </Button>
            {msg && <span className="text-xs text-muted-foreground">{msg}</span>}
          </div>

          <div className="rounded-lg border p-3 text-sm">
            {checking ? (
              <span className="flex items-center gap-2 text-muted-foreground">
                <RefreshCw className="size-4 animate-spin" /> Suche nach Updates…
              </span>
            ) : !info ? (
              <span className="text-muted-foreground">Noch nicht geprüft.</span>
            ) : !info.ok ? (
              <span className="flex items-center gap-2 text-destructive">
                <CircleAlert className="size-4" /> {info.error}
              </span>
            ) : info.newer ? (
              <div className="grid gap-1">
                <span className="flex items-center gap-2 font-medium">
                  <ArrowDownToLine className="size-4 text-[var(--glut)]" /> Version {info.latest} ist verfügbar
                  {info.asset && <span className="font-normal text-muted-foreground">· {mb(info.asset.size)}</span>}
                </span>
                {info.notes && <p className="max-h-28 overflow-auto text-xs whitespace-pre-wrap text-muted-foreground">{info.notes}</p>}
              </div>
            ) : (
              <span className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-400" /> Du hast die neueste Version ({info.latest}).
              </span>
            )}
            {prog?.state === 'download' && (
              <div className="mt-3 grid gap-1">
                <Progress value={prog.total ? (prog.done / prog.total) * 100 : 0} />
                <span className="text-xs text-muted-foreground">
                  Lade herunter… {mb(prog.done)} von {mb(prog.total)}
                </span>
              </div>
            )}
            {prog?.state === 'install' && <p className="mt-2 text-xs">Installiere… das Dashboard startet gleich neu.</p>}
            {prog?.state === 'error' && <p className="mt-2 text-xs text-destructive">{prog.error}</p>}
          </div>
          {!cfg?.frozen && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ExternalLink className="size-3.5" /> Läuft gerade als Skript – prüfen geht, installieren nur in der installierten App.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={check} disabled={checking || busy}>
            Jetzt prüfen
          </Button>
          <Button onClick={install} disabled={!info?.newer || busy}>
            Installieren
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
