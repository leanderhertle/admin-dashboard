import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Kachel im Stil „Glut“: glänzendes Symbol, Titel, kleine Angabe rechts oben. */
export function Tile({
  title,
  icon: Icon,
  iconColor = 'var(--glut)',
  meta,
  className,
  children,
}: {
  title?: string
  icon?: LucideIcon
  iconColor?: string
  meta?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cn('tile flex min-h-0 flex-col p-5', className)}>
      {(title || meta) && (
        <header className="mb-3 flex items-center gap-3">
          {Icon && (
            <span className="gloss grid size-10 shrink-0 place-items-center rounded-xl">
              <Icon className="size-5" style={{ color: iconColor }} strokeWidth={2} />
            </span>
          )}
          {title && <h2 className="text-[17px] font-medium text-[var(--ink)]">{title}</h2>}
          {meta && <div className="ml-auto self-start text-[11px] text-[var(--ink-2)]">{meta}</div>}
        </header>
      )}
      <div className="relative min-h-0 flex-1">{children}</div>
    </section>
  )
}

/** Große Zahl mit kleiner Einheit, wie „7h 45m“ im Vorbild */
export function Big({ children, unit, className }: { children: ReactNode; unit?: ReactNode; className?: string }) {
  return (
    <div className={cn('text-[34px] leading-none font-medium tracking-tight tabular-nums', className)}>
      {children}
      {unit && <span className="ml-1 text-base font-normal text-[var(--ink-2)]">{unit}</span>}
    </div>
  )
}

/** Weiche Linie durch Punkte (für Diagramme) */
export function smooth(pts: [number, number][]) {
  if (pts.length < 2) return ''
  let d = `M${pts[0][0]},${pts[0][1]}`
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]
    const [x1, y1] = pts[i]
    const mx = (x0 + x1) / 2
    d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`
  }
  return d
}
