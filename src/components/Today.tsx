import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { breakOn, completion, formatTime, ymd, isFirstDayBack, isSchoolDay, nextSchoolDay, minutes, partOfDay, phaseAt, scheduleOf, type Phase } from '../lib/day'
import { headsUp, outfitFor, summarize, type HeadsUp } from '../lib/outfit'
import { live, store, uid, useStore } from '../lib/store'
import { useAuth, useMyName, useSyncStatus } from '../lib/sync'
import { useForecast } from '../lib/useForecast'
import { WeatherCredit } from './WeatherCredit'
import { describe, hourLabel, isRainCode, isSnowCode, toUnit, weatherEmoji, type Forecast } from '../lib/weather'
import type { Kid, Settings, Todo } from '../shared/model'
import { AssigneeTag } from './Assign'
import { KidEditor } from './Pickers'
import { useAccess } from '../lib/access'
import { dinnerLabel } from '../lib/meals'
import { CookTag, PlanSheet, planDinner } from './Dinners'
import { siteName } from '../lib/meals'
import { BreakSheet, shortDay } from './Breaks'
import { ComingUpCard } from './ComingUp'
import { ChangesCard } from './Notify'
import { ago, useFlash, useLatestFromOthers } from './live'
import { AuthSheet } from './Household'
import { SettingsButton } from './PageHead'
import { MovedCard } from './Moved'
import { PasskeyNudge } from './Keys'
import { eventLine, kindEmoji } from '../lib/events'
import type { HomeEvent } from '../shared/model'
import { Check, dueLabel, Lock, Sheet, todayStr, tomorrowStr } from './ui'

export type Go = (tab: 'today' | 'lists' | 'plan' | 'notes' | 'home', sub?: string) => void

/** The current time, ticking. */
function useNow(stepMs = 15_000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), stepMs)
    return () => clearInterval(t)
  }, [stepMs])
  return now
}

/** "Bitter cold this morning. Warm up the car." → first sentence, then the highlighted rest. */
function splitHeadline(text: string): [string, string] {
  const m = text.match(/^(.+?[.!?:])\s+(.+)$/)
  return m ? [m[1], m[2]] : ['', text]
}

export function Today({ go, alertBar }: { go: Go; alertBar?: ReactNode }) {
  const settings = useStore((s) => s.settings)
  const kidsMap = useStore((s) => s.kids)
  const todosMap = useStore((s) => s.todos)
  const eventsMap = useStore((s) => s.events)
  const plan = useStore((s) => s.plan)
  const meals = useStore((s) => s.meals)
  const family = useStore((s) => s.family)
  const { user, ready: authReady, available: authAvailable } = useAuth()
  const myNameNow = useMyName()
  const [loggingIn, setLoggingIn] = useState(false)
  const sync = useSyncStatus()
  const { forecast, error } = useForecast(settings.place)
  const access = useAccess()

  const now = useNow()
  const phase = phaseAt(now, settings.schedule)
  const dayWord = partOfDay(now, settings.schedule)
  const units = settings.units
  const today = todayStr()
  const tomorrow = tomorrowStr()
  const schoolToday = isSchoolDay(settings.schedule, now)
  const schoolTomorrow = isSchoolDay(settings.schedule, new Date(now.getTime() + 864e5))
  const scheduleOn = scheduleOf(settings.schedule).enabled
  const evening = phase === 'evening'
  const offWhy = breakOn(settings.schedule, evening ? tomorrow : today)?.name
  const backTomorrow = isFirstDayBack(settings.schedule, new Date(now.getTime() + 864e5))

  const kids = useMemo(() => live(kidsMap).sort((a, b) => a.name.localeCompare(b.name)), [kidsMap])
  const todos = useMemo(
    () =>
      live(todosMap)
        .filter((t) => !t.done && (!t.due || t.due <= today))
        .sort((a, b) => (a.due || '9').localeCompare(b.due || '9') || a.updatedAt - b.updatedAt),
    [todosMap, today],
  )
  const tomorrowTodos = useMemo(() => live(todosMap).filter((t) => !t.done && t.due === tomorrow), [todosMap, tomorrow])

  const alert =
    pickAlert(phase, forecast, settings, schoolToday, schoolTomorrow) ?? (access.events ? eventAlert(phase, eventsMap, now) : null)
  const firstName = myNameNow?.split(' ')[0]
  const weekday = now.toLocaleDateString(undefined, { weekday: 'long' })
  const [lead, mark] = alert ? splitHeadline(alert.text) : [`Good ${dayWord}${firstName ? ',' : '.'}`, firstName ? `${firstName}.` : '']
  const dek = weatherDek(forecast, units, evening, error, !!settings.place)

  const dinner = dinnerLabel(evening ? tomorrow : today, plan, meals)

  return (
    <>
      <header className="mast">
        <span className="logo">
          <svg viewBox="0 0 34 34" aria-hidden>
            <circle cx="17" cy="17" r="17" fill="#d9a441" />
            <path d="M8 17l9-7 9 7M11 16v9h12v-9" fill="none" stroke="#264e59" strokeWidth="2.6" strokeLinejoin="round" />
          </svg>
          <span>{family?.name || 'The Homestead'}</span>
        </span>
        <span className="side">
          {!user && authReady && authAvailable && (
            <button className="hero-login" onClick={() => setLoggingIn(true)}>
              Log in
            </button>
          )}
          {user && (
            <span className={`sync-dot ${sync}`} aria-live="polite">
              <i />
              {sync === 'syncing' ? 'Syncing' : sync === 'offline' ? 'Offline' : sync === 'error' ? 'Not synced' : <span className="sr-only">Synced</span>}
            </span>
          )}
          <SettingsButton go={go} />
        </span>
      </header>

      {alertBar}
      <Clock now={now} settings={settings} eventsMap={access.events ? eventsMap : undefined} />

      <section className="cover" aria-label="Today">
        <div className="eyebrow">
          {weekday} {dayWord}
          {scheduleOn && !evening && !schoolToday && <span className="tag">{offWhy ?? 'No school'}</span>}
          {scheduleOn && evening && <span className="tag">{backTomorrow ? 'Back to school tomorrow' : schoolTomorrow ? 'School tomorrow' : (offWhy ?? 'No school tomorrow')}</span>}
        </div>
        <h1>
          {lead}
          {lead && mark ? ' ' : ''}
          {mark && <span className="mk">{mark}</span>}
        </h1>
        {dek && <p className="dek">{dek}</p>}
      </section>

      <Strip
        go={go}
        evening={evening}
        forecast={forecast}
        units={units}
        todos={todos}
        tomorrowTodos={tomorrowTodos}
        dinner={access.meals ? (dinner?.name ?? 'Not planned') : undefined}
      />
      <LiveLine />

      <div className="stack today-stack">
        <MovedCard />
        <PasskeyNudge />
        <ChangesCard />

        {phase === 'morning' && (
          <>
            <DayWeather forecast={forecast} settings={settings} units={units} day="today" now={now} go={go} />
            {access.outfits && <DressCard kids={kids} forecast={forecast} day="today" />}
            {access.todos && <TodoCard todos={todos} go={go} title="To-dos" />}
            {access.events && <ComingUpCard limit={3} />}
          </>
        )}

        {(phase === 'midday' || phase === 'pickup') && (
          <>
            <DayWeather forecast={forecast} settings={settings} units={units} day="today" now={now} go={go} />
            {access.todos && <TodoCard todos={todos} go={go} title={phase === 'pickup' ? 'Left for today' : 'Still to do today'} />}
            {access.meals && !dinner && <DinnerCard date={today} when="today" go={go} />}
            {access.events && <ComingUpCard limit={3} />}
          </>
        )}

        {evening && (
          <>
            {access.todos && <EveningReset todos={todos} tomorrowTodos={tomorrowTodos} schoolTomorrow={schoolTomorrow} scheduleOn={scheduleOn} />}
            <DayWeather forecast={forecast} settings={settings} units={units} day="tomorrow" now={now} go={go} />
            {access.outfits && <DressCard kids={kids} forecast={forecast} day="tomorrow" />}
            {access.meals && !dinner && <DinnerCard date={tomorrow} when="tomorrow" go={go} />}
            {access.events && <ComingUpCard emptyPrompt limit={3} />}
          </>
        )}

        <ShareNudge go={go} />
        {loggingIn && <AuthSheet initialMode="signin" onClose={() => setLoggingIn(false)} />}
        {access.manage && <SchoolToggle settings={settings} />}
      </div>
    </>
  )
}

/** The big clock, with a countdown to whatever's next. */
function Clock({ now, settings, eventsMap }: { now: Date; settings: Settings; eventsMap?: Record<string, HomeEvent> }) {
  const parts = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).formatToParts(now)
  const main = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim()
  const period = parts.find((p) => p.type === 'dayPeriod')?.value
  const next = nextUp(now, settings, eventsMap)
  return (
    <div className="clock">
      <time dateTime={now.toISOString()} aria-label={now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}>
        {main}
        {period && <small>{period}</small>}
      </time>
      {next && (
        <span className="until">
          <b>{next.big}</b>
          {next.small}
        </span>
      )}
    </div>
  )
}

function inWords(mins: number) {
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h} hr ${m} min` : `${h} hr`
}

/** What the clock counts down to: drop-off, pickup, today's next timed event, or tomorrow's drop-off. */
function nextUp(now: Date, settings: Settings, eventsMap?: Record<string, HomeEvent>): { big: string; small: string } | null {
  const s = scheduleOf(settings.schedule)
  const t = now.getHours() * 60 + now.getMinutes()
  const cands: { at: number; label: string }[] = []
  if (isSchoolDay(settings.schedule, now)) {
    cands.push({ at: minutes(s.dropoff), label: 'to drop-off' }, { at: minutes(s.pickup), label: 'to pickup' })
  }
  if (eventsMap) {
    const today = ymd(now)
    for (const e of Object.values(eventsMap)) {
      if (!e.deleted && e.date === today && e.time) cands.push({ at: minutes(e.time), label: `to ${e.title}` })
    }
  }
  const soon = cands.filter((c) => c.at > t && c.at - t <= 4 * 60).sort((a, b) => a.at - b.at)[0]
  if (soon) return { big: inWords(soon.at - t), small: soon.label }
  if (phaseAt(now, settings.schedule) === 'evening' && isSchoolDay(settings.schedule, new Date(now.getTime() + (t < 180 ? 0 : 864e5))))
    return { big: `Drop-off ${formatTime(s.dropoff)}`, small: t < 180 ? 'this morning' : 'tomorrow' }
  return null
}

function weatherDek(forecast: Forecast | null, units: 'F' | 'C', tomorrow: boolean, error: string | null, hasPlace: boolean) {
  if (!hasPlace) return 'Set your town in Settings to get the forecast and what to wear.'
  if (!forecast) return error ?? 'Checking the sky…'
  if (tomorrow) {
    const d = forecast.tomorrow
    if (!d) return null
    const p = d.precipProb >= 20 ? ` ${d.precipProb}% chance of ${isSnowCode(d.code) ? 'snow' : 'rain'}.` : ' Dry.'
    return `Tomorrow: ${describe(d.code).toLowerCase()}, high of ${toUnit(d.hi, units)}°, low ${toUnit(d.lo, units)}°.${p}`
  }
  const c = forecast.current
  const feels = Math.abs(c.feels - c.temp) >= 4 ? `, feels like ${toUnit(c.feels, units)}°` : ''
  return `${describe(c.code)} and ${toUnit(c.temp, units)}°${feels}. High of ${toUnit(forecast.today.hi, units)}°, low ${toUnit(forecast.today.lo, units)}°.`
}

/** Three big numbers in place of the old tiles. Each one opens its list. */
function Strip({
  go,
  evening,
  forecast,
  units,
  todos,
  tomorrowTodos,
  dinner,
}: {
  go: Go
  evening: boolean
  forecast: Forecast | null
  units: 'F' | 'C'
  todos: Todo[]
  tomorrowTodos: Todo[]
  dinner?: string
}) {
  const access = useAccess()
  const groceries = useStore((s) => live(s.groceries).filter((g) => !g.checked && !g.stocked).length)
  const items: { key: string; big: string; small: string; onClick?: () => void }[] = []
  if (evening) {
    if (access.todos) {
      const left = todos.filter((t) => !t.repeat).length
      items.push({ key: 'left', big: String(left), small: 'left today', onClick: () => go('lists', 'todos') })
      items.push({ key: 'tmrw', big: String(tomorrowTodos.length), small: 'due tomorrow', onClick: () => go('lists', 'todos:upcoming') })
    }
    if (dinner) items.push({ key: 'dinner', big: dinner, small: 'tomorrow night', onClick: () => go('plan') })
    if (forecast?.tomorrow && items.length < 3) items.push({ key: 'wx', big: `${toUnit(forecast.tomorrow.hi, units)}°`, small: 'high tomorrow' })
  } else {
    if (forecast) items.push({ key: 'wx', big: `${toUnit(forecast.current.temp, units)}°`, small: 'now' })
    if (access.todos) items.push({ key: 'todos', big: String(todos.length), small: todos.length === 1 ? 'to-do' : 'to-dos', onClick: () => go('lists', 'todos') })
    if (dinner) items.push({ key: 'dinner', big: dinner, small: 'tonight', onClick: () => go('plan') })
    if (access.groceries && items.length < 3) items.push({ key: 'groc', big: String(groceries), small: 'groceries', onClick: () => go('lists', 'groceries') })
  }
  const shown = items.slice(0, 3)
  const flash = useFlash(shown.map((i) => i.big).join('|'))
  if (!shown.length) return null
  return (
    <div className={`strip${flash ? ' flash' : ''}`} style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
      {shown.map((i) =>
        i.onClick ? (
          <button key={i.key} onClick={i.onClick}>
            <b className={i.big.length > 6 ? 'long' : undefined}>{i.big}</b>
            <i>{i.small}</i>
          </button>
        ) : (
          <div key={i.key}>
            <b className={i.big.length > 6 ? 'long' : undefined}>{i.big}</b>
            <i>{i.small}</i>
          </div>
        ),
      )}
    </div>
  )
}

/** "Kelli added milk to groceries · 5 min ago", for households of more than one. */
function LiveLine() {
  const family = useStore((s) => s.family)
  const sync = useSyncStatus()
  const latest = useLatestFromOthers()
  const now = useNow(30_000).getTime()
  if ((family?.members.length ?? 0) < 2) return null
  return (
    <div className="liveline" aria-live="polite">
      <i className={sync === 'offline' || sync === 'error' ? 'off' : ''} aria-hidden />
      {sync === 'offline' ? (
        <span>Offline. Changes will sync when you’re back.</span>
      ) : latest ? (
        <span>
          <b>{latest.who}</b> {latest.what} <span className="muted">· {ago(latest.at, now)}</span>
        </span>
      ) : (
        <span>Live with your household</span>
      )}
    </div>
  )
}

/** The day's weather at the moments that matter: drop-off, midday, pickup, evening. */
function DayWeather({ forecast, settings, units, day, now, go }: { forecast: Forecast | null; settings: Settings; units: 'F' | 'C'; day: 'today' | 'tomorrow'; now: Date; go: Go }) {
  const [hourly, setHourly] = useState(false)
  if (!settings.place)
    return (
      <section className="card" aria-label="Weather">
        <div className="card-head">
          <h2>Weather</h2>
        </div>
        <p className="empty">Set your town to get the forecast and what to wear.</p>
        <button className="btn" onClick={() => go('home', 'place')}>
          Set location
        </button>
      </section>
    )
  if (!forecast) return null
  const hours = day === 'today' ? forecast.hours : forecast.tomorrowHours
  if (!hours.length) return null
  const date = day === 'today' ? now : new Date(now.getTime() + 864e5)
  const s = scheduleOf(settings.schedule)
  const school = isSchoolDay(settings.schedule, date)
  const slots: { label: string; hour: number }[] = school
    ? [
        { label: `Drop-off`, hour: Math.floor(minutes(s.dropoff) / 60) },
        { label: 'Noon', hour: 12 },
        { label: 'Pickup', hour: Math.floor(minutes(s.pickup) / 60) },
        { label: 'Evening', hour: 18 },
      ]
    : [
        { label: 'Morning', hour: 9 },
        { label: 'Noon', hour: 12 },
        { label: 'Afternoon', hour: 15 },
        { label: 'Evening', hour: 18 },
      ]
  const nowHour = now.getHours()
  const summary = day === 'today' ? forecast.today : forecast.tomorrow
  const strip = day === 'today' ? [...forecast.hours.filter((h) => h.hour >= nowHour), ...forecast.tomorrowHours].slice(0, 14) : forecast.tomorrowHours.filter((h) => h.hour >= 6).slice(0, 16)
  const c = summarize(hours)
  const outfitNote = c && c.afternoonFeels - c.morningFeels >= 15 ? `Warms up ${Math.round(c.afternoonFeels - c.morningFeels)}° by afternoon.` : null
  return (
    <section className="card" aria-label={day === 'today' ? "Today's weather" : "Tomorrow's weather"}>
      <div className="card-head">
        <h2>{day === 'today' ? 'Weather today' : 'Weather tomorrow'}</h2>
        <button className="link" onClick={() => setHourly(!hourly)}>
          {hourly ? 'Less' : 'Hourly'}
        </button>
      </div>
      <div className="moments">
        {slots.map((slot) => {
          const h = hours.find((x) => x.hour === slot.hour)
          if (!h) return <div key={slot.label} />
          const past = day === 'today' && slot.hour < nowHour
          const word = isSnowCode(h.code) ? 'snow' : 'rain'
          return (
            <div key={slot.label} className={past ? 'past' : undefined}>
              <span className="when">{slot.label}</span>
              <span className="e" aria-hidden>
                {weatherEmoji(h.code, h.hour >= 7 && h.hour < 18)}
              </span>
              <b>{toUnit(h.temp, units)}°</b>
              <span className="p">{h.precipProb >= 20 ? `${h.precipProb}% ${word}` : ''}</span>
            </div>
          )
        })}
      </div>
      {summary && (
        <p className="wx-line">
          {day === 'today' && (summary.precipProb >= 20 ? `${summary.precipProb}% chance of ${isSnowCode(summary.code) ? 'snow' : 'rain'}. ` : 'Dry all day. ')}
          {outfitNote ? `${outfitNote} ` : ''}
          <span className="muted">{forecast.place.name}</span>
        </p>
      )}
      {hourly && (
        <div className="hours flat" aria-label="Hourly forecast">
          {strip.map((h, i) => (
            <div key={h.time} className={`hour${i === 0 && day === 'today' ? ' now' : ''}`}>
              <div>{i === 0 && day === 'today' ? 'Now' : hourLabel(h.hour).replace(' ', '')}</div>
              <div aria-hidden>{weatherEmoji(h.code, h.hour >= 7 && h.hour < 18)}</div>
              <div className="t">{toUnit(h.temp, units)}°</div>
              <div className="p">{h.precipProb >= 20 ? `${h.precipProb}%` : ''}</div>
            </div>
          ))}
        </div>
      )}
      <WeatherCredit note="Tips and what to wear are ours, based on it." />
    </section>
  )
}

/** If the weather is quiet, the hero line points at what's on the calendar instead. */
function eventAlert(phase: Phase, events: Record<string, HomeEvent>, now: Date): HeadsUp | null {
  const today = ymd(now)
  const tomorrow = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const live = Object.values(events).filter((e) => !e.deleted)
  const byTime = (a: HomeEvent, b: HomeEvent) => (a.time ?? '99').localeCompare(b.time ?? '99')
  if (phase === 'evening') {
    const next = live.filter((e) => e.date === tomorrow).sort(byTime)[0]
    if (!next) return null
    if (next.kind === 'trip') return { emoji: '✈️', text: `${next.title} starts tomorrow.` }
    return { emoji: kindEmoji(next.kind), text: `Tomorrow: ${eventLine(next)}.` }
  }
  const nowHM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const next = live.filter((e) => e.date === today && e.kind !== 'trip' && (!e.time || e.time >= nowHM)).sort(byTime)[0]
  return next ? { emoji: kindEmoji(next.kind), text: `Today: ${eventLine(next)}.` } : null
}

function pickAlert(phase: Phase, forecast: Forecast | null, settings: Settings, schoolToday: boolean, schoolTomorrow: boolean): HeadsUp | null {
  if (phase === 'evening') {
    const scheduleOn = scheduleOf(settings.schedule).enabled
    const c = forecast ? summarize(forecast.tomorrowHours) : null
    const h = c && headsUp(c, forecast!.tomorrowHours, 'tomorrow')
    if (h) return h
    if (isFirstDayBack(settings.schedule, new Date(Date.now() + 864e5))) return { emoji: '🎒', text: 'Back to school tomorrow. Find the backpacks tonight.' }
    // On a long break this would be the same line every night, so it's only for the first one.
    if (breakOn(settings.schedule, todayStr()) && breakOn(settings.schedule, tomorrowStr())) return null
    if (scheduleOn && !schoolTomorrow) return { emoji: '🛋️', text: 'No school tomorrow. Enjoy the slower morning.' }
    return null
  }
  if (!forecast) return null
  if (phase === 'midday' || phase === 'pickup') {
    const p = pickupWeather(forecast, settings)
    if (p && schoolToday && p.rain) return { emoji: '☔', text: `Rain around pickup at ${p.time}. Grab the umbrellas.` }
    if (p && schoolToday && p.coldDrop) return { emoji: '🧥', text: `It cools to ${Math.round(p.feels)}° by pickup. Bring a layer.` }
  }
  const c = summarize(forecast.hours)
  return c && phase === 'morning' ? headsUp(c, forecast.hours) : null
}

function pickupWeather(forecast: Forecast, settings: Settings) {
  const s = scheduleOf(settings.schedule)
  const ph = Math.floor(minutes(s.pickup) / 60)
  const around = forecast.hours.filter((h) => h.hour >= ph - 1 && h.hour <= ph + 1)
  const at = forecast.hours.find((h) => h.hour === ph)
  if (!at || !around.length) return null
  const morning = forecast.hours.filter((h) => h.hour >= 7 && h.hour <= 9)
  const precip = Math.max(...around.map((h) => h.precipProb))
  return {
    time: formatTime(s.pickup),
    hour: at,
    precip,
    rain: precip >= 50 || around.some((h) => isRainCode(h.code) && h.precipProb >= 40),
    feels: at.feels,
    coldDrop: morning.length > 0 && at.feels < Math.min(...morning.map((h) => h.feels)) - 5,
  }
}

function EveningReset({ todos, tomorrowTodos, schoolTomorrow, scheduleOn }: { todos: Todo[]; tomorrowTodos: Todo[]; schoolTomorrow: boolean; scheduleOn: boolean }) {
  const today = todayStr()
  const tomorrow = tomorrowStr()
  const leftover = todos.filter((t) => !t.repeat)
  const [text, setText] = useState('')
  const moveAll = () => leftover.forEach((t) => store.update('todos', t.id, { due: tomorrow }))
  const add = () => {
    const title = text.trim()
    if (!title) return
    store.upsert('todos', { id: uid(), updatedAt: 0, title, done: false, due: tomorrow })
    setText('')
  }
  return (
    <section className="card" aria-label="Tonight">
      <div className="card-head">
        <h2>Set up tomorrow</h2>
        {scheduleOn && <span className="muted">{schoolTomorrow ? 'School day' : 'No school'}</span>}
      </div>
      {leftover.length > 0 && (
        <div className="leftover">
          <div className="toggle" style={{ paddingTop: 0 }}>
            <span>
              <b>
                {leftover.length} left from today
              </b>
            </span>
            <button className="btn small" onClick={moveAll}>
              Move to tomorrow
            </button>
          </div>
          <ul className="rows">
            {leftover.slice(0, 5).map((t) => (
              <li key={t.id} className="row">
                <Check on={false} label={`Done: ${t.title}`} onToggle={() => store.update('todos', t.id, completion(t, today))} />
                <span className="txt">{t.title}{t.ownerOnly && <Lock />}</span>
                <button className="x" style={{ fontSize: 13, width: 'auto', padding: '0 8px', opacity: 1 }} onClick={() => store.update('todos', t.id, { due: tomorrow })}>
                  Tomorrow ›
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="eyebrow" style={{ margin: leftover.length ? '14px 0 6px' : '0 0 6px' }}>
        On tomorrow’s list
      </div>
      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add something for tomorrow" aria-label="New to-do for tomorrow" />
      </form>
      {tomorrowTodos.length ? (
        <ul className="rows">
          {tomorrowTodos.map((t) => (
            <li key={t.id} className="row">
              <span className="dot" aria-hidden>
                {t.repeat ? '↻' : '•'}
              </span>
              <span className="txt">{t.title}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty">Nothing yet. A clear morning.</div>
      )}
    </section>
  )
}

/** "No school today?" for snow days and sick days, and the way in to a longer break. */
function SchoolToggle({ settings }: { settings: Settings }) {
  const s = scheduleOf(settings.schedule)
  const today = todayStr()
  const [sheet, setSheet] = useState<string | 'new' | null>(null)
  const on = breakOn(s, today)
  if (on) {
    const back = nextSchoolDay(s, on.to)
    return (
      <>
        <div className="school-line">
          <span>{on.name} until {shortDay(on.to)}.</span>
          {back && <span>Back to school {shortDay(back)}.</span>}
          <button className="textlink" onClick={() => setSheet(on.id)}>
            Change
          </button>
        </div>
        {sheet && <BreakSheet id={sheet} onClose={() => setSheet(null)} />}
      </>
    )
  }
  const normallySchool = s.enabled && s.days.includes(new Date().getDay())
  if (!normallySchool) return null
  const off = s.offDates?.includes(today)
  const setOff = (v: boolean) => {
    const cutoff = ymd(new Date(Date.now() - 30 * 864e5))
    const recent = (s.offDates ?? []).filter((d) => d >= cutoff) // keep the list short
    store.updateSettings({ schedule: { ...s, offDates: v ? [...new Set([...recent, today])] : recent.filter((d) => d !== today) } })
  }
  return (
    <>
      <div className="school-line">
        <button className="textlink" onClick={() => setOff(!off)}>
          {off ? 'Actually, there is school today' : 'No school today?'}
        </button>
        <button className="textlink" onClick={() => setSheet('new')}>
          On a longer break?
        </button>
      </div>
      {sheet && <BreakSheet onClose={() => setSheet(null)} />}
    </>
  )
}

const HIDE_KID_PROMPT = 'homestead:hideKidPrompt'
const EVERYONE: Kid = { id: 'everyone', updatedAt: 0, name: 'Everyone', ageGroup: 'kid', runsCold: false, color: '#8a7a68' }

function DressCard({ kids, forecast, day }: { kids: Kid[]; forecast: Forecast | null; day: 'today' | 'tomorrow' }) {
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [hidePrompt, setHidePrompt] = useState(() => {
    try {
      return localStorage.getItem(HIDE_KID_PROMPT) === '1'
    } catch {
      return false
    }
  })
  const dismiss = () => {
    setHidePrompt(true)
    try {
      localStorage.setItem(HIDE_KID_PROMPT, '1')
    } catch {
      /* ignore */
    }
  }
  // With no kids added, give one general pick so the card is useful right away.
  const people = kids.length ? kids : [EVERYONE]
  const cond = forecast ? summarize(day === 'tomorrow' ? forecast.tomorrowHours : forecast.hours) : null
  if (!forecast) return null
  const title = day === 'tomorrow' ? (kids.length ? 'Lay out clothes' : 'What to wear tomorrow') : kids.length ? 'Dress the kids' : 'What to wear'

  return (
    <section className="card" aria-label={title}>
      <div className="card-head">
        <h2>{title}</h2>
        {day === 'tomorrow' && <span className="muted">For tomorrow</span>}
      </div>
      {!cond ? (
        <p className="empty">The forecast for {day} isn’t ready yet.</p>
      ) : (
        <ul className="wear">
          {people.map((k) => {
            const o = outfitFor(k, cond)
            const items = o.items.map((it) => it.label)
            const isOpen = open === k.id
            return (
              <li key={k.id} onClick={() => setOpen(isOpen ? null : k.id)} style={{ cursor: o.tips.length ? 'pointer' : undefined }}>
                <span className="avatar" style={{ ['--kid' as string]: k.color }} aria-hidden>
                  {k.name.slice(0, 1).toUpperCase()}
                </span>
                <p>
                  <b>
                    {kids.length ? `${k.name}: ` : ''}
                    {o.headline.toLowerCase().replace(/^./, (c) => (kids.length ? c : c.toUpperCase()))}
                  </b>
                  <br />
                  {items.map((x, i) => (i ? x.charAt(0).toLowerCase() + x.slice(1) : x)).join(', ')}
                  {o.tips.length > 0 && (isOpen ? o.tips.map((t) => <span key={t} className="tip">{t}</span>) : <span className="tip">{o.tips[0]}</span>)}
                </p>
              </li>
            )
          })}
        </ul>
      )}
      {!kids.length && !hidePrompt && (
        <div className="soft-prompt">
          <div>
            <b>Want a pick for each kid?</b>
            <div className="muted">Just an age range. A nickname is optional, and it stays private to your household.</div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button className="btn small" onClick={() => setAdding(true)}>
              Add a kid
            </button>
            <button className="btn small ghost" onClick={dismiss}>
              Not now
            </button>
          </div>
        </div>
      )}
      {adding && (
        <Sheet title="Add a kid" onClose={() => setAdding(false)}>
          <KidEditor
            index={kids.length}
            onSave={(k) => {
              store.upsert('kids', { ...k, id: uid(), updatedAt: 0 })
              setAdding(false)
            }}
          />
        </Sheet>
      )}
    </section>
  )
}

const SHOW = 3

function TodoCard({ todos, go, title = 'Today' }: { todos: Todo[]; go: Go; title?: string }) {
  const [text, setText] = useState('')
  const add = () => {
    const title = text.trim()
    if (!title) return
    store.upsert('todos', { id: uid(), updatedAt: 0, title, done: false, due: todayStr() })
    setText('')
  }
  return (
    <section className="card" aria-label="Today's to-dos">
      <div className="card-head">
        <h2>{title}</h2>
        <button className="link" onClick={() => go('lists', 'todos')}>
          See all
        </button>
      </div>
      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add something for today" aria-label="New to-do for today" />
      </form>
      {todos.length ? (
        <ul className="rows">
          {todos.slice(0, SHOW).map((t) => {
            const due = dueLabel(t.due)
            return (
              <li key={t.id} className="row">
                <Check on={t.done} label={`Done: ${t.title}`} onToggle={() => store.update('todos', t.id, completion(t, todayStr()))} />
                <span className="txt">
                  {t.title}
                  {t.ownerOnly && <Lock />}
                  {t.repeat && <span className="repeat" aria-label="repeats"> ↻</span>}
                  {due && due.late ? <span className="sub late">{due.text}</span> : t.remindAt && <span className="sub">⏰ {formatTime(t.remindAt)}</span>}
                </span>
                <AssigneeTag id={t.assignee} />
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="empty">All clear for today.</div>
      )}
      {todos.length > SHOW && (
        <button className="more" onClick={() => go('lists', 'todos')}>
          {todos.length - SHOW} more today
        </button>
      )}
    </section>
  )
}

/** "Tonight: tacos" — or a quick way to decide. */
function DinnerCard({ date, when, go }: { date: string; when: 'today' | 'tomorrow'; go: Go }) {
  const plan = useStore((s) => s.plan)
  const mealsMap = useStore((s) => s.meals)
  const access = useAccess()
  const [sheet, setSheet] = useState<{ pick?: string } | null>(null)
  const label = dinnerLabel(date, plan, mealsMap)
  const favorites = useMemo(
    () =>
      live(mealsMap)
        .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name))
        .slice(0, 6),
    [mealsMap],
  )
  const title = when === 'today' ? 'Tonight' : 'Tomorrow night'
  if (!label && !access.manage) return null
  const meals = live(mealsMap)
  return (
    <section className="card dinner" aria-label={`Dinner ${when}`}>
      <div className="card-head">
        <span className="eyebrow">{title}</span>
        <button className="link" onClick={() => go('plan')}>
          See all
        </button>
      </div>
      {label ? (
        <button className="dinner-now" disabled={!access.manage} onClick={() => setSheet({})}>
          <span className="big-emoji" aria-hidden>
            {label.emoji}
          </span>
          <span>{label.name}</span>
        </button>
      ) : null}
      {label && (label.cook || label.recipeUrl) && (
        <div className="dinner-meta">
          {label.cook && <CookTag userId={label.cook} />}
          {label.recipeUrl && (
            <a href={label.recipeUrl} target="_blank" rel="noopener noreferrer" className="link">
              📖 Recipe <span className="muted">· {siteName(label.recipeUrl)}</span>
            </a>
          )}
        </div>
      )}
      {label ? null : (
        <>
          <h2 style={{ margin: '0 0 10px' }}>What’s for dinner?</h2>
          {favorites.length ? (
            <div className="chips" style={{ marginTop: 0 }}>
              {favorites.map((m) => (
                <button
                  key={m.id}
                  className="chip pick"
                  onClick={() => {
                    planDinner(date, { mealId: m.id })
                    setSheet({ pick: m.id })
                  }}
                >
                  {m.emoji || '🍽️'} {m.name}
                </button>
              ))}
              <button className="chip pick" onClick={() => setSheet({})}>
                Something else…
              </button>
            </div>
          ) : (
            <button className="btn ghost block" onClick={() => go('plan')}>
              Plan this week’s dinners
            </button>
          )}
        </>
      )}
      {sheet && (
        <PlanSheet
          date={date}
          label={when === 'today' ? 'Tonight' : 'Tomorrow'}
          meals={meals}
          initialPick={sheet.pick}
          onClose={() => setSheet(null)}
        />
      )}
    </section>
  )
}

const FIRST_USE = 'homestead:firstUse'
const SHARE_SNOOZE = 'homestead:shareSnooze'
const read = (k: string) => {
  try {
    return Number(localStorage.getItem(k)) || 0
  } catch {
    return 0
  }
}
const write = (k: string, v: number) => {
  try {
    localStorage.setItem(k, String(v))
  } catch {
    /* ignore */
  }
}

/**
 * For people who skipped sign-up: after a few days of real use, one gentle,
 * dismissible prompt that sharing exists. Never on day one, never nagging.
 */
function ShareNudge({ go }: { go: Go }) {
  const { user, ready, available } = useAuth()
  const counts = useStore((s) => Object.values(s.todos).length + Object.values(s.groceries).length + Object.values(s.notes).length)
  const [hidden, setHidden] = useState(false)
  const now = Date.now()
  let first = read(FIRST_USE)
  if (!first) write(FIRST_USE, (first = now))
  if (hidden || !ready || !available || user) return null
  if (now - first < 3 * 864e5 || counts < 3 || read(SHARE_SNOOZE) > now) return null
  const snooze = (days: number) => {
    write(SHARE_SNOOZE, now + days * 864e5)
    setHidden(true)
  }
  return (
    <section className="card nudge" aria-label="Share with your household">
      <div className="nudge-row">
        <span className="big-emoji" aria-hidden>
          🏡
        </span>
        <div>
          <h2 style={{ margin: 0 }}>Share this with your partner?</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Same lists on both phones, live. Add a grandparent or sitter too, and pick exactly what they see.
          </p>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn ghost" onClick={() => snooze(14)}>
          Not now
        </button>
        <button className="btn block" onClick={() => go('home', 'people')}>
          Set up sharing
        </button>
      </div>
      <button className="textlink" style={{ paddingLeft: 0, fontSize: 13, color: 'var(--muted)' }} onClick={() => snooze(3650)}>
        Just me here, don’t ask again
      </button>
    </section>
  )
}
