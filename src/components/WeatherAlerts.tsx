import { useEffect, useState } from 'react'
import { alertParts, whenLine, type WeatherAlert } from '../lib/alerts'
import { Sheet } from './ui'

const Triangle = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3.5 2.5 20h19z" />
    <path d="M12 10v4.5M12 17.4v.1" />
  </svg>
)

/** The line at the top of Today for as long as an alert is on. Once you've seen it, it shrinks to one line (except the life-threatening ones). */
export function AlertBar({ alerts, small, timeZone, onOpen }: { alerts: WeatherAlert[]; small?: boolean; timeZone?: string; onOpen: () => void }) {
  const top = alerts[0]
  if (!top) return null
  const slim = small && !top.extreme
  return (
    <button className={`alert-bar ${top.level}${slim ? ' small' : ''}`} onClick={onOpen}>
      <Triangle />
      <span>
        <b>{top.event}</b>
        <span>
          {whenLine(top, new Date(), timeZone)}
          {alerts.length > 1 && `, plus ${alerts.length - 1} more`}
        </span>
      </span>
      {slim ? <span className="go" aria-hidden>›</span> : <i>Details</i>}
    </button>
  )
}

/** Is another sheet open? Don't cover someone's typing unless it's life-threatening. */
const busy = () => document.body.style.overflow === 'hidden' || document.body.style.position === 'fixed'

/**
 * Pops up once for each new alert, on any tab. `open` shows everything that's
 * on now, from the line on Today.
 */
export function AlertPopup({
  alerts,
  fresh,
  timeZone,
  open,
  onClose,
}: {
  alerts: WeatherAlert[]
  fresh: WeatherAlert[]
  timeZone?: string
  open: boolean
  onClose: (shown: WeatherAlert[]) => void
}) {
  const [popped, setPopped] = useState(false)
  const waiting = fresh.length > 0
  const urgent = fresh.some((a) => a.extreme)
  useEffect(() => {
    if (!waiting) return setPopped(false)
    if (popped) return
    const go = () => (urgent || !busy()) && setPopped(true)
    go()
    const t = setInterval(go, 1500)
    return () => clearInterval(t)
  }, [waiting, urgent, popped])

  const list = open ? alerts : popped ? fresh : []
  if (!list.length) return null
  const close = () => onClose(list)
  return (
    <Sheet title={list.length > 1 ? `${list.length} weather alerts` : 'Weather alert'} onClose={close}>
      <div className="alerts">
        {list.map((a, i) => (
          <Alert key={a.key} alert={a} timeZone={timeZone} startOpen={i === 0 && a.extreme} />
        ))}
      </div>
      <button className="btn block" onClick={close}>
        Got it
      </button>
      <p className="alert-foot">
        Alerts show here when you open the app. Keep your phone’s emergency alerts on too.
      </p>
    </Sheet>
  )
}

function Alert({ alert: a, timeZone, startOpen }: { alert: WeatherAlert; timeZone?: string; startOpen: boolean }) {
  const todo = alertParts(a.instruction)[0]?.text
  return (
    <details className={`alert ${a.level}`} open={startOpen}>
      <summary>
        <Triangle />
        <span>
          <b>{a.event}</b>
          <span>{whenLine(a, new Date(), timeZone)}</span>
          {todo && <span className="alert-tip">{todo}</span>}
          <span className="alert-more" />
        </span>
      </summary>
      {a.instruction && (
        <div className="alert-do">
          <b>What to do</b>
          {alertParts(a.instruction).map((p, i) => (
            <p key={i}>{p.label ? `${p.label}: ${p.text}` : p.text}</p>
          ))}
        </div>
      )}
      {alertParts(a.description).map((p, i) => (
        <p key={i}>
          {p.label && <b>{p.label}</b>}
          {p.text}
        </p>
      ))}
      <p className="muted">From the National Weather Service{a.sender ? ` (${a.sender.replace(/^NWS /, '')})` : ''}</p>
    </details>
  )
}
