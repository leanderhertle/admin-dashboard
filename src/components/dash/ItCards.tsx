import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { DatabaseBackup, KeyRound, Lock, Newspaper, Pencil, Plus, Radar, RefreshCw, Settings2, ShieldCheck, Terminal, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { call } from '@/lib/api'
import { useAppState } from '@/lib/state'
import { uid } from '@/lib/tasks'
import { cn } from '@/lib/utils'
import { CardHead, Dot, fDate, fDT, HeadBtn, type Amp } from './CardHead'
import { FormDialog } from './FormDialog'
import { copyTxt } from './PhonesCard'

// Die sieben IT-Widgets aus dem alten Dashboard (5.4.0). Daten kommen aus app.py; aktualisiert wird nur,
// solange die Kachel zu sehen ist (wie itTick früher).

const Shell = ({ className, children }: { className?: string; children: ReactNode }) => (
  <section className={cn('tile flex min-h-0 flex-col p-5', className)}>{children}</section>
)
const Empty = ({ children }: { children: ReactNode }) => <p className="py-4 text-center text-xs text-[var(--ink-3)]">{children}</p>
const Row = ({ c, name, right, title, sub, onClick }: { c: Amp; name: ReactNode; right?: ReactNode; title?: string; sub?: ReactNode; onClick?: () => void }) => {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag title={title} onClick={onClick} className={cn('block w-full border-b border-white/[0.05] py-1.5 text-left text-xs', onClick && 'hover:bg-white/[0.03]')}>
      <span className="flex items-center gap-2">
        <Dot c={c} />
        <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{name}</span>
        <span className={cn('shrink-0', c === 'r' ? 'text-red-400' : c === 'y' ? 'text-amber-400' : 'text-[var(--ink-3)]')}>{right}</span>
      </span>
      {sub && <span className="mt-0.5 block truncate pl-4 text-[11px] text-[var(--ink-3)]">{sub}</span>}
    </Tag>
  )
}

/** lädt beim Anzeigen und dann alle ms neu */
function usePoll(fn: () => Promise<void> | void, ms: number, deps: unknown[]) {
  const f = useRef(fn)
  f.current = fn
  useEffect(() => {
    void f.current()
    const id = setInterval(() => void f.current(), ms)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

// ---------- Zertifikate & Domains: gelb unter 30 Tagen, rot unter 7 ----------
type Cert = { n: string; v: string; t: 'cert' | 'dom'; exp?: number; cn?: string; iss?: string; err?: string }
const amp = (d: number | null): Amp => (d == null ? 'n' : d < 7 ? 'r' : d < 30 ? 'y' : 'g')

export function CertsCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const certs = (S?.certs as string) ?? '', doms = (S?.doms as string) ?? ''
  const [items, setItems] = useState<(Cert & { d: number | null })[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [ed, setEd] = useState(false)
  const L: Cert[] = [
    ...certs.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf('|'); return { n: (i < 0 ? l : l.slice(0, i)).trim(), v: (i < 0 ? l : l.slice(i + 1)).trim(), t: 'cert' as const } }),
    ...doms.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean).map((v) => ({ n: v, v, t: 'dom' as const })),
  ]
  const load = useCallback(async () => {
    if (!L.length) return setItems([])
    setBusy(true)
    const r = await call<{ ok: boolean; items: Cert[] } | null>('certs', L).catch(() => null)
    setBusy(false)
    if (!r?.ok) return setItems(null)
    const now = Date.now() / 1e3
    setItems(r.items.map((x) => ({ ...x, d: x.exp ? Math.floor((x.exp - now) / 86400) : null })).sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [certs, doms])
  usePoll(load, 6 * 36e5, [load])
  const bad = (items ?? []).filter((x) => x.d != null && x.d < 30).length

  return (
    <Shell className={className}>
      <CardHead icon={ShieldCheck} title="Zertifikate & Domains" big={items?.length ? bad : undefined} sub={items?.length ? (bad ? 'bald fällig' : 'alles gültig') : undefined} subTone={bad ? 'warn' : undefined}>
        <HeadBtn label="Jetzt prüfen" onClick={() => void load()} spin={busy}><RefreshCw /></HeadBtn>
        <HeadBtn label="Zertifikate und Domains festlegen" onClick={() => setEd(true)}><Settings2 /></HeadBtn>
      </CardHead>
      <ScrollArea className="min-h-0 flex-1 pr-2">
        {!L.length ? <Empty>Noch nichts eingetragen – Zahnrad oben.</Empty> : items === null ? <Empty>Prüfung fehlgeschlagen.</Empty> : !items.length ? <Empty>Prüfe…</Empty> : items.map((x) => {
          const c: Amp = x.d == null ? (x.t === 'dom' ? 'n' : 'r') : amp(x.d)
          const w = x.d == null ? (x.t === 'dom' ? 'kein Ablaufdatum' : 'nicht erreichbar') : x.d < 0 ? 'abgelaufen!' : x.d === 0 ? 'läuft heute ab' : `noch ${x.d} Tage`
          return (
            <Row key={x.t + x.v} c={c} right={w}
              name={<span className="flex items-center gap-1.5">{x.t === 'dom' ? <Radar className="size-3 text-[var(--ink-3)]" /> : <Lock className="size-3 text-[var(--ink-3)]" />}{x.n}</span>}
              title={(x.t === 'dom' ? 'Domain ' : 'Zertifikat ') + x.v + (x.cn ? ' · ' + x.cn : '') + (x.iss ? ' · Aussteller: ' + x.iss : '') + (x.exp ? ' · gültig bis ' + fDate(x.exp * 1e3) : '') + (x.err ? ' · ' + x.err : '')} />
          )
        })}
      </ScrollArea>
      <FormDialog open={ed} title="Zertifikate & Domains" onClose={() => setEd(false)} values={{ c: certs, d: doms }}
        fields={[
          { k: 'c', label: 'Zertifikate', type: 'area', mono: true, hint: 'Je Zeile: Name | Host:Port (ohne Port = 443), z. B. „Exchange | mail.firma.de“' },
          { k: 'd', label: 'Domains', type: 'area', mono: true, hint: 'Je Zeile eine. Ablaufdatum per RDAP; .de-Domains haben keins.' },
        ]}
        onSave={(v) => { update((s) => ({ ...s, certs: String(v.c).trim(), doms: String(v.d).trim() })); setEd(false); setItems([]) }} />
    </Shell>
  )
}

// ---------- Backup (Veeam): Ereignisprotokoll der Backup-Server, letzte 36 Std ----------
type Bk = { h: string; job: string; res: 'Success' | 'Warning' | 'Failed'; t: string; msg?: string; id?: string; err?: string; none?: boolean }
const BKR = { Success: ['g', 'Erfolg', 2], Warning: ['y', 'Warnung', 1], Failed: ['r', 'Fehler', 0] } as const
const bkWhy = (m?: string) => {
  const s = String(m || '').replace(/\r/g, '').trim(), i = s.search(/Job details:/i)
  return (i >= 0 ? s.slice(i + 12) : s.replace(/^[^\n]*?finished with (Success|Warning|Failed)\.?/i, '')).trim()
}

export function BackupCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const host = (S?.bkh as string) ?? ''
  const [jobs, setJobs] = useState<Bk[]>([])
  const [errs, setErrs] = useState<Bk[]>([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [ed, setEd] = useState(false)
  const [info, setInfo] = useState<{ t: string; L: Bk[] } | null>(null)
  const load = useCallback(async () => {
    if (!host) return
    setBusy(true)
    const r = await call<{ ok: boolean; items: Bk[]; error?: string } | null>('backup_status', host, 36).catch((e) => ({ ok: false, items: [], error: String(e) }))
    setBusy(false)
    if (!r?.ok) return setErr(r?.error || 'Fehler')
    const J: Record<string, Bk> = {}, E: Bk[] = []
    for (const x of r.items) { if (x.err) { E.push(x); continue } if (x.none || !BKR[x.res]) continue; const k = x.h + '|' + x.job; if (!J[k] || J[k].t < x.t) J[k] = x }
    setJobs(Object.values(J).sort((a, b) => BKR[a.res][2] - BKR[b.res][2] || a.job.localeCompare(b.job)))
    setErrs(E)
    setErr('')
  }, [host])
  usePoll(load, 30 * 6e4, [load])
  const f = jobs.filter((x) => x.res === 'Failed').length, w = jobs.filter((x) => x.res === 'Warning').length
  const last = jobs.reduce((a, x) => (x.t > a ? x.t : a), '')
  const st: [Amp, string] = errs.length && !jobs.length ? ['r', 'Server nicht lesbar'] : !jobs.length ? ['n', 'Keine Jobs in den letzten 36 Std'] : f ? ['r', f + (f > 1 ? ' Jobs fehlgeschlagen' : ' Job fehlgeschlagen')] : w ? ['y', w + (w > 1 ? ' Warnungen' : ' Warnung')] : ['g', 'Alle Backups erfolgreich']

  return (
    <Shell className={className}>
      <CardHead icon={DatabaseBackup} title="Backup" big={jobs.length ? jobs.length - f - w : undefined} sub={jobs.length ? `von ${jobs.length} ok` : undefined}>
        <HeadBtn label="Jetzt prüfen" onClick={() => void load()} spin={busy}><RefreshCw /></HeadBtn>
        <HeadBtn label="Veeam-Server festlegen" onClick={() => setEd(true)}><Settings2 /></HeadBtn>
      </CardHead>
      {!host ? <Empty>Veeam-Server eintragen – Zahnrad oben.</Empty> : err ? <Empty>{err}</Empty> : (
        <>
          <button disabled={!(f || w)} onClick={() => setInfo({ t: 'Backup – Warnungen & Fehler', L: jobs.filter((x) => x.res !== 'Success') })}
            className={cn('mb-2 flex items-center gap-3 rounded-xl p-3 text-left', st[0] === 'r' ? 'bg-red-500/10' : st[0] === 'y' ? 'bg-amber-400/10' : st[0] === 'g' ? 'bg-emerald-400/10' : 'bg-white/[0.04]')}>
            <Dot c={st[0]} />
            <span className="min-w-0"><b className="block text-sm font-medium">{st[1]}</b>{last && <span className="text-[11px] text-[var(--ink-3)]">letzter Lauf {fDT(last)}</span>}</span>
          </button>
          <ScrollArea className="min-h-0 flex-1 pr-2">
            {jobs.map((x) => {
              const y = bkWhy(x.msg)
              return <Row key={x.h + x.job} c={BKR[x.res][0]} name={x.job} right={`${BKR[x.res][1]} · ${fDT(x.t)}`} title={x.h + ' – klicken für Details'} sub={x.res !== 'Success' && y ? y.split('\n')[0] : undefined} onClick={() => setInfo({ t: x.job, L: [x] })} />
            })}
            {errs.map((x) => <Row key={'e' + x.h} c="r" name={x.h} right="nicht lesbar" sub={x.err} title={x.err} />)}
          </ScrollArea>
        </>
      )}
      <FormDialog open={ed} title="Backup (Veeam)" onClose={() => setEd(false)} values={{ h: host }}
        fields={[{ k: 'h', label: 'Veeam-Backup-Server', hint: 'Hostname, mehrere mit Komma. Gelesen wird das Ereignisprotokoll „Veeam Backup“ – dein Benutzer braucht dort Leserechte (z. B. Gruppe „Ereignisprotokollleser“).' }]}
        onSave={(v) => { update((s) => ({ ...s, bkh: String(v.h).trim() })); setEd(false) }} />
      <Dialog open={!!info} onOpenChange={(o) => !o && setInfo(null)}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{info?.t}</DialogTitle><DialogDescription>Meldungstext aus dem Ereignisprotokoll</DialogDescription></DialogHeader>
          {info?.L.map((x) => {
            const y = bkWhy(x.msg)
            return (
              <div key={x.h + x.job} className="grid gap-2 border-b border-white/[0.06] pb-3">
                <div className="flex items-center gap-2 text-sm"><Dot c={BKR[x.res][0]} /><b className="font-medium">{x.job}</b><span className="text-muted-foreground">{BKR[x.res][1]} · {fDT(x.t)}</span></div>
                <p className="text-xs text-muted-foreground">Server {x.h}{x.id ? ' · Ereignis-ID ' + x.id : ''}</p>
                <pre className="max-h-64 overflow-auto rounded-lg bg-black/30 p-3 text-xs whitespace-pre-wrap">{y || x.msg || 'Kein Meldungstext im Ereignis vorhanden.'}</pre>
                {y && x.msg && y !== x.msg.trim() && <details><summary className="cursor-pointer text-xs text-muted-foreground">Vollständige Meldung</summary><pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-black/30 p-3 text-xs whitespace-pre-wrap">{x.msg}</pre></details>}
              </div>
            )
          })}
        </DialogContent>
      </Dialog>
    </Shell>
  )
}

// ---------- AD-Konten: gesperrt, Passwort läuft bald ab (LDAP, nur lesend) ----------
type Acc = { u: string; n?: string; t: string }
export function AdCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const days = (S?.add as number) || 3
  const [r, setR] = useState<{ locked: Acc[]; exp: Acc[] } | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [ed, setEd] = useState(false)
  const seen = useRef<Set<string> | null>(null)
  const load = useCallback(async () => {
    setBusy(true)
    const x = await call<{ ok: boolean; locked: Acc[]; exp: Acc[]; error?: string } | null>('ad_status', days).catch((e) => ({ ok: false, locked: [], exp: [], error: String(e) }))
    setBusy(false)
    if (!x?.ok) return setErr(x?.error ?? 'nur in der installierten App')
    const lk = [...x.locked].sort((a, b) => b.t.localeCompare(a.t))
    setR({ locked: lk, exp: [...x.exp].sort((a, b) => a.t.localeCompare(b.t)) })
    setErr('')
    // neu gesperrte Konten sofort melden – oft bevor das Telefon klingelt
    if (seen.current) { const nu = lk.filter((a) => !seen.current!.has(a.u)); if (nu.length) toast('🔒 Gesperrt: ' + nu.slice(0, 3).map((a) => a.n || a.u).join(', ') + (nu.length > 3 ? ' …' : '')) }
    seen.current = new Set(lk.map((a) => a.u))
  }, [days])
  usePoll(load, 2 * 6e4, [load])
  const now = Date.now()

  return (
    <Shell className={className}>
      <CardHead icon={Users} title="AD-Konten" big={r ? r.locked.length : undefined} sub={r ? 'gesperrt' : undefined} subTone={r?.locked.length ? 'bad' : undefined}>
        <HeadBtn label="Jetzt prüfen" onClick={() => void load()} spin={busy}><RefreshCw /></HeadBtn>
        <HeadBtn label="Zeitraum festlegen" onClick={() => setEd(true)}><Settings2 /></HeadBtn>
      </CardHead>
      {err ? <Empty>AD nicht erreichbar: {err}</Empty> : !r ? <Empty>Frage AD ab…</Empty> : (
        <ScrollArea className="min-h-0 flex-1 pr-2">
          <div className="mb-1 text-[11px] tracking-wide text-[var(--ink-2)] uppercase">Gesperrt</div>
          {r.locked.map((a) => <Row key={a.u} c="r" name={a.n || a.u} title={a.u} right={'seit ' + fDT(a.t)} />)}
          {!r.locked.length && <p className="pb-2 text-xs text-[var(--ink-3)]">Niemand gesperrt.</p>}
          <div className="mt-3 mb-1 text-[11px] tracking-wide text-[var(--ink-2)] uppercase">Passwort läuft ab · {days} Tage</div>
          {r.exp.map((a) => { const h = (+new Date(a.t) - now) / 36e5; return <Row key={a.u} c={h < 24 ? 'r' : 'y'} name={a.n || a.u} title={a.u} right={h < 0 ? 'abgelaufen ' + fDT(a.t) : h < 24 ? `in ${Math.max(1, Math.round(h))} Std` : 'am ' + fDT(a.t)} /> })}
          {!r.exp.length && <p className="text-xs text-[var(--ink-3)]">Keine.</p>}
        </ScrollArea>
      )}
      <FormDialog open={ed} title="AD-Konten" onClose={() => setEd(false)} values={{ d: days }}
        fields={[{ k: 'd', label: 'Passwörter anzeigen, die in so vielen Tagen ablaufen', type: 'num' }]}
        onSave={(v) => { update((s) => ({ ...s, add: Math.max(1, Math.min(60, +v.d || 3)) })); setEd(false) }} />
    </Shell>
  )
}

// ---------- Passwort-Generator: ohne 0/O/1/l/I, jede Zeichenklasse garantiert, wird nicht gespeichert ----------
const PWC = { u: 'ABCDEFGHJKLMNPQRSTUVWXYZ', l: 'abcdefghijkmnopqrstuvwxyz', d: '23456789' }, PWS = '!#$%&*+-=?@'
export function PasswordCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const len = Math.max(8, Math.min(64, +(S?.pwl as number) || 12)), sp = (S?.pws as string | undefined) ?? PWS
  const [pw, setPw] = useState('')
  const [ed, setEd] = useState(false)
  const gen = () => {
    const sets = [PWC.u, PWC.l, PWC.d, ...(sp ? [sp] : [])], all = sets.join('')
    const rnd = (k: number) => { const a = new Uint32Array(1), lim = Math.floor(4294967296 / k) * k; do crypto.getRandomValues(a); while (a[0] >= lim); return a[0] % k }
    let p: string
    do p = Array.from({ length: len }, () => all[rnd(all.length)]).join('')
    while (!sets.every((s) => [...p].some((c) => s.includes(c))))
    setPw(p)
    void copyTxt(p, '🔑 Passwort kopiert')
  }
  return (
    <Shell className={className}>
      <CardHead icon={KeyRound} title="Passwort-Generator">
        <HeadBtn label="Länge und Sonderzeichen" onClick={() => setEd(true)}><Settings2 /></HeadBtn>
      </CardHead>
      <div className="flex flex-1 flex-col justify-center gap-3">
        <button title="Klick: nochmal kopieren" onClick={() => pw && void copyTxt(pw, '🔑 Passwort kopiert')} className="truncate rounded-xl bg-black/25 px-4 py-3 text-center font-mono text-lg tracking-wide text-[var(--ink)]">{pw || '–'}</button>
        <Button onClick={gen}>Neu erzeugen und kopieren</Button>
        <p className="text-center text-[11px] text-[var(--ink-3)]">{len} Zeichen · A–Z a–z 2–9{sp ? ' ' + sp : ''}</p>
      </div>
      <FormDialog open={ed} title="Passwort-Richtlinie" onClose={() => setEd(false)} values={{ l: len, s: sp }}
        fields={[{ k: 'l', label: 'Länge (8–64)', type: 'num' }, { k: 's', label: 'Erlaubte Sonderzeichen (leer = keine)' }]}
        onSave={(v) => { update((s) => ({ ...s, pwl: Math.max(8, Math.min(64, +v.l || 12)), pws: String(v.s).replace(/\s/g, '') })); setEd(false) }} />
    </Shell>
  )
}

// ---------- Ping / Port / Subnetz ----------
const ipv4 = (s: string) => { const p = String(s).trim().split('.'); return p.length === 4 && p.every((x) => /^\d{1,3}$/.test(x) && +x <= 255) ? p.reduce((a, x) => a * 256 + +x, 0) : null }
const ip2s = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
export function subnet(q: string): [string, string][] | null {
  const [a, b = ''] = q.split('/'), ip = ipv4(a)
  if (ip == null) return null
  let bits = +b
  const m = ipv4(b)
  if (m != null) { bits = 0; let x = m; while (x & 0x80000000) { bits++; x = (x << 1) >>> 0 } if (((m << bits) >>> 0) !== 0) return null }
  if (!(Number.isInteger(bits) && bits >= 0 && bits <= 32)) return null
  const mask = bits ? (0xffffffff << (32 - bits)) >>> 0 : 0, net = (ip & mask) >>> 0, bc = (net | (~mask >>> 0)) >>> 0, small = bits >= 31
  return [['Netz', ip2s(net) + '/' + bits], ['Maske', ip2s(mask)], ['Erste IP', ip2s(small ? net : net + 1)], ['Letzte IP', ip2s(small ? bc : bc - 1)], ['Broadcast', small ? '–' : ip2s(bc)], ['Nutzbare Hosts', (small ? 2 ** (32 - bits) : 2 ** (32 - bits) - 2).toLocaleString('de-DE')]]
}
type Nc = { k: string; q: string; p?: string; wait?: boolean; up?: boolean; ms?: number | null; ip?: string; err?: string; sub?: [string, string][] }
export function NetCard({ className }: { className?: string }) {
  const [h, setH] = useState('')
  const [p, setP] = useState('')
  const [L, setL] = useState<Nc[]>([])
  const run = async (port?: string) => {
    const q = h.trim()
    if (!q) return
    if (q.includes('/')) return setL((x) => [{ k: uid(), q, sub: subnet(q) ?? [['Fehler', 'Ungültiges Netz – z. B. 192.168.1.0/24 oder 10.0.0.1/255.255.0.0']] }, ...x].slice(0, 6))
    const pp = port ?? p.trim()
    if (pp && !(+pp > 0 && +pp < 65536)) return void toast('Port 1–65535')
    if (port != null) setP(port)
    const e: Nc = { k: uid(), q, p: pp, wait: true }
    setL((x) => [e, ...x].slice(0, 8))
    const r = await call<{ up: boolean; ms?: number; ip?: string; err?: string } | null>('net_check', q, +pp || 0).catch(() => null)
    setL((x) => x.map((y) => (y.k === e.k ? { ...y, ...(r ?? { up: false, err: 'nur in der installierten App' }), wait: false } : y)))
  }
  return (
    <Shell className={className}>
      <CardHead icon={Radar} title="Ping / Port / Subnetz" />
      <form className="flex gap-2" onSubmit={(e: FormEvent) => (e.preventDefault(), void run())}>
        <Input placeholder="Host, IP oder 10.0.0.0/24" value={h} onChange={(e) => setH(e.target.value)} />
        <Input placeholder="Port" className="w-20" value={p} onChange={(e) => setP(e.target.value)} />
        <Button type="submit">Prüfen</Button>
      </form>
      <div className="mt-2 flex gap-1.5">
        {[['', 'Ping'], ['443', '443'], ['3389', 'RDP'], ['445', 'SMB'], ['22', 'SSH']].map(([port, l]) => (
          <button key={l} onClick={() => void run(port)} className="gloss h-7 rounded-full px-3 text-[11px] text-[var(--ink-2)] hover:text-[var(--ink)]">{l}</button>
        ))}
      </div>
      <ScrollArea className="mt-2 min-h-0 flex-1 pr-2">
        {L.map((x) => x.sub ? (
          <div key={x.k} className="border-b border-white/[0.05] py-1.5 text-xs">
            <div className="mb-1 text-[var(--ink-2)]">{x.q}</div>
            {x.sub.map(([k, v]) => <div key={k} className="flex justify-between py-0.5"><span className="text-[var(--ink-3)]">{k}</span><button className="text-[var(--ink)] tabular-nums" onClick={() => void copyTxt(v)}>{v}</button></div>)}
          </div>
        ) : (
          <Row key={x.k} c={x.wait ? 'n' : x.up ? 'g' : 'r'} name={x.q + (x.p ? ':' + x.p : '')} title={x.err}
            right={(x.wait ? 'prüfe…' : x.up ? (x.ms != null ? x.ms + ' ms' : 'erreichbar') : x.err || (x.p ? 'Port zu' : 'keine Antwort')) + (x.ip && x.ip !== x.q ? ' · ' + x.ip : '')} />
        ))}
      </ScrollArea>
    </Shell>
  )
}

// ---------- Snippets: Klick kopiert ----------
type Snip = { id: string; n: string; c: string }
const SNDEF: [string, string][] = [
  ['Gruppenrichtlinien aktualisieren', 'gpupdate /force'], ['DNS-Cache leeren', 'ipconfig /flushdns'], ['Angemeldete Benutzer auf Server', 'query user /server:SERVERNAME'],
  ['AD-Konto entsperren', 'Unlock-ADAccount -Identity BENUTZERNAME'], ['Letzte Neustarts', "Get-WinEvent -FilterHashtable @{LogName='System';Id=1074} -MaxEvents 5 | Format-List TimeCreated,Message"],
  ['Freier Speicher', "Get-PSDrive -PSProvider FileSystem | Select-Object Name,@{n='Frei (GB)';e={[math]::Round($_.Free/1GB,1)}}"],
]
export function SnippetsCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const list: Snip[] = Array.isArray(S?.snip) ? (S!.snip as Snip[]) : SNDEF.map(([n, c], i) => ({ id: 'd' + i, n, c }))
  const [ed, setEd] = useState<Snip | null>(null)
  const save = (L: Snip[]) => update((s) => ({ ...s, snip: L }))
  return (
    <Shell className={className}>
      <CardHead icon={Terminal} title="Snippets">
        <HeadBtn label="Snippet hinzufügen" onClick={() => setEd({ id: uid(), n: '', c: '' })}><Plus /></HeadBtn>
      </CardHead>
      <ScrollArea className="min-h-0 flex-1 pr-2">
        {!list.length && <Empty>Noch keine Snippets – + oben.</Empty>}
        {list.map((x) => (
          <div key={x.id} className="group flex items-center gap-2 border-b border-white/[0.05] py-1.5">
            <button title={'Klick: kopieren\n' + x.c} onClick={() => void copyTxt(x.c, `📋 „${x.n}“ kopiert`)} className="min-w-0 flex-1 text-left">
              <div className="truncate text-xs text-[var(--ink)]">{x.n}</div>
              <div className="truncate font-mono text-[11px] text-[var(--ink-3)]">{x.c.split('\n')[0]}</div>
            </button>
            <button aria-label="Snippet bearbeiten" onClick={() => setEd(x)} className="grid size-6 place-items-center rounded-md text-[var(--ink-3)] opacity-0 group-hover:opacity-100 hover:text-[var(--ink)]"><Pencil className="size-3.5" /></button>
          </div>
        ))}
      </ScrollArea>
      <FormDialog open={!!ed} title={ed && list.some((x) => x.id === ed.id) ? 'Snippet bearbeiten' : 'Neues Snippet'} onClose={() => setEd(null)} values={{ n: ed?.n ?? '', c: ed?.c ?? '' }}
        fields={[{ k: 'n', label: 'Name' }, { k: 'c', label: 'Befehl / Code', type: 'area', mono: true }]}
        extra={ed && list.some((x) => x.id === ed.id) ? <Button type="button" variant="ghost" className="justify-self-start text-destructive" onClick={() => { save(list.filter((x) => x.id !== ed.id)); setEd(null) }}>Snippet löschen</Button> : undefined}
        onSave={(v) => {
          const c = String(v.c).replace(/\s+$/, '')
          if (!c.trim() || !ed) return
          const o = { ...ed, n: String(v.n).trim() || c.trim().slice(0, 30), c }
          save(list.some((x) => x.id === ed.id) ? list.map((x) => (x.id === ed.id ? o : x)) : [...list, o])
          setEd(null)
        }} />
    </Shell>
  )
}

// ---------- Security-News: Treffer mit Stichwörtern oben und markiert ----------
const NWQ: [string, string][] = [['heise', 'heise Security'], ['bsi', 'BSI / CERT-Bund'], ['bleep', 'BleepingComputer'], ['kev', 'CISA KEV']]
const NWDEF = 'Exchange, Outlook, WatchGuard, Veeam, Windows Server, Active Directory, SQL Server, proALPHA, Hyper-V, VMware, Citrix, Fortinet, Zero-Day'
type News = { t: string; l: string; s: string; d: string }
export function NewsCard({ className }: { className?: string }) {
  const { S, update } = useAppState()
  const src = (S?.nwsrc as string[] | undefined) ?? NWQ.map((x) => x[0])
  const kwS = (S?.nwkw as string | undefined) ?? NWDEF
  const [r, setR] = useState<{ items: (News & { hit?: string; ts: number })[]; errors: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [ed, setEd] = useState(false)
  const load = useCallback(async () => {
    setBusy(true)
    const x = await call<{ ok: boolean; items: News[]; errors: string[] } | null>('news', src).catch(() => null)
    setBusy(false)
    if (!x?.ok) return setR({ items: [], errors: ['News nicht abrufbar'] })
    const kw = kwS.split(/[,;\n]/).map((k) => k.trim()).filter(Boolean)
    setR({
      errors: x.errors,
      items: x.items.map((n) => { const tl = n.t.toLowerCase(); return { ...n, hit: kw.find((k) => tl.includes(k.toLowerCase())), ts: +new Date(n.d) || 0 } })
        .sort((a, b) => Number(!!b.hit) - Number(!!a.hit) || b.ts - a.ts).slice(0, 80),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src.join(','), kwS])
  usePoll(load, 30 * 6e4, [load])
  const hits = (r?.items ?? []).filter((x) => x.hit).length

  return (
    <Shell className={className}>
      <CardHead icon={Newspaper} title="Security-News" big={r?.items.length ? hits : undefined} sub={r?.items.length ? 'relevant' : undefined} subTone={hits ? 'bad' : undefined}>
        <HeadBtn label="Jetzt laden" onClick={() => void load()} spin={busy}><RefreshCw /></HeadBtn>
        <HeadBtn label="Quellen und Stichwörter" onClick={() => setEd(true)}><Settings2 /></HeadBtn>
      </CardHead>
      <ScrollArea className="min-h-0 flex-1 pr-2">
        {!!r?.errors.length && <p className="pb-1 text-[11px] text-amber-400" title={r.errors.join('\n')}>⚠ {r.errors.length} Quelle(n) gerade nicht erreichbar</p>}
        {!r ? <Empty>Lade…</Empty> : r.items.map((x, i) => {
          const sev = (x.t.match(/\[(kritisch|hoch)\]/i) || [])[1]
          return (
            <a key={i} href={/^https?:\/\//.test(x.l) ? x.l : undefined} target="_blank" rel="noreferrer" title={x.t} className={cn('block border-b border-white/[0.05] py-1.5', x.hit && 'border-l-2 border-l-red-500 pl-2')}>
              <div className={cn('line-clamp-2 text-xs', x.hit ? 'text-[var(--ink)]' : 'text-[var(--ink-2)]')}>{x.t}</div>
              <div className="mt-0.5 flex gap-2 text-[10px] text-[var(--ink-3)]">
                <span>{x.s}</span>
                {!!x.ts && <span>{/^\d{4}-\d\d-\d\d$/.test(x.d) ? fDate(x.ts) : fDT(x.ts)}</span>}
                {x.hit && <span className="text-red-400">● {x.hit}</span>}
                {sev && <span className={/krit/i.test(sev) ? 'text-red-400' : 'text-amber-400'}>{sev}</span>}
              </div>
            </a>
          )
        })}
      </ScrollArea>
      <FormDialog open={ed} title="Security-News" onClose={() => setEd(false)}
        values={{ ...Object.fromEntries(NWQ.map(([k]) => [k, src.includes(k)])), kw: kwS }}
        fields={[...NWQ.map(([k, l]) => ({ k, label: l, type: 'bool' as const })), { k: 'kw', label: 'Stichwörter zum Hervorheben (mit Komma getrennt)', type: 'area' as const }]}
        onSave={(v) => { update((s) => ({ ...s, nwsrc: NWQ.map((x) => x[0]).filter((k) => v[k]), nwkw: String(v.kw).trim() })); setEd(false) }} />
    </Shell>
  )
}
