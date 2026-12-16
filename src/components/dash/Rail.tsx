import { forwardRef, type ComponentProps } from 'react'
import { ArrowDownToLine, CalendarDays, Home, Inbox, Server, Settings, Sparkles, type LucideIcon } from 'lucide-react'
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
import { cn } from '@/lib/utils'

// Linke Leiste. Vorerst nur „Übersicht“ aktiv; die anderen Einträge kommen mit den Ansichten.
const ITEMS: { icon: LucideIcon; label: string; on?: boolean }[] = [
  { icon: Home, label: 'Übersicht', on: true },
  { icon: Server, label: 'IT-Tools (folgt)' },
  { icon: Inbox, label: 'Mail (folgt)' },
  { icon: CalendarDays, label: 'Kalender (folgt)' },
]

function RailBtn({ icon: Icon, label, on }: { icon: LucideIcon; label: string; on?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <GearBtn />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" className="w-72">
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

export function Rail() {
  return (
    <nav className="flex w-14 shrink-0 flex-col items-center gap-3 pt-1">
      <div className="mb-3 grid size-11 place-items-center rounded-full bg-[var(--glut)] text-lg font-bold text-[#1a0d03]">A</div>
      {ITEMS.map((it) => (
        <RailBtn key={it.label} {...it} />
      ))}
      <div className="mt-auto">
        <SettingsMenu />
      </div>
    </nav>
  )
}
