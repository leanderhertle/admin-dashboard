import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import {
  Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Moon, Sun,
  type LucideIcon,
} from 'lucide-react'

// Standort wie im alten Dashboard (WX in dashboard.html)
const WX = { lat: 48.2186, lon: 10.0961 }

export type Hour = { time: string; t: number; feel: number; code: number; day: boolean; rain: number }
export type Weather = {
  t: number; feel: number; code: number; day: boolean; max: number; min: number
  rise: string; set: string; hours: Hour[] // die nächsten 24 Stunden ab jetzt
}

export function wxInfo(code: number, day: boolean): { icon: LucideIcon; text: string } {
  if (code === 0) return { icon: day ? Sun : Moon, text: 'klar' }
  if (code <= 2) return { icon: day ? CloudSun : CloudMoon, text: 'heiter' }
  if (code === 3) return { icon: Cloud, text: 'bewölkt' }
  if (code <= 48) return { icon: CloudFog, text: 'Nebel' }
  if (code <= 57) return { icon: CloudDrizzle, text: 'Niesel' }
  if (code <= 67 || (code >= 80 && code <= 82)) return { icon: CloudRain, text: code >= 80 ? 'Schauer' : 'Regen' }
  if (code <= 86) return { icon: CloudSnow, text: 'Schnee' }
  return { icon: CloudLightning, text: 'Gewitter' }
}

const hhmm = (iso: string) => iso.slice(11, 16)
type Ctx = { w: Weather | null; err: string }
const C = createContext<Ctx>({ w: null, err: '' })

export function WeatherProvider({ children }: { children: ReactNode }) {
  const [w, setW] = useState<Weather | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    let retry: number | undefined
    const load = async () => {
      try {
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${WX.lat}&longitude=${WX.lon}` +
          '&current=is_day,temperature_2m,apparent_temperature,weather_code' +
          '&hourly=temperature_2m,apparent_temperature,weather_code,precipitation_probability,is_day' +
          '&daily=sunrise,sunset,temperature_2m_max,temperature_2m_min&timezone=Europe%2FBerlin&forecast_days=2'
        const j = await (await fetch(url)).json()
        const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 13)
        let start = (j.hourly.time as string[]).findIndex((t) => t.slice(0, 13) >= local)
        if (start < 0) start = 0
        const hours: Hour[] = []
        for (let i = start; hours.length < 24 && i < j.hourly.time.length; i++) {
          hours.push({
            time: hhmm(j.hourly.time[i]),
            t: j.hourly.temperature_2m[i],
            feel: j.hourly.apparent_temperature[i],
            code: j.hourly.weather_code[i],
            day: !!j.hourly.is_day[i],
            rain: j.hourly.precipitation_probability[i] ?? 0,
          })
        }
        setW({
          t: j.current.temperature_2m, feel: j.current.apparent_temperature, code: j.current.weather_code,
          day: !!j.current.is_day, max: j.daily.temperature_2m_max[0], min: j.daily.temperature_2m_min[0],
          rise: hhmm(j.daily.sunrise[0]), set: hhmm(j.daily.sunset[0]), hours,
        })
        setErr('')
      } catch (e) {
        setErr(String(e)) // offline o. Ä.: in 1 Minute neuer Versuch
        retry = window.setTimeout(load, 60_000)
      }
    }
    load()
    const id = window.setInterval(load, 15 * 60 * 1000)
    return () => {
      window.clearInterval(id)
      window.clearTimeout(retry)
    }
  }, [])

  return <C.Provider value={{ w, err }}>{children}</C.Provider>
}

export const useWeather = () => useContext(C)
