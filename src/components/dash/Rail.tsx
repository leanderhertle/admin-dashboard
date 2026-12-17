import { forwardRef, type ComponentProps } from 'react'
import { ArrowDownToLine, Cloud, Coffee, Eye, Home, Lock, Plus, Rocket, SlidersHorizontal, Inbox, Phone, Server, Settings, Sparkles, type LucideIcon } from 'lucide-react'
import { BG_MODES, useBgMode } from '@/components/bg/Background'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppState } from '@/lib/state'
import { useUpdate } from '@/lib/update'
import { useSettings } from './SettingsDialog'
import { useGuard } from '@/lib/lock'
import { useSf, type Btn } from '@/lib/sf'
import { cn } from '@/lib/utils'

// Linke Leiste: Seiten. Vorläufig feste Seiten; der freie Raster-Editor (Ansichten) ersetzt sie später.
export const PAGES: { id: string; icon: LucideIcon; label: string }[] = [
  { id: 'home', icon: Home, label: 'Übersicht' },
  { id: 'mail', icon: Inbox, label: 'Mail und Kalender' },
  { id: 'it', icon: Server, label: 'IT-Tools' },
  { id: 'tel', icon: Phone, label: 'Telefonliste' },
]

function RailBtn({ icon: Icon, label, on, onClick }: { icon: LucideIcon; label: string; on?: boolean; onClick?: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
          onClick={onClick}
          className={cn(
            'grid size-11 place-items-center rounded-full',
            on ? 'bg-[var(--ink)] text-[#14110e]' : 'gloss text-[var(--ink-2)] hover:text-[var(--ink)]',
          )}
        >
          <Icon className="size-[18px]" strokeWidth={2} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}
/** Schnellzugriff (früher untere Leiste): Salesforce-Leiste, eigene Buttons, Pause, Sperren, Augenschutz */
function Quick() {
  const { S } = useAppState()
  const sf = useSf()
  const g = useGuard()
  const eyeOn = !!(S?.eye as { on?: number } | undefined)?.on
  const cl = (S?.cl as Btn[] | undefined) ?? []
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button aria-label="Schnellstart" className="gloss grid size-11 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]">
            <Rocket className="size-[18px]" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="end" className="w-64">
          <DropdownMenuLabel>Schnellstart</DropdownMenuLabel>
          {cl.map((b) => (
            <DropdownMenuItem key={b.id} onSelect={() => sf.run(b)} onContextMenu={(e) => { e.preventDefault(); sf.editBtn(b.id, 'cl') }}>
              {b.n}
              <span className="ml-auto text-xs text-muted-foreground" onClick={(e) => { e.stopPropagation(); e.preventDefault(); sf.editBtn(b.id, 'cl') }}>bearbeiten</span>
            </DropdownMenuItem>
          ))}
          {!cl.length && <div className="px-2 py-1.5 text-xs text-muted-foreground">Noch keine eigenen Buttons.</div>}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => sf.editBtn(null, 'cl')}>
            <Plus /> Eigenen Button hinzufügen
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RailBtn icon={Cloud} label={'Salesforce-Leiste öffnen/schließen' + ((S?.sfhk as string) ? ` (${S!.sfhk})` : '')} on={sf.on} onClick={sf.toggle} />
      <RailBtn icon={Eye} label={eyeOn ? 'Augenschutz an – Klick = aus' : 'Augenschutz aus – Klick = an'} on={eyeOn} onClick={() => void g.eyeSet(!eyeOn)} />
      <RailBtn icon={Coffee} label="Pause (Strg+Shift+P)" onClick={() => g.start('pause')} />
      <RailBtn icon={Lock} label={'Bildschirm sperren (' + (((S?.hk as string | undefined) ?? 'Strg+Shift+L') || 'kein Kürzel') + ')'} onClick={() => g.start('lock')} />
    </>
  )
}

const GearBtn = forwardRef<HTMLButtonElement, ComponentProps<'button'>>((p, ref) => (
  <button ref={ref} aria-label="Einstellungen" className="gloss grid size-11 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]" {...p}>
    <Settings className="size-[18px]" strokeWidth={2} />
  </button>
))

/** Zahnrad: vorerst nur die Wahl des Hintergrunds (gespeichert als S.rbg) */
function SettingsMenu() {
  const { update } = useAppState()
  const mode = useBgMode()
  const upd = useUpdate()
  const settings = useSettings()
  const sf = useSf()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <GearBtn />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" className="w-72">
        <DropdownMenuItem onSelect={() => settings.open()}>
          <SlidersHorizontal /> Einstellungen…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => sf.hotkey()}>
          <Cloud /> Kürzel für die Salesforce-Leiste…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Hintergrund</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={mode} onValueChange={(v) => update((s) => ({ ...s, rbg: v }))}>
          {BG_MODES.map((m) => (
            <DropdownMenuRadioItem key={m.id} value={m.id} className="flex-col items-start gap-0">
              <span>{m.name}</span>
              <span className="text-xs text-muted-foreground">{m.hint}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => upd.setOpen(true)}>
          <ArrowDownToLine /> Nach Updates suchen
          {upd.info?.newer && <span className="ml-auto text-xs text-[var(--glut)]">{upd.info.latest} verfügbar</span>}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => upd.setNewsOpen(true)}>
          <Sparkles /> Was ist neu
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Rail({ page, setPage }: { page: string; setPage: (p: string) => void }) {
  return (
    <nav className="flex w-14 shrink-0 flex-col items-center gap-3 pt-1">
      <div className="mb-3 grid size-11 place-items-center rounded-full bg-[var(--glut)] text-lg font-bold text-[#1a0d03]">A</div>
      {PAGES.map((it) => (
        <RailBtn key={it.id} icon={it.icon} label={it.label} on={page === it.id} onClick={() => setPage(it.id)} />
      ))}
      <div className="mt-auto flex flex-col items-center gap-3">
        <Quick />
        <SettingsMenu />
      </div>
    </nav>
  )
}
