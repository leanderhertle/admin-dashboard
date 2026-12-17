import { useState } from 'react'
import { Check, ExternalLink, Inbox, Paperclip, RefreshCw, Settings } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { call } from '@/lib/api'
import { useOutlook, type Mail } from '@/lib/outlook'
import { useAppState } from '@/lib/state'
import { cn } from '@/lib/utils'
import { OutlookSettings } from './OutlookSettings'

type Body = {
  ok: boolean; error?: string; read: boolean; from: string; addr: string; to: string; cc: string; subject: string; time: string
  html: string; text: string; att: { i: number; name: string; size: number; img?: string }[]
  meet?: { kind: string; start?: string; end?: string; allday?: boolean; rec?: boolean; location?: string; status?: number } | null
}

const MK: Record<string, string> = { req: '📅 Besprechungsanfrage', fwd: '📅 Weitergeleitete Einladung', cancel: '🚫 Termin abgesagt', acc: '✅ Zusage erhalten', tent: '❔ Vorläufige Zusage erhalten', dec: '❌ Absage erhalten' }
const MS: Record<number, string> = { 1: 'Du bist Organisator', 2: 'Vorläufig zugesagt', 3: 'Zugesagt', 4: 'Abgesagt' }
const tm = (s: string) => new Date(s).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
const when = (s: string) => {
  const d = new Date(s), t = new Date()
  if (d.toDateString() === t.toDateString()) return tm(s)
  const y = new Date(+t - 864e5)
  if (d.toDateString() === y.toDateString()) return 'Gestern'
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })
}
const kb = (n: number) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')

/** Posteingang: letzte Mails, Klick zeigt sie im Lesefenster (oder in Outlook, siehe Einstellungen). */
export function MailCard({ className }: { className?: string }) {
  const ol = useOutlook()
  const { S } = useAppState()
  const [cfgOpen, setCfgOpen] = useState(false)
  const [cur, setCur] = useState<Mail | null>(null)
  const [body, setBody] = useState<Body | null>(null)

  const show = async (m: Mail) => {
    setCur(m)
    setBody(null)
    const b = await call<Body>('ol_body', m.id, m.sid, true)
    if (!b?.ok) {
      setCur(null)
      return void toast('Mail nicht lesbar: ' + (b?.error ?? '?'))
    }
    setBody(b)
    if (b.read) ol.localRead(m.id)
  }

  const meet = async (resp: string) => {
    if (!cur) return
    const r = await call<string | null>('ol_meet', cur.id, cur.sid, resp)
    if (r) return void toast('Outlook: ' + r)
    toast(resp === 'remove' ? 'Aus dem Kalender entfernt' : 'Antwort gesendet')
    setCur(null)
    ol.reloadMail()
    ol.reloadCal()
  }

  return (
    <section className={cn('tile flex min-h-0 flex-col p-5', className)}>
      <header className="mb-2 flex items-center gap-2">
        <span className="flex items-center gap-2 text-sm text-[var(--ink)]">
          <Inbox className="size-4 text-[var(--glut)]" /> Posteingang
        </span>
        <button aria-label="Aktualisieren (Senden/Empfangen)" title="Aktualisieren (Senden/Empfangen)" onClick={() => ol.reloadMail(true)} className="gloss ml-2 grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
          <RefreshCw className={cn('size-3.5', ol.mailBusy && 'animate-spin')} />
        </button>
        <button aria-label="Postfach, Kalender und Popup wählen" title="Postfach, Kalender und Popup wählen" onClick={() => setCfgOpen(true)} className="gloss grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
          <Settings className="size-3.5" />
        </button>
        <div className="ml-auto text-right">
          <div className="text-[34px] leading-none font-medium text-[var(--glut)] tabular-nums">{ol.unread}</div>
          <div className="mt-1 text-[11px] text-[var(--ink-2)]">ungelesen</div>
        </div>
      </header>

      <ScrollArea className="min-h-0 flex-1 pr-2">
        {!ol.app ? (
          <p className="py-6 text-center text-xs text-[var(--ink-3)]">Outlook gibt es nur in der installierten App.</p>
        ) : ol.mailErr ? (
          <div className="py-4 text-center text-xs text-red-400">
            Posteingang: {ol.mailErr}
            <div>
              <Button variant="link" size="sm" onClick={() => void call('open_log')}>Log öffnen</Button>
            </div>
          </div>
        ) : !ol.mails.length ? (
          <p className="py-6 text-center text-xs text-[var(--ink-3)]">{ol.mailBusy ? 'Lade…' : 'Posteingang ist leer.'}</p>
        ) : (
          <ul>
            {ol.mails.map((m) => (
              <li key={m.id} className={cn('group flex items-center gap-3 border-b border-white/[0.05] py-2', ol.fresh.has(m.id) && 'bg-[var(--glut)]/[0.06]')}>
                <span className={cn('size-2 shrink-0 rounded-full', m.unread ? 'bg-[var(--glut)]' : 'bg-transparent')} />
                <button className="min-w-0 flex-1 text-left" onClick={() => (S?.mtc ? void show(m) : void ol.open(m.id, m.sid))}>
                  <div className={cn('truncate text-sm', m.unread ? 'font-medium text-[var(--ink)]' : 'text-[var(--ink-2)]')}>{m.from}</div>
                  <div className="truncate text-[11px] text-[var(--ink-3)]">{(m.mtg ? '📅 ' : '') + m.subject}</div>
                </button>
                <span className="shrink-0 text-[11px] text-[var(--ink-3)]">{when(m.time)}</span>
                <button
                  aria-label="Als gelesen markieren"
                  title={m.unread ? 'Als gelesen markieren' : 'Bereits gelesen'}
                  disabled={!m.unread}
                  onClick={() => void ol.markRead(m)}
                  className="grid size-6 shrink-0 place-items-center rounded-md text-[var(--ink-3)] opacity-0 group-hover:opacity-100 hover:text-[var(--ink)] disabled:invisible"
                >
                  <Check className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>

      <OutlookSettings open={cfgOpen} onOpenChange={setCfgOpen} />

      <Dialog open={!!cur} onOpenChange={(o) => !o && setCur(null)}>
        <DialogContent className="flex h-[86vh] flex-col gap-3 sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="pr-8">{body?.subject ?? cur?.subject}</DialogTitle>
            <DialogDescription>
              {body ? (
                <>
                  <span className="text-foreground">{body.from}</span> {body.addr && `<${body.addr}>`} · {body.time && new Date(body.time).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}
                  {body.to && <span className="block truncate">An: {body.to}{body.cc ? ` · Cc: ${body.cc}` : ''}</span>}
                </>
              ) : (
                'Lade…'
              )}
            </DialogDescription>
          </DialogHeader>
          {body?.meet && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
              <div className="min-w-0 flex-1">
                <b>{MK[body.meet.kind] ?? MK.req}</b>
                {body.meet.start && (
                  <div className="text-xs text-muted-foreground">
                    {new Date(body.meet.start).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' })} ·{' '}
                    {body.meet.allday ? 'ganztägig' : `${tm(body.meet.start)}–${tm(body.meet.end ?? body.meet.start)}`}
                    {body.meet.rec ? ' · Serie' : ''}
                    {body.meet.location ? ' · 📍 ' + body.meet.location : ''}
                    {body.meet.status && MS[body.meet.status] ? ' · ' + MS[body.meet.status] : ''}
                  </div>
                )}
              </div>
              {(body.meet.kind === 'req' || body.meet.kind === 'fwd') && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => void meet('accept')}>Zusagen</Button>
                  <Button size="sm" variant="secondary" onClick={() => void meet('tentative')}>Vorläufig</Button>
                  <Button size="sm" variant="secondary" onClick={() => void meet('decline')}>Absagen</Button>
                </div>
              )}
              {body.meet.kind === 'cancel' && <Button size="sm" variant="secondary" onClick={() => void meet('remove')}>Aus Kalender entfernen</Button>}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-hidden rounded-lg bg-white">
            {body &&
              (body.html ? (
                <iframe title="Mail" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={'<base target="_blank">' + body.html} className="size-full border-0" />
              ) : (
                <pre className="size-full overflow-auto p-4 text-sm whitespace-pre-wrap text-neutral-900">{body.text}</pre>
              ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {body?.att.map((a) => (
              <Button key={a.i} variant="secondary" size="sm" onClick={() => cur && void call<string | null>('ol_att', cur.id, cur.sid, a.i).then((r) => r && toast('Anhang: ' + r))}>
                {a.img ? <img src={a.img} alt="" className="size-5 rounded object-cover" /> : <Paperclip />} {a.name} <span className="text-muted-foreground">{kb(a.size)}</span>
              </Button>
            ))}
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => cur && void ol.open(cur.id, cur.sid)}>
              <ExternalLink /> In Outlook öffnen
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
