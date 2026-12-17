import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** Runder Symbol-Knopf im Kachelkopf (⟳, ⚙, +) */
export function HeadBtn({ label, onClick, children, spin }: { label: string; onClick: () => void; children: ReactNode; spin?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button aria-label={label} onClick={onClick} className={cn('gloss grid size-8 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)] [&>svg]:size-3.5', spin && '[&>svg]:animate-spin')}>
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** Kopf einer Kachel: Symbol + Titel, Knöpfe, rechts optional große Zahl mit Unterzeile */
export function CardHead({ icon: Icon, title, children, big, sub, subTone }: { icon: LucideIcon; title: string; children?: ReactNode; big?: ReactNode; sub?: ReactNode; subTone?: 'bad' | 'warn' }) {
  return (
    <header className="mb-3 flex items-start gap-2">
      <span className="flex h-8 items-center gap-2 text-sm text-[var(--ink)]">
        <Icon className="size-4 text-[var(--glut)]" /> {title}
      </span>
      {children && <div className="ml-2 flex gap-1.5">{children}</div>}
      {(big !== undefined || sub) && (
        <div className="ml-auto text-right">
          {big !== undefined && <div className="text-[34px] leading-none font-medium text-[var(--glut)] tabular-nums">{big}</div>}
          {sub && <div className={cn('mt-1 text-[11px]', subTone === 'bad' ? 'text-red-400' : subTone === 'warn' ? 'text-amber-400' : 'text-[var(--ink-2)]')}>{sub}</div>}
        </div>
      )}
    </header>
  )
}

/** Ampel-Punkt: g = gut, y = Warnung, r = Fehler, n = neutral */
export const DOT = { g: 'bg-emerald-400', y: 'bg-amber-400', r: 'bg-red-500', n: 'bg-white/25' } as const
export type Amp = keyof typeof DOT
export const Dot = ({ c }: { c: Amp }) => <span className={cn('size-2 shrink-0 rounded-full', DOT[c])} />

export const fDate = (t: number | string) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
export const fDT = (t: number | string) => {
  const d = new Date(t), y = new Date(Date.now() - 864e5)
  return (d.toDateString() === new Date().toDateString() ? 'heute' : d.toDateString() === y.toDateString() ? 'gestern' : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })) + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
}
