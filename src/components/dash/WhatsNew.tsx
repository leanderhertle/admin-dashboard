import { useEffect } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import CHANGELOG from '@/changelog.json'
import { useAppState } from '@/lib/state'
import { useUpdate } from '@/lib/update'

const de = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })

/** „Was ist neu“ – neueste Version oben (src/changelog.json). Öffnet sich nach einem Update einmal von selbst. */
export function WhatsNew() {
  const { S, update } = useAppState()
  const { cfg, newsOpen, setNewsOpen } = useUpdate()

  // wie mortel: nach einem Update (gespeicherte Version != installierte) einmal zeigen, nur in der installierten App
  useEffect(() => {
    if (!S || !cfg?.frozen || !cfg.version) return
    const seen = S.rver as string | undefined
    if (seen === cfg.version) return
    if (seen && CHANGELOG.some((c) => c.version === cfg.version)) setNewsOpen(true)
    update((s) => ({ ...s, rver: cfg.version }))
  }, [S, cfg, update, setNewsOpen])

  return (
    <Dialog open={newsOpen} onOpenChange={setNewsOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Was ist neu</DialogTitle>
          <DialogDescription>Installiert: Version {cfg?.version ?? '…'}</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[60vh] pr-3">
          <div className="grid gap-5">
            {CHANGELOG.map((c) => (
              <div key={c.version} className="grid gap-1.5">
                <div className="flex items-baseline gap-2">
                  <b className="text-base font-semibold">Version {c.version}</b>
                  <span className="text-xs text-muted-foreground">{de(c.date)}</span>
                </div>
                <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
                  {c.items.map((it, i) => (
                    <li key={i}>{it}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
