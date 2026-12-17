import { useEffect, useState } from 'react'
import { Background } from '@/components/bg/Background'
import { Rail, toggleFull } from '@/components/dash/Rail'
import { AddTileDialog, ViewDialog, ViewGrid, useViews } from '@/components/dash/Grid'
import type { View } from '@/lib/views'
import { call, isApp } from '@/lib/api'
import { ServersProvider } from '@/lib/servers'
import { StateProvider, useAppState } from '@/lib/state'
import { UpdateProvider } from '@/lib/update'
import { UpdateDialog } from '@/components/dash/UpdateDialog'
import { WhatsNew } from '@/components/dash/WhatsNew'
import { Toaster } from 'sonner'
import { LockKeys } from '@/lib/lock'
import { WeatherProvider } from '@/lib/weather'
import { TaskUiProvider } from '@/components/dash/TaskDialog'
import { NotesProvider } from '@/lib/notes'
import { TaskReminders } from '@/lib/reminders'
import { OutlookProvider } from '@/lib/outlook'
import { SettingsProvider } from '@/components/dash/SettingsDialog'
import { NotepadKey } from '@/lib/notepad'
import { SfProvider } from '@/lib/sf'

function Shell() {
  const { S, update } = useAppState()
  const { views } = useViews()
  const [ver, setVer] = useState('')
  const [app, setApp] = useState<boolean | null>(null)
  const [edit, setEdit] = useState(false)
  const [add, setAdd] = useState<{ stackOn?: string } | null>(null)
  const [vd, setVd] = useState<{ v: View | null } | null>(null)
  useEffect(() => {
    call<string>('version').then(setVer)
    isApp().then(setApp)
  }, [])
  const view = views.find((v) => v.id === S?.rpg) ?? views[0]
  const page = view.id
  const setPage = (p: string) => update((s) => ({ ...s, rpg: p }))

  // Strg+←/→ blättert durch die Ansichten (wie im alten Dashboard), F11 = Vollbild, Esc beendet das Bearbeiten
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'F11') return e.preventDefault(), toggleFull()
      const t = e.target as HTMLElement
      if (e.key === 'Escape' && edit && !t.closest('[role=dialog]')) return setEdit(false)
      if (!e.ctrlKey || e.altKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      if (t.closest('input,textarea,select,[contenteditable=true],[role=dialog]')) return
      e.preventDefault()
      const i = views.findIndex((p) => p.id === page)
      setPage(views[(i + (e.key === 'ArrowRight' ? 1 : views.length - 1)) % views.length].id)
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  })

  return (
    <div className="relative z-10 flex h-screen gap-5 p-5">
      <Rail views={views} page={page} setPage={setPage} edit={edit} setEdit={setEdit} onView={(v) => setVd({ v })} />
      <div className="relative flex min-w-0 flex-1 flex-col gap-4">
        {!S ? (
          <div className="grid h-[60%] place-items-center text-sm text-[var(--ink-2)]">Wird geladen…</div>
        ) : (
          <ViewGrid view={view} edit={edit} ver={(app === false ? 'Vorschau · ' : '') + ver} onAdd={(stackOn) => setAdd({ stackOn })} />
        )}
        {edit && (
          <div className="absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[rgb(24_21_18/.94)] py-1.5 pr-1.5 pl-4 text-sm text-[var(--ink-2)] shadow-2xl ring-1 ring-white/10">
            Kopf ziehen = verschieben · Ecke ziehen = Größe
            <button onClick={() => setAdd({})} className="rounded-full bg-white/10 px-3 py-1.5 text-[var(--ink)] hover:bg-white/20">
              Kachel hinzufügen
            </button>
            <button onClick={() => setEdit(false)} className="rounded-full bg-[var(--glut)] px-3 py-1.5 font-medium text-[#1a0d03]">
              Fertig
            </button>
          </div>
        )}
      </div>
      <AddTileDialog view={view} stackOn={add?.stackOn} open={!!add} onClose={() => setAdd(null)} />
      <ViewDialog view={vd?.v ?? null} open={!!vd} onClose={() => setVd(null)} onPick={setPage} />
    </div>
  )
}

export default function App() {
  return (
    <StateProvider>
      <ServersProvider>
        <WeatherProvider>
          <UpdateProvider>
            <TaskUiProvider>
              <NotesProvider>
                <OutlookProvider>
                  <LockKeys>
                  <SfProvider>
                  <SettingsProvider>
                    <Background />
                    <Shell />
                    <UpdateDialog />
                    <WhatsNew />
                    <TaskReminders />
                    <NotepadKey />
                  </SettingsProvider>
                  </SfProvider>
                  </LockKeys>
                </OutlookProvider>
              </NotesProvider>
            </TaskUiProvider>
            <Toaster
              theme="dark"
              position="bottom-right"
              closeButton
              toastOptions={{
                style: { background: 'rgb(24 21 18 / .94)', border: '1px solid rgb(255 255 255 / .08)', color: 'var(--ink)', borderRadius: 18 },
                actionButtonStyle: { background: 'var(--glut)', color: '#1a0d03', fontWeight: 600 },
              }}
            />
          </UpdateProvider>
        </WeatherProvider>
      </ServersProvider>
    </StateProvider>
  )
}
