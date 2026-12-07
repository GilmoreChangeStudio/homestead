import { useMemo, useState } from 'react'
import { completion, formatTime, ymd, isSchoolDay, minutes, phaseAt, phasesFor, scheduleOf, type Phase } from '../lib/day'
import { headsUp, outfitFor, summarize, type HeadsUp } from '../lib/outfit'
import { live, store, uid, useStore } from '../lib/store'
import { useAuth, useMyName, useSyncStatus } from '../lib/sync'
import { useForecast } from '../lib/useForecast'
import { describe, hourLabel, isRainCode, toUnit, weatherEmoji, type Forecast } from '../lib/weather'
import { addGrocery } from '../lib/groceries'
import type { Grocery, Kid, Settings, Todo } from '../shared/model'
import { AssigneeTag } from './Assign'
import { KidEditor } from './Pickers'
import { useAccess } from '../lib/access'
import { dinnerLabel } from '../lib/meals'
import { CookTag, PlanSheet, planDinner } from './Dinners'
import { siteName } from '../lib/meals'
import { ComingUpCard } from './ComingUp'
import { ChangesCard } from './Notify'
import { Glance } from './Glance'
import { AuthSheet } from './Household'
import { eventLine, kindEmoji } from '../lib/events'
import type { HomeEvent } from '../shared/model'
import { Check, dueLabel, Lock, Sheet, todayStr, tomorrowStr } from './ui'

export type Go = (tab: 'today' | 'lists' | 'notes' | 'home', sub?: string) => void

const HERO: Record<Phase, { bg: string; night: boolean; hi: string }> = {
  morning: { bg: 'linear-gradient(160deg,#ffe6b8 0%,#ffc070 48%,#f4845f 100%)', night: false, hi: 'Good morning' },
  midday: { bg: 'linear-gradient(160deg,#d6ecff 0%,#a7d3f2 45%,#ffd9a0 100%)', night: false, hi: 'Good afternoon' },
  pickup: { bg: 'linear-gradient(160deg,#ffe0b0 0%,#f6b37a 45%,#e9867a 100%)', night: false, hi: 'Pickup time' },
  evening: { bg: 'linear-gradient(160deg,#25285a 0%,#3b2d6a 55%,#6b3e6c 100%)', night: true, hi: 'Good evening' },
}

export function Today({ go }: { go: Go }) {
  const settings = useStore((s) => s.settings)
  const kidsMap = useStore((s) => s.kids)
  const todosMap = useStore((s) => s.todos)
  const groceriesMap = useStore((s) => s.groceries)
  const notesMap = useStore((s) => s.notes)
  const eventsMap = useStore((s) => s.events)
  const family = useStore((s) => s.family)
  const { user, ready: authReady, available: authAvailable } = useAuth()
  const myNameNow = useMyName()
  const [loggingIn, setLoggingIn] = useState(false)
  const sync = useSyncStatus()
  const { forecast, error } = useForecast(settings.place)
  const access = useAccess()

  const now = new Date()
  const nowPhase = phaseAt(now, settings.schedule)
  const [picked, setPicked] = useState<Phase | null>(null)
  const phases = phasesFor(now, settings.schedule)
  const phase = picked && phases.some((p) => p.id === picked) ? picked : nowPhase
  const hero = HERO[nowPhase]
  const units = settings.units
  const today = todayStr()
  const tomorrow = tomorrowStr()
  const schoolToday = isSchoolDay(settings.schedule, now)
  const schoolTomorrow = isSchoolDay(settings.schedule, new Date(Date.now() + 864e5))

  const kids = useMemo(() => live(kidsMap).sort((a, b) => a.name.localeCompare(b.name)), [kidsMap])
  const todos = useMemo(
    () =>
      live(todosMap)
        .filter((t) => !t.done && (!t.due || t.due <= today))
        .sort((a, b) => (a.due || '9').localeCompare(b.due || '9') || a.updatedAt - b.updatedAt),
    [todosMap, today],
  )
  const tomorrowTodos = useMemo(() => live(todosMap).filter((t) => !t.done && t.due === tomorrow), [todosMap, tomorrow])
  const groceries = useMemo(() => live(groceriesMap).filter((g) => !g.checked && !g.stocked), [groceriesMap])
  const notes = useMemo(
    () => live(notesMap).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAt - a.createdAt),
    [notesMap],
  )

  const alert =
    pickAlert(phase, forecast, settings, schoolToday, schoolTomorrow) ?? (access.events ? eventAlert(phase, eventsMap, now) : null)
  const comingUp = (emptyPrompt = false) => access.events && <ComingUpCard emptyPrompt={emptyPrompt} />
  const firstName = myNameNow?.split(' ')[0]
  const dateLine = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
  const hi = nowPhase === 'morning' && now.getHours() < 5 ? 'Up early' : nowPhase === 'pickup' && !firstName ? 'Afternoon' : hero.hi

  const weather = <WeatherCard forecast={forecast} error={error} units={units} hasPlace={!!settings.place} go={go} />
  const grocery = access.groceries && (
    <GroceryPeek groceries={groceries} go={go} title={phase === 'midday' || phase === 'pickup' ? 'On the way home?' : 'Groceries'} />
  )
  const notesCard = access.notes && notes.length > 0 && <NotesPeek notes={notes} go={go} />
  const dinner = (when: 'today' | 'tomorrow') => access.meals && <DinnerCard date={when === 'today' ? today : tomorrow} when={when} go={go} />
  const todoCard = (title?: string) => access.todos && <TodoCard todos={todos} go={go} title={title} />
  const dress = (key: string, tmrw: boolean) => access.outfits && <DressCard key={key} kids={kids} forecast={forecast} defaultTomorrow={tmrw} />

  return (
    <>
      <header className={`hero${hero.night ? ' night' : ''}`} style={{ ['--hero' as string]: hero.bg }}>
        <div className="hero-top">
          <span>{family?.name || 'The Homestead'}</span>
          {!user && authReady && authAvailable && (
            <button className="hero-login" onClick={() => setLoggingIn(true)}>
              Log in
            </button>
          )}
          {user && (
            <span className={`sync-dot ${sync}`} aria-live="polite">
              <i />
              {sync === 'syncing' ? 'Syncing' : sync === 'offline' ? 'Offline' : sync === 'error' ? 'Not synced' : 'Synced'}
            </span>
          )}
        </div>
        <h1>
          {hi}
          {firstName ? `, ${firstName}` : ''}.
        </h1>
        <div className="date">
          {dateLine}
          {!schoolToday && scheduleOf(settings.schedule).enabled && <span className="tag">No school</span>}
        </div>
        {alert && (
          <div className="headsup" role="status">
            <span className="e" aria-hidden>
              {alert.emoji}
            </span>
            <span>{alert.text}</span>
          </div>
        )}
      </header>

      <div className="stack">
        <nav className="phases" aria-label="Part of the day">
          {phases.map((p) => (
            <button key={p.id} aria-pressed={phase === p.id} onClick={() => setPicked(p.id === nowPhase ? null : p.id)}>
              <span aria-hidden>{p.emoji}</span> {p.label}
              {p.id === nowPhase && <i className="now-dot" aria-label="now" />}
            </button>
          ))}
        </nav>

        <Glance go={go} forecast={forecast} units={units} />
        <ChangesCard />

        {phase === 'morning' && (
          <>
            {weather}
            {dress('m', false)}
            {todoCard()}
            {comingUp()}
            {dinner('today')}
            {grocery}
            {notesCard}
          </>
        )}

        {phase === 'midday' && (
          <>
            {todoCard('Still to do today')}
            {comingUp()}
            {dinner('today')}
            <CaptureCard />
            {grocery}
            {weather}
            {notesCard}
          </>
        )}

        {phase === 'pickup' && (
          <>
            {access.outfits && <PickupCard forecast={forecast} settings={settings} units={units} />}
            {dinner('today')}
            {todoCard('Left for today')}
            {comingUp()}
            {grocery}
            {notesCard}
          </>
        )}

        {phase === 'evening' && (
          <>
            {access.todos && (
              <EveningReset todos={todos} tomorrowTodos={tomorrowTodos} schoolTomorrow={schoolTomorrow} scheduleOn={scheduleOf(settings.schedule).enabled} />
            )}
            {comingUp(true)}
            {dinner('tomorrow')}
            {dress('e', true)}
            <TomorrowWeather forecast={forecast} units={units} />
            {grocery}
            {notesCard}
          </>
        )}

        <ShareNudge go={go} />
        {loggingIn && <AuthSheet initialMode="signin" onClose={() => setLoggingIn(false)} />}
        {access.manage && <SchoolToggle settings={settings} />}
      </div>
    </>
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
    const h = c && headsUp(c, forecast!.tomorrowHours)
    if (h) return { ...h, text: `Tomorrow: ${h.text}` }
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

function PickupCard({ forecast, settings, units }: { forecast: Forecast | null; settings: Settings; units: 'F' | 'C' }) {
  const p = forecast ? pickupWeather(forecast, settings) : null
  return (
    <section className="card pickup" aria-label="Pickup">
      <div className="card-head">
        <h2>At pickup</h2>
        <span className="muted">{formatTime(scheduleOf(settings.schedule).pickup)}</span>
      </div>
      {!p ? (
        <p className="empty">{forecast ? 'No forecast for pickup time.' : 'Waiting on the forecast…'}</p>
      ) : (
        <>
          <div className="wx-now">
            <span className="icon" aria-hidden>
              {weatherEmoji(p.hour.code)}
            </span>
            <span className="big">{toUnit(p.hour.temp, units)}°</span>
            <div className="meta">
              <b>{describe(p.hour.code)}</b>
              Feels {toUnit(p.feels, units)}°{p.precip >= 20 ? ` · ${p.precip}% rain` : ''}
            </div>
          </div>
          <ul className="tips" style={{ marginTop: 12 }}>
            {p.rain && <li>Umbrellas or rain jackets for the walk out.</li>}
            {p.coldDrop && <li>Colder than this morning. Bring a layer for the ride home.</li>}
            {p.feels >= 85 && <li>Hot in the car line. Water for the kids.</li>}
            {!p.rain && !p.coldDrop && p.feels < 85 && <li>Nothing special needed. Easy pickup.</li>}
          </ul>
        </>
      )}
    </section>
  )
}

function CaptureCard() {
  const access = useAccess()
  const kinds = (['grocery', 'todo', 'note'] as const).filter((k) => (k === 'grocery' ? access.groceries : k === 'todo' ? access.todos : access.notes))
  const [picked, setKind] = useState<'todo' | 'grocery' | 'note'>('grocery')
  const kind = kinds.includes(picked) ? picked : kinds[0]
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const save = () => {
    const t = text.trim()
    if (!t) return
    if (kind === 'todo') store.upsert('todos', { id: uid(), updatedAt: 0, title: t, done: false, due: todayStr() })
    if (kind === 'grocery') for (const name of t.split(',').map((x) => x.trim()).filter(Boolean)) addGrocery(name)
    if (kind === 'note') store.upsert('notes', { id: uid(), updatedAt: 0, text: t, createdAt: Date.now(), forHelpers: access.helper || undefined })
    setText('')
    setSaved(kind === 'todo' ? 'Added to today' : kind === 'grocery' ? 'On the list' : 'Saved')
  }
  if (!kind) return null
  return (
    <section className="card" aria-label="Quick capture">
      <div className="card-head">
        <h2>Jot it down</h2>
        {saved && <span className="ok">✓ {saved}</span>}
      </div>
      <div className="pills" role="group" aria-label="Type" style={{ marginBottom: 10 }}>
        {kinds.map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === 'grocery' ? '🛒 Grocery' : k === 'todo' ? '✅ To-do' : '📝 Note'}
          </button>
        ))}
      </div>
      <form
        className="add"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setSaved(null)
          }}
          placeholder={kind === 'grocery' ? 'Out of cereal…' : kind === 'todo' ? 'Email the coach…' : 'Teacher said…'}
          aria-label="Quick capture"
        />
        <button className="btn" disabled={!text.trim()}>
          Add
        </button>
      </form>
    </section>
  )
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

function TomorrowWeather({ forecast, units }: { forecast: Forecast | null; units: 'F' | 'C' }) {
  if (!forecast?.tomorrow) return null
  const t = forecast.tomorrow
  return (
    <section className="card" aria-label="Tomorrow's weather">
      <div className="wx-now">
        <span className="icon" aria-hidden>
          {weatherEmoji(t.code)}
        </span>
        <div>
          <div className="eyebrow">Tomorrow</div>
          <div style={{ fontFamily: 'var(--display)', fontSize: 26, fontWeight: 600 }}>{describe(t.code)}</div>
        </div>
        <div className="meta">
          <b>
            {toUnit(t.hi, units)}° / {toUnit(t.lo, units)}°
          </b>
          {t.precipProb >= 20 ? `${t.precipProb}% chance of rain` : 'Dry'}
        </div>
      </div>
    </section>
  )
}

function GroceryPeek({ groceries, go, title }: { groceries: Grocery[]; go: Go; title: string }) {
  return (
    <section className="card" onClick={() => go('lists', 'groceries')} style={{ cursor: 'pointer' }}>
      <div className="card-head">
        <h2>
          {title}
          {groceries.length > 0 && <span className="count">{groceries.length}</span>}
        </h2>
        <button className="link">Open list</button>
      </div>
      {groceries.length ? (
        <div className="chips" style={{ marginTop: 0 }}>
          {groceries.slice(0, 8).map((g) => (
            <span key={g.id} className="chip">
              {g.name}
            </span>
          ))}
          {groceries.length > 8 && <span className="chip muted">+{groceries.length - 8} more</span>}
        </div>
      ) : (
        <div className="empty">Nothing on the list. Tap + to add.</div>
      )}
    </section>
  )
}

function NotesPeek({ notes, go }: { notes: { id: string; text: string; pinned?: boolean }[]; go: Go }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>Notes</h2>
        <button className="link" onClick={() => go('notes')}>
          All notes
        </button>
      </div>
      <div className="notes" style={{ columns: 1 }}>
        {notes.slice(0, 2).map((n) => (
          <div key={n.id} className="note" style={{ marginBottom: 8 }}>
            {n.pinned ? '📌 ' : ''}
            {n.text}
          </div>
        ))}
      </div>
    </section>
  )
}

/** "No school today?" for snow days, sick days and holidays. */
function SchoolToggle({ settings }: { settings: Settings }) {
  const s = scheduleOf(settings.schedule)
  const today = todayStr()
  const normallySchool = s.enabled && s.days.includes(new Date().getDay())
  if (!normallySchool) return null
  const off = s.offDates?.includes(today)
  const setOff = (v: boolean) => {
    const cutoff = ymd(new Date(Date.now() - 30 * 864e5))
    const recent = (s.offDates ?? []).filter((d) => d >= cutoff) // keep the list short
    store.updateSettings({ schedule: { ...s, offDates: v ? [...new Set([...recent, today])] : recent.filter((d) => d !== today) } })
  }
  return (
    <div style={{ textAlign: 'center' }}>
      <button className="textlink" style={{ color: 'var(--muted)', fontSize: 14 }} onClick={() => setOff(!off)}>
        {off ? 'Actually, there is school today' : 'No school today? Snow day, sick day, holiday'}
      </button>
    </div>
  )
}

function WeatherCard({ forecast, error, units, hasPlace, go }: { forecast: Forecast | null; error: string | null; units: 'F' | 'C'; hasPlace: boolean; go: Go }) {
  if (!hasPlace)
    return (
      <section className="card">
        <div className="card-head">
          <h2>Weather</h2>
        </div>
        <p className="empty">Set your town to get the forecast and outfit picks.</p>
        <button className="btn" onClick={() => go('home', 'place')}>
          Set location
        </button>
      </section>
    )
  if (!forecast)
    return (
      <section className="card">
        <p className="empty">{error ?? 'Checking the sky…'}</p>
      </section>
    )
  const nowHour = new Date().getHours()
  const strip = [...forecast.hours.filter((h) => h.hour >= nowHour), ...forecast.tomorrowHours].slice(0, 14)
  const c = forecast.current
  return (
    <section className="card" aria-label="Weather">
      <div className="wx-now">
        <span className="icon" aria-hidden>
          {weatherEmoji(c.code, c.isDay)}
        </span>
        <span className="big">{toUnit(c.temp, units)}°</span>
        <div className="meta">
          <b>{describe(c.code)}</b>
          H {toUnit(forecast.today.hi, units)}° · L {toUnit(forecast.today.lo, units)}°
          <br />
          Feels {toUnit(c.feels, units)}°
        </div>
      </div>
      <div className="hours" aria-label="Hourly forecast">
        {strip.map((h, i) => (
          <div key={h.time} className={`hour${i === 0 ? ' now' : ''}`}>
            <div>{i === 0 ? 'Now' : hourLabel(h.hour).replace(' ', '')}</div>
            <div aria-hidden>{weatherEmoji(h.code, h.hour >= 7 && h.hour < 18)}</div>
            <div className="t">{toUnit(h.temp, units)}°</div>
            <div className="p">{h.precipProb >= 20 ? `${h.precipProb}%` : ''}</div>
          </div>
        ))}
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
        {forecast.place.name}
      </div>
    </section>
  )
}

const HIDE_KID_PROMPT = 'homestead:hideKidPrompt'
const EVERYONE: Kid = { id: 'everyone', updatedAt: 0, name: 'Everyone', ageGroup: 'kid', runsCold: false, color: '#8a7a68' }

function DressCard({ kids, forecast, defaultTomorrow }: { kids: Kid[]; forecast: Forecast | null; defaultTomorrow: boolean }) {
  const [tomorrow, setTomorrow] = useState(defaultTomorrow)
  const [adding, setAdding] = useState(false)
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
  const cond = forecast ? summarize(tomorrow ? forecast.tomorrowHours : forecast.hours) : null
  // After the school-day window the "today" summary can be partial; fall back to tomorrow.
  const showToggle = !!forecast?.tomorrowHours.length

  return (
    <section className="card" aria-label="What to wear">
      <div className="card-head">
        <h2>{kids.length ? 'Dress the kids' : 'What to wear'}</h2>
        {showToggle && (
          <div className="seg" role="group" aria-label="Day">
            <button aria-pressed={!tomorrow} onClick={() => setTomorrow(false)}>
              Today
            </button>
            <button aria-pressed={tomorrow} onClick={() => setTomorrow(true)}>
              Tomorrow
            </button>
          </div>
        )}
      </div>
      {!cond ? (
        <p className="empty">{forecast ? 'Forecast for that day isn’t ready yet.' : 'Waiting on the forecast…'}</p>
      ) : (
        <div className="kids">
          {tomorrow && <div className="muted" style={{ fontSize: 14 }}>Lay these out tonight.</div>}
          {people.map((k) => {
            const o = outfitFor(k, cond)
            return (
              <article key={k.id} className="kid" style={{ ['--kid' as string]: k.color }}>
                <div className="kid-top">
                  {kids.length > 0 && (
                    <>
                      <span className="avatar" aria-hidden>
                        {k.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="kid-name">{k.name}</span>
                    </>
                  )}
                  <span className="kid-head">{o.headline}</span>
                </div>
                <div className="chips">
                  {o.items.map((it) => (
                    <span key={it.label} className="chip">
                      <span aria-hidden>{it.emoji}</span>
                      {it.label}
                    </span>
                  ))}
                </div>
                {o.tips.length > 0 && (
                  <ul className="tips">
                    {o.tips.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                )}
              </article>
            )
          })}
        </div>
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
          All to-dos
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
          {todos.slice(0, 7).map((t) => {
            const due = dueLabel(t.due)
            return (
              <li key={t.id} className="row">
                <Check on={t.done} label={`Done: ${t.title}`} onToggle={() => store.update('todos', t.id, completion(t, todayStr()))} />
                <span className="txt">
                  {t.title}
                  {t.ownerOnly && <Lock />}
                  {t.repeat && <span className="repeat" aria-label="repeats"> ↻</span>}
                  {due && due.late && <span className="sub late">{due.text}</span>}
                </span>
                <AssigneeTag id={t.assignee} />
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="empty">All clear for today. 🎉</div>
      )}
      {todos.length > 7 && (
        <button className="textlink" onClick={() => go('lists', 'todos')}>
          +{todos.length - 7} more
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
        <button className="link" onClick={() => go('lists', 'dinners')}>
          Week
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
            <button className="btn ghost block" onClick={() => go('lists', 'dinners')}>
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
        <button className="btn block" onClick={() => go('home')}>
          Set up sharing
        </button>
      </div>
      <button className="textlink" style={{ paddingLeft: 0, fontSize: 13, color: 'var(--muted)' }} onClick={() => snooze(3650)}>
        Just me here, don’t ask again
      </button>
    </section>
  )
}
