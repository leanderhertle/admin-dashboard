import { useEffect, useState } from 'react'
import { Background } from '@/components/bg/Background'
import { DayGauge } from '@/components/dash/DayGauge'
import { DueCard } from '@/components/dash/DueCard'
import { Hero } from '@/components/dash/Hero'
import { LatencyCard } from '@/components/dash/LatencyCard'
import { Rail } from '@/components/dash/Rail'
import { ServerCard } from '@/components/dash/ServerCard'
import { TasksCard } from '@/components/dash/TasksCard'
import { WeatherCard } from '@/components/dash/WeatherCard'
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

function Shell() {
  const { S } = useAppState()
  const [ver, setVer] = useState('')
  const [app, setApp] = useState<boolean | null>(null)
  useEffect(() => {
    call<string>('version').then(setVer)
    isApp().then(setApp)
  }, [])

  return (
    <div className="relative z-10 flex h-screen gap-5 p-5">
      <Rail />
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <Hero version={(app === false ? 'Vorschau · ' : '') + ver} />
        {!S ? (
          <div className="grid h-[60%] place-items-center text-sm text-[var(--ink-2)]">Wird geladen…</div>
        ) : (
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
        )}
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
            <Background />
            <Shell />
            <UpdateDialog />
            <WhatsNew />
            <LockKeys />
            <TaskReminders />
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
