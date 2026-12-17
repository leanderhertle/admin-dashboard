import { useEffect, useState } from 'react'
import { Background } from '@/components/bg/Background'
import { DayGauge } from '@/components/dash/DayGauge'
import { DueCard } from '@/components/dash/DueCard'
import { Hero } from '@/components/dash/Hero'
import { LatencyCard } from '@/components/dash/LatencyCard'
import { PAGES, Rail } from '@/components/dash/Rail'
import { ServerCard } from '@/components/dash/ServerCard'
import { TasksCard } from '@/components/dash/TasksCard'
import { WeatherCard } from '@/components/dash/WeatherCard'
import { MailCard } from '@/components/dash/MailCard'
import { CalendarCard } from '@/components/dash/CalendarCard'
import { PhonesCard } from '@/components/dash/PhonesCard'
import { PrintersCard } from '@/components/dash/PrintersCard'
import { DrivesCard } from '@/components/dash/DrivesCard'
import { AdCard, BackupCard, CertsCard, NetCard, NewsCard, PasswordCard, SnippetsCard } from '@/components/dash/ItCards'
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

function Page({ page }: { page: string }) {
  if (page === 'mail')
    return (
      <main className="grid min-h-0 flex-1 grid-cols-12 gap-4">
        <MailCard className="col-span-4" />
        <CalendarCard className="col-span-8" />
      </main>
    )
  if (page === 'it')
    return (
      <main className="grid min-h-0 flex-1 grid-cols-12 grid-rows-3 gap-4">
        <div className="col-span-3 min-h-0 [&>section]:h-full">
          <ServerCard />
        </div>
        <CertsCard className="col-span-3" />
        <BackupCard className="col-span-3" />
        <NewsCard className="col-span-3 row-span-3" />
        <PrintersCard className="col-span-3" />
        <DrivesCard className="col-span-3" />
        <AdCard className="col-span-3" />
        <NetCard className="col-span-3" />
        <PasswordCard className="col-span-3" />
        <SnippetsCard className="col-span-3" />
      </main>
    )
  if (page === 'tel')
    return (
      <main className="grid min-h-0 flex-1 grid-cols-12 gap-4">
        <PhonesCard className="col-span-8" />
        <div className="col-span-4 min-h-0 [&>section]:h-full">
          <TasksCard />
        </div>
      </main>
    )
  return (
    <main className="grid h-[60%] min-h-[420px] shrink-0 grid-cols-12 grid-rows-[minmax(0,1fr)_minmax(0,1.15fr)] gap-4">
      <div className="col-span-3 min-h-0 [&>section]:h-full">
        <ServerCard />
      </div>
      <div className="col-span-3 min-h-0 [&>section]:h-full">
        <WeatherCard />
      </div>
      <div className="col-span-3 min-h-0 [&>section]:h-full">
        <DueCard />
      </div>
      <div className="col-span-3 row-span-2 min-h-0 [&>section]:h-full">
        <DayGauge />
      </div>
      <div className="col-span-5 min-h-0 [&>section]:h-full">
        <TasksCard />
      </div>
      <div className="col-span-4 min-h-0 [&>section]:h-full">
        <LatencyCard />
      </div>
    </main>
  )
}

function Shell() {
  const { S, update } = useAppState()
  const [ver, setVer] = useState('')
  const [app, setApp] = useState<boolean | null>(null)
  useEffect(() => {
    call<string>('version').then(setVer)
    isApp().then(setApp)
  }, [])
  const page = PAGES.some((p) => p.id === S?.rpg) ? (S!.rpg as string) : 'home'
  const setPage = (p: string) => update((s) => ({ ...s, rpg: p }))

  // Strg+←/→ blättert durch die Seiten (wie im alten Dashboard)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      const t = e.target as HTMLElement
      if (t.closest('input,textarea,select,[contenteditable=true],[role=dialog]')) return
      e.preventDefault()
      const i = PAGES.findIndex((p) => p.id === page)
      setPage(PAGES[(i + (e.key === 'ArrowRight' ? 1 : PAGES.length - 1)) % PAGES.length].id)
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  })

  return (
    <div className="relative z-10 flex h-screen gap-5 p-5">
      <Rail page={page} setPage={setPage} />
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {page === 'home' && <Hero version={(app === false ? 'Vorschau · ' : '') + ver} />}
        {!S ? <div className="grid h-[60%] place-items-center text-sm text-[var(--ink-2)]">Wird geladen…</div> : <Page page={page} />}
      </div>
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
