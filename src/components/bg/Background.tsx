import { useEffect } from 'react'
import { useAppState } from '@/lib/state'
import { HoloBg } from './HoloBg'

export type BgMode = 'holo-warm' | 'holo-bunt' | 'ruhig'
export const BG_MODES: { id: BgMode; name: string; hint: string }[] = [
  { id: 'holo-warm', name: 'Holo warm', hint: 'Punktraster in Rot, Orange und Gelb, ruhige Welle' },
  { id: 'holo-bunt', name: 'Holo bunt', hint: 'wie bisher, alle Farben' },
  { id: 'ruhig', name: 'Ruhig', hint: 'warmes Licht, bewegt sich nicht (spart GPU)' },
]

// gespeichert in state.json als S.rbg (nur React-Version)
export const useBgMode = (): BgMode => {
  const { S } = useAppState()
  const m = S?.rbg as BgMode | undefined
  return m && BG_MODES.some((x) => x.id === m) ? m : 'holo-warm'
}

/**
 * Hintergrund-Ebenen (von hinten nach vorn): Holo-Punktraster (optional) -> warmes Licht + Vignette.
 * Auf dem Dashboard ruhiger als auf Pause/Sperre (wie im alten Dashboard: speed 0.45, gain 0.5).
 */
export function Background() {
  const mode = useBgMode()
  useEffect(() => {
    document.documentElement.classList.toggle('holo', mode !== 'ruhig')
  }, [mode])

  return (
    <div className="pointer-events-none fixed inset-0 z-0">
      {/* warm: Welle schmaler und an der Front heller (sharp/gain), dafür kaum Randleuchten -> gleiche Ruhe, aber als Welle lesbar */}
      {mode === 'holo-warm' && <HoloBg speed={0.45} gain={0.62} sharp={0.55} rim={0.25} hue0={0.0} hueSpan={0.13} sat={0.9} />}
      {mode === 'holo-bunt' && <HoloBg speed={0.45} gain={0.5} />}
      <div className="glut-light absolute inset-0" />
    </div>
  )
}
