import { useMemo, useState } from 'react'
import { headsUp, outfitFor, summarize } from '../lib/outfit'
import { live, store, uid, useStore } from '../lib/store'
import { useAuth, useSyncStatus } from '../lib/sync'
import { useForecast } from '../lib/useForecast'
import { describe, hourLabel, toUnit, weatherEmoji, type Forecast } from '../lib/weather'
import type { Kid, Todo } from '../shared/model'
import { KidEditor } from './Pickers'
import { Sheet } from './ui'
import { Check, dueLabel, todayStr } from './ui'

export type Go = (tab: 'today' | 'lists' | 'notes' | 'home', sub?: string) => void

function heroFor(hour: number) {
  if (hour >= 5 && hour < 10) return { bg: 'linear-gradient(160deg,#ffe6b8 0%,#ffc070 48%,#f4845f 100%)', night: false, hi: 'Good morning' }
  if (hour >= 10 && hour < 16) return { bg: 'linear-gradient(160deg,#d6ecff 0%,#a7d3f2 45%,#ffd9a0 100%)', night: false, hi: hour < 12 ? 'Good morning' : 'Good afternoon' }
  if (hour >= 16 && hour < 20) return { bg: 'linear-gradient(160deg,#ffd0a8 0%,#ee8f97 50%,#9a6bb8 100%)', night: false, hi: 'Good evening' }
  return { bg: 'linear-gradient(160deg,#25285a 0%,#3b2d6a 55%,#6b3e6c 100%)', night: true, hi: hour >= 20 ? 'Good evening' : 'Up early' }
}

export function Today({ go }: { go: Go }) {
  const settings = useStore((s) => s.settings)
  const kidsMap = useStore((s) => s.kids)
  const todosMap = useStore((s) => s.todos)
  const groceriesMap = useStore((s) => s.groceries)
  const notesMap = useStore((s) => s.notes)
  const family = useStore((s) => s.family)
  const { user } = useAuth()
  const sync = useSyncStatus()
  const { forecast, error } = useForecast(settings.place)

  const now = new Date()
  const hour = now.getHours()
  const hero = heroFor(hour)
  const evening = hour >= 17
  const units = settings.units

  const kids = useMemo(() => live(kidsMap).sort((a, b) => a.name.localeCompare(b.name)), [kidsMap])
  const today = todayStr()
  const todos = useMemo(
    () =>
      live(todosMap)
        .filter((t) => !t.done && (!t.due || t.due <= today))
        .sort((a, b) => (a.due || '9') .localeCompare(b.due || '9') || a.updatedAt - b.updatedAt),
    [todosMap, today],
  )
  const groceries = useMemo(() => live(groceriesMap).filter((g) => !g.checked), [groceriesMap])
  const notes = useMemo(
    () => live(notesMap).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAt - a.createdAt),
    [notesMap],
  )

  const todayCond = forecast ? summarize(forecast.hours) : null
  const tomorrowCond = forecast ? summarize(forecast.tomorrowHours) : null
  const alert = evening
    ? tomorrowCond && headsUp(tomorrowCond, forecast!.tomorrowHours)
    : todayCond && headsUp(todayCond, forecast!.hours)

  const firstName = user?.name?.split(' ')[0]
  const dateLine = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

  return (
    <>
      <header className={`hero${hero.night ? ' night' : ''}`} style={{ ['--hero' as string]: hero.bg }}>
        <div className="hero-top">
          <span>{family?.name ?? 'The Homestead'}</span>
          {user && (
            <span className={`sync-dot ${sync}`} aria-live="polite">
              <i />
              {sync === 'syncing' ? 'Syncing' : sync === 'offline' ? 'Offline' : sync === 'error' ? 'Not synced' : 'Synced'}
            </span>
          )}
        </div>
        <h1>
          {hero.hi}
          {firstName ? `, ${firstName}` : ''}.
        </h1>
        <div className="date">{dateLine}</div>
        {alert && (
          <div className="headsup" role="status">
            <span className="e" aria-hidden>
              {alert.emoji}
            </span>
            <span>
              {evening ? 'Tomorrow: ' : ''}
              {alert.text}
            </span>
          </div>
        )}
      </header>

      <div className="stack">
        <WeatherCard forecast={forecast} error={error} units={units} hasPlace={!!settings.place} go={go} />
        <DressCard kids={kids} forecast={forecast} defaultTomorrow={evening} />
        <TodoCard todos={todos} go={go} />

        <section className="card" onClick={() => go('lists', 'groceries')} style={{ cursor: 'pointer' }}>
          <div className="card-head">
            <h2>
              Groceries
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

        {notes.length > 0 && (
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
        )}
      </div>
    </>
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

function TodoCard({ todos, go }: { todos: Todo[]; go: Go }) {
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
        <h2>Today</h2>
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
                <Check on={t.done} label={`Done: ${t.title}`} onToggle={() => store.update('todos', t.id, { done: true, doneAt: Date.now() })} />
                <span className="txt">
                  {t.title}
                  {due && due.late && <span className="sub late">{due.text}</span>}
                </span>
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
