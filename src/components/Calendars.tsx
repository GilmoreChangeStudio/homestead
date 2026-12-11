import { useEffect, useState } from 'react'
import { useAccess } from '../lib/access'
import {
  connect,
  DAYS_AHEAD,
  disconnect,
  isConfigured,
  OPEN_AFTER_CONNECT,
  PROVIDERS,
  providerName,
  setCalendarOn,
  setCalendarUser,
  setJustMe,
  syncCalendars,
  useConnections,
  type Connection,
  type Provider,
} from '../lib/calendars'
import { useStore } from '../lib/store'
import { useAuth } from '../lib/sync'
import type { HomeEvent } from '../shared/model'
import { Sheet, Switch } from './ui'

/** Keeps connected calendars fresh while the app is open. Mounted once, in App. */
export function useCalendarSync() {
  const { user } = useAuth()
  const encrypted = useStore((s) => !!s.family?.encrypted && !!s.family.keys?.mine)
  const access = useAccess()
  setCalendarUser(user?.id)
  const on = !!user && encrypted && access.manage
  useEffect(() => {
    if (!on) return
    void syncCalendars()
    const t = setInterval(() => document.visibilityState === 'visible' && void syncCalendars(), 5 * 60_000)
    const vis = () => document.visibilityState === 'visible' && void syncCalendars()
    document.addEventListener('visibilitychange', vis)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [on])
}

const ago = (t?: number) => {
  if (!t) return 'Not yet'
  const m = Math.round((Date.now() - t) / 60_000)
  if (m < 1) return 'Just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} hr ago` : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function status(c: Connection): { text: string; warn?: boolean } {
  if (c.needsSignIn) return { text: 'Tap to reconnect', warn: true }
  if (c.error) return { text: c.error, warn: true }
  const n = c.calendars.filter((x) => x.on).length
  return { text: `${n} calendar${n === 1 ? '' : 's'} · ${c.justMe ? 'just you' : 'whole household'} · updated ${ago(c.lastSync).toLowerCase()}` }
}

/** The Household tab card. */
export function CalendarsCard() {
  const access = useAccess()
  const family = useStore((s) => s.family)
  const conns = useConnections()
  const [open, setOpen] = useState(() => {
    const v = sessionStorage.getItem(OPEN_AFTER_CONNECT)
    sessionStorage.removeItem(OPEN_AFTER_CONNECT)
    return !!v
  })
  if (!access.manage || !family) return null
  const list = Object.values(conns).filter(Boolean) as Connection[]
  return (
    <section className="card" aria-label="Calendars">
      <div className="card-head">
        <h2>Calendars</h2>
        <button className="link" onClick={() => setOpen(true)}>
          {list.length ? 'Manage' : '+ Connect'}
        </button>
      </div>
      {list.length === 0 ? (
        <div className="empty">Bring your Google or Outlook calendar into Coming up, so everyone sees what’s on.</div>
      ) : (
        <ul className="rows">
          {list.map((c) => {
            const s = status(c)
            return (
              <li key={c.provider} className="row" onClick={() => setOpen(true)} style={{ cursor: 'pointer' }}>
                <span className="txt">
                  <b>{providerName(c.provider)}</b>
                  <span className={`sub${s.warn ? ' soon' : ''}`}>{s.text}</span>
                </span>
                <span className="muted">›</span>
              </li>
            )
          })}
        </ul>
      )}
      {open && <CalendarsSheet onClose={() => setOpen(false)} />}
    </section>
  )
}

/** Connect, choose calendars, share or keep to yourself, disconnect. */
export function CalendarsSheet({ onClose }: { onClose: () => void }) {
  const family = useStore((s) => s.family)
  const conns = useConnections()
  const [busy, setBusy] = useState<Provider | null>(null)
  const locked = !!family?.encrypted && !!family.keys?.mine

  if (!locked)
    return (
      <Sheet title="Connect a calendar" onClose={onClose}>
        <p>
          Lock your household first. Calendars are personal, so we only bring them in once your household is locked and we can’t
          read them.
        </p>
        <p className="muted" style={{ fontSize: 14 }}>
          You’ll find “Lock your household” on the Household tab.
        </p>
        <button className="btn block" onClick={onClose}>
          OK
        </button>
      </Sheet>
    )

  const go = async (p: Provider, account?: string) => {
    setBusy(p)
    try {
      await connect(p, { account })
    } catch {
      setBusy(null)
    }
  }

  return (
    <Sheet title="Calendars" onClose={onClose}>
      <p className="muted" style={{ fontSize: 14, marginTop: 0 }}>
        Read-only. Your phone signs in to Google or Microsoft itself and brings in the next {DAYS_AHEAD} days. The sign-in stays on
        this phone, and events are locked before they’re shared, so we never see them.
      </p>
      {PROVIDERS.map(({ id }) => {
        const c = conns[id]
        if (!c)
          return (
            <button
              key={id}
              className="btn block ghost"
              style={{ marginBottom: 8 }}
              disabled={!isConfigured(id) || busy !== null}
              onClick={() => void go(id)}
            >
              {busy === id ? 'Opening…' : `Connect ${providerName(id)}`}
              {!isConfigured(id) && ' (not set up yet)'}
            </button>
          )
        const s = status(c)
        return (
          <div key={id} className="cal-conn">
            <div className="card-head" style={{ marginBottom: 4 }}>
              <b>{providerName(id)}</b>
              <span className="muted" style={{ fontSize: 13 }}>
                {c.account}
              </span>
            </div>
            {(c.needsSignIn || c.error) && (
              <div className="lock-note waiting" style={{ marginBottom: 8 }}>
                <span aria-hidden>⚠️</span>
                <span>
                  {c.needsSignIn ? (
                    <>
                      <b>Sign in again to update.</b> {id === 'google' ? 'Google asks every so often in the web app.' : 'Microsoft asks about once a day in the web app.'} What’s already in Coming up stays.
                    </>
                  ) : (
                    s.text
                  )}
                </span>
              </div>
            )}
            {c.needsSignIn && (
              <button className="btn block" style={{ marginBottom: 8 }} disabled={busy !== null} onClick={() => void go(id, c.account)}>
                {busy === id ? 'Opening…' : `Reconnect ${id === 'google' ? 'Google' : 'Outlook'}`}
              </button>
            )}
            {c.calendars.length === 0 && <div className="empty">No calendars found yet.</div>}
            {c.calendars.map((cal) => (
              <div key={cal.id} className="toggle">
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <i className="cal-swatch" style={{ background: cal.color ?? 'var(--muted)' }} aria-hidden />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{cal.name}</span>
                </span>
                <Switch on={cal.on} onChange={(v) => setCalendarOn(id, cal.id, v)} label={cal.name} />
              </div>
            ))}
            <div className="toggle">
              <div>
                <b>Show to my household</b>
                <div className="muted" style={{ fontSize: 14 }}>
                  {c.justMe ? 'Only you see these in Coming up.' : 'Everyone in your household sees these in Coming up. Helpers don’t.'}
                </div>
              </div>
              <Switch on={!c.justMe} onChange={(v) => setJustMe(id, !v)} label="Show to my household" />
            </div>
            <div style={{ display: 'flex', gap: 8, margin: '8px 0 18px' }}>
              <button className="btn ghost small" onClick={() => disconnect(id)}>
                Disconnect
              </button>
              <button className="btn ghost small" disabled={!!c.needsSignIn} onClick={() => void syncCalendars({ force: true })}>
                Update now
              </button>
              <span className="muted" style={{ fontSize: 13, alignSelf: 'center' }}>
                {ago(c.lastSync)}
              </span>
            </div>
          </div>
        )
      })}
      <p className="muted" style={{ fontSize: 13 }}>
        Apple Calendar comes with the App Store version, which can read the calendars already on your phone. If your iCloud calendar
        is also in Google or Outlook, connect that for now.
      </p>
      <button className="btn block" onClick={onClose}>
        Done
      </button>
    </Sheet>
  )
}

/** Tapping an event that came from a calendar: it's changed in that calendar, not here. */
export function CalEventSheet({ event, onClose }: { event: HomeEvent; onClose: () => void }) {
  const family = useStore((s) => s.family)
  const { user } = useAuth()
  const [manage, setManage] = useState(false)
  const mine = event.cal?.by === user?.id
  const who = mine ? 'your' : `${(family?.members.find((m) => m.userId === event.cal?.by)?.name || 'someone').split(' ')[0]}’s`
  const app = event.cal?.p === 'microsoft' ? 'Outlook' : 'Google'
  if (manage) return <CalendarsSheet onClose={onClose} />
  return (
    <Sheet title={event.title} onClose={onClose}>
      <p>
        📅 From {who} {app} calendar. To change it, change it in {app} Calendar and it’ll update here.
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        {mine && (
          <button className="btn ghost" onClick={() => setManage(true)}>
            Calendars
          </button>
        )}
        <button className="btn block" onClick={onClose}>
          OK
        </button>
      </div>
    </Sheet>
  )
}
