import { useMemo, useState, type ReactNode } from 'react'
import { live, store, uid, useStore } from '../lib/store'
import { signOut, useAuth, useMyName } from '../lib/sync'
import { useKeys } from '../lib/keys'
import { useAccess } from '../lib/access'
import { usePush } from '../lib/push'
import { formatTime, scheduleOf } from '../lib/day'
import { setLook, useLook, type Look } from '../lib/night'
import { isNative } from '../lib/native'
import { appOffer } from '../lib/getApp'
import type { Kid, Schedule } from '../shared/model'
import { AGE_LABELS, KidEditor, PlacePicker } from './Pickers'
import { BreakList } from './Breaks'
import { DeleteAccountButton } from './DeleteAccount'
import { GetApp } from './GetApp'
import { Sharing } from './Household'
import { LockCard, WaysBackCard } from './Keys'
import { NotificationsCard } from './Notify'
import { PrivacySheet } from './Privacy'
import type { Go } from './Today'
import { Icon, Sheet, Switch } from './ui'

// Settings: who you're logged in as, then a short list where every setting
// shows what it's set to. Tapping one opens it on its own page (`focus`).

export function Settings({ focus, go }: { focus?: string; go: Go }) {
  const page = usePage(focus)
  if (!page) return <Menu go={go} />
  return (
    <div className="page">
      <button className="textlink settings-back" onClick={() => go('home')}>
        <Icon.back /> Settings
      </button>
      {page}
    </div>
  )
}

/** The page for a setting, or nothing when it doesn't apply to this person (then the list shows). */
function usePage(focus?: string): ReactNode {
  const access = useAccess()
  const family = useStore((s) => s.family)
  const schedule = useStore((s) => s.settings.schedule)
  const keysReady = useKeys().status === 'ready'
  const { user } = useAuth()
  const app = appOffer()
  switch (focus) {
    case 'people':
      return (
        access.inFamily && (
          <>
            <Sharing />
            {family?.encrypted && <LockCard canManage={access.manage} />}
          </>
        )
      )
    case 'kids':
      return access.outfits && <Kids startNew={access.manage} />
    case 'school':
      return access.manage && <SchoolDays schedule={schedule} />
    case 'weather':
    case 'place':
      return <Weather startOpen={focus === 'place' && access.manage} />
    case 'notifications':
      return family && <NotificationsCard />
    case 'look':
      return <LightAndDark />
    case 'app':
      return (
        app && (
          <section className="card">
            <GetApp
              on={app}
              note={
                user
                  ? 'Log in there with the same email and your lists will be waiting.'
                  : 'Lists you’ve made here only come along if you sign up first, then log in there.'
              }
            />
          </section>
        )
      )
    case 'ways':
      return keysReady && <WaysBackCard />
  }
}

function useKids() {
  const kidsMap = useStore((s) => s.kids)
  return useMemo(() => live(kidsMap).sort((a, b) => a.name.localeCompare(b.name)), [kidsMap])
}

function Menu({ go }: { go: Go }) {
  const { user } = useAuth()
  const family = useStore((s) => s.family)
  const settings = useStore((s) => s.settings)
  const kids = useKids()
  const access = useAccess()
  const keys = useKeys()
  const push = usePush(!!family)
  const look = useLook()
  const [privacy, setPrivacy] = useState(false)
  const school = scheduleOf(settings.schedule)
  // Only worth space up here while something is left to do. Once locked, it's a note under People.
  const locked = family?.encrypted && family.keys?.mine
  const people = family?.members.length ?? 0
  const ways = [keys.passkeys.length > 0 && 'Quick unlock', keys.hasCode && 'Recovery code'].filter(Boolean)

  return (
    <div className="page">
      <h1 className="page-title">Settings</h1>

      {user && <You go={go} />}
      {!locked && <LockCard canManage={access.manage} />}
      {!access.inFamily && <Sharing />}

      <section className="card">
        <div className="card-head">
          <h2>{access.inFamily ? family?.name || 'Your household' : 'Your home'}</h2>
        </div>
        <div className="settings-list">
          {access.inFamily && (
            <Item label="People and invites" value={people === 1 ? 'Just you' : `${people} people`} onClick={() => go('home', 'people')} />
          )}
          {access.outfits && <Item label="Kids" value={kids.map((k) => k.name).join(', ') || 'None added'} onClick={() => go('home', 'kids')} />}
          {access.manage && (
            <Item
              label="School days"
              value={school.enabled ? `${formatTime(school.dropoff)} to ${formatTime(school.pickup)}` : 'Off'}
              onClick={() => go('home', 'school')}
            />
          )}
          <Item label="Weather" value={`${settings.place?.name ?? 'No town set'} · °${settings.units}`} onClick={() => go('home', 'weather')} />
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>This device</h2>
        </div>
        <div className="settings-list">
          {family && <Item label="Notifications" value={push.loaded ? (push.on ? 'On' : 'Off') : ''} onClick={() => go('home', 'notifications')} />}
          <Item label="Light and dark" value={LOOKS.find((l) => l.id === look)!.label} onClick={() => go('home', 'look')} />
          {appOffer() && <Item label="iPhone app" value="Get it" onClick={() => go('home', 'app')} />}
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>{user ? 'Account and privacy' : 'Privacy'}</h2>
        </div>
        <div className="settings-list">
          {user && keys.status === 'ready' && (
            <Item label="Getting back in" value={ways.join(', ') || 'Not set up yet'} onClick={() => go('home', 'ways')} />
          )}
          <Item label="What we keep and why" onClick={() => setPrivacy(true)} />
        </div>
        {user && (
          <div style={{ marginTop: 10 }}>
            <DeleteAccountButton />
          </div>
        )}
      </section>
      {privacy && <PrivacySheet onClose={() => setPrivacy(false)} />}
    </div>
  )
}

function Item({ label, value, onClick }: { label: string; value?: string; onClick: () => void }) {
  return (
    <button className="settings-item" onClick={onClick}>
      <b>{label}</b>
      <span className="value">{value}</span>
      <span className="muted" aria-hidden>
        ›
      </span>
    </button>
  )
}

/** Who's logged in on this device, with Log out in plain sight. */
function You({ go }: { go: Go }) {
  const { user } = useAuth()
  const name = useMyName()
  const [leaving, setLeaving] = useState(false)
  return (
    <section className="card">
      <div className="you">
        <span className="avatar" style={{ background: 'var(--sage)' }} aria-hidden>
          {(name || user?.email || '?').trim().slice(0, 1).toUpperCase()}
        </span>
        <span className="txt">
          <b>{name || 'You'}</b>
          {user?.email && <span className="sub">{user.email}</span>}
        </span>
        <button className="btn ghost logout" onClick={() => setLeaving(true)}>
          Log out
        </button>
      </div>
      {isNative() && (
        <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>
          You’re in the Homestead app, not the website.
        </p>
      )}
      {leaving && <LogOutSheet onClose={() => setLeaving(false)} onSetUp={() => go('home', 'ways')} />}
    </section>
  )
}

/** Asks first, saves before logging out, and warns if some edits couldn't be saved. */
function LogOutSheet({ onClose, onSetUp }: { onClose: () => void; onSetUp: () => void }) {
  const keys = useKeys()
  const [busy, setBusy] = useState(false)
  const [unsaved, setUnsaved] = useState(0)
  const noWayBack = keys.status === 'ready' && !keys.passkeys.length && !keys.hasCode
  const go = async (force = false) => {
    setBusy(true)
    const r = await signOut({ force }).catch(() => ({ unsaved: 0 }))
    setBusy(false)
    if (r.unsaved) setUnsaved(r.unsaved)
    else onClose()
  }
  if (unsaved)
    return (
      <Sheet title="Not saved yet" onClose={onClose}>
        <p>
          {unsaved === 1 ? '1 change' : `${unsaved} changes`} on this device {unsaved === 1 ? 'hasn’t' : 'haven’t'} reached your household yet.
          You may be offline. Logging out clears this device, so {unsaved === 1 ? 'it' : 'they'} would be lost.
        </p>
        <button className="btn block" disabled={busy} onClick={() => void go()}>
          {busy ? 'Saving…' : 'Try again'}
        </button>
        <button className="btn ghost block" style={{ marginTop: 10 }} disabled={busy} onClick={() => void go(true)}>
          Log out anyway
        </button>
      </Sheet>
    )
  return (
    <Sheet title="Log out of this device?" onClose={onClose}>
      {noWayBack ? (
        <>
          <p>
            <b>You haven’t set up a way back in.</b> Your password alone won’t open your lists. You’d need another device that’s already logged
            in to approve this one.
          </p>
          <button className="btn block" disabled={busy} onClick={onSetUp}>
            Set up a way back in
          </button>
        </>
      ) : (
        <p>Your lists stay safe in your account, and you can log back in any time.</p>
      )}
      <button className={`btn block${noWayBack ? ' ghost' : ''}`} style={{ marginTop: 10 }} disabled={busy} onClick={() => void go()}>
        {busy ? 'Logging out…' : noWayBack ? 'Log out anyway' : 'Log out'}
      </button>
    </Sheet>
  )
}

function Kids({ startNew }: { startNew: boolean }) {
  const kids = useKids()
  const access = useAccess()
  const [editing, setEditing] = useState<Kid | 'new' | null>(startNew && kids.length === 0 ? 'new' : null)
  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Kids</h2>
          {access.manage && (
            <button className="link" onClick={() => setEditing('new')}>
              + Add
            </button>
          )}
        </div>
        {kids.length === 0 && (
          <div className="empty">Optional. Add one to get an outfit pick for each kid. A nickname and an age range is all it takes.</div>
        )}
        <ul className="rows">
          {kids.map((k) => (
            <li key={k.id} className="row" onClick={() => access.manage && setEditing(k)} style={{ cursor: access.manage ? 'pointer' : undefined }}>
              <span className="avatar" style={{ background: k.color }} aria-hidden>
                {k.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="txt">
                <b>{k.name}</b>
                <span className="sub">
                  {AGE_LABELS[k.ageGroup]}
                  {k.runsCold ? ' · runs cold' : ''}
                </span>
              </span>
              {access.manage && <span className="muted">›</span>}
            </li>
          ))}
        </ul>
      </section>
      {editing && (
        <Sheet title={editing === 'new' ? 'Add a kid' : `Edit ${editing.name}`} onClose={() => setEditing(null)}>
          <KidEditor
            kid={editing === 'new' ? undefined : editing}
            index={kids.length}
            onSave={(k) => {
              store.upsert('kids', { ...k, id: k.id ?? uid(), updatedAt: editing === 'new' ? 0 : editing.updatedAt })
              setEditing(null)
            }}
            onDelete={
              editing === 'new'
                ? undefined
                : () => {
                    store.remove('kids', editing.id)
                    setEditing(null)
                  }
            }
          />
        </Sheet>
      )}
    </>
  )
}

function Weather({ startOpen }: { startOpen: boolean }) {
  const settings = useStore((s) => s.settings)
  const access = useAccess()
  const [placeOpen, setPlaceOpen] = useState(startOpen)
  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Weather</h2>
        </div>
        <div className="toggle" style={{ paddingTop: 0 }}>
          <span>
            📍 {settings.place?.name ?? <span className="muted">No location set</span>}
          </span>
          {access.manage && (
            <button className="btn small ghost" onClick={() => setPlaceOpen(true)}>
              Change
            </button>
          )}
        </div>
        <div className="toggle">
          <span>Temperature</span>
          <div className="seg" role="group" aria-label="Units">
            <button aria-pressed={settings.units === 'F'} onClick={() => store.updateSettings({ units: 'F' })}>
              °F
            </button>
            <button aria-pressed={settings.units === 'C'} onClick={() => store.updateSettings({ units: 'C' })}>
              °C
            </button>
          </div>
        </div>
      </section>
      <p className="muted" style={{ fontSize: 13, margin: 0 }}>
        Forecasts by Apple Weather. Town search by Open-Meteo.com. Alerts by the National Weather Service (US only).
      </p>
      {placeOpen && (
        <Sheet title="Where do you live?" onClose={() => setPlaceOpen(false)}>
          <PlacePicker
            value={settings.place}
            onPick={(p) => {
              store.updateSettings({ place: p })
              setPlaceOpen(false)
            }}
          />
        </Sheet>
      )}
    </>
  )
}

const LOOKS: { id: Look; label: string; what: string }[] = [
  { id: 'auto', label: 'Day & night', what: 'Light during the day, then dark in the evening until 5 AM.' },
  { id: 'light', label: 'Always light', what: 'Light all day and all night.' },
  { id: 'dark', label: 'Always dark', what: 'Dark all day and all night.' },
]

function LightAndDark() {
  const look = useLook()
  return (
    <section className="card">
      <div className="card-head">
        <h2>Light and dark</h2>
      </div>
      <div className="pills" role="group" aria-label="Light and dark">
        {LOOKS.map((l) => (
          <button key={l.id} aria-pressed={look === l.id} onClick={() => setLook(l.id)}>
            {l.label}
          </button>
        ))}
      </div>
      <p className="muted" style={{ margin: '12px 0 0', fontSize: 14 }}>
        {LOOKS.find((l) => l.id === look)!.what} Only changes this device.
      </p>
    </section>
  )
}

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function SchoolDays({ schedule }: { schedule?: Schedule }) {
  const s = scheduleOf(schedule)
  const save = (patch: Partial<Schedule>) => store.updateSettings({ schedule: { ...s, ...patch } })
  return (
    <section className="card">
      <div className="card-head">
        <h2>School days</h2>
        <Switch on={s.enabled} onChange={(enabled) => save({ enabled })} label="Use a school schedule" />
      </div>
      {!s.enabled ? (
        <p className="empty" style={{ margin: 0 }}>
          Off. Today follows a simple morning, midday and evening rhythm.
        </p>
      ) : (
        <>
          <p className="muted" style={{ margin: '0 0 12px', fontSize: 14 }}>
            Today switches to a pickup view in the afternoon, and weather alerts land at your real times. We never ask which school.
          </p>
          <div className="days" role="group" aria-label="School days">
            {DAY_LETTERS.map((d, i) => (
              <button
                key={i}
                aria-label={DAY_NAMES[i]}
                aria-pressed={s.days.includes(i)}
                onClick={() => save({ days: s.days.includes(i) ? s.days.filter((x) => x !== i) : [...s.days, i].sort() })}
              >
                {d}
              </button>
            ))}
          </div>
          <div className="times">
            <label>
              <span className="label">Drop-off</span>
              <input className="input" type="time" value={s.dropoff} onChange={(e) => e.target.value && save({ dropoff: e.target.value })} />
            </label>
            <label>
              <span className="label">Pickup</span>
              <input className="input" type="time" value={s.pickup} onChange={(e) => e.target.value && save({ pickup: e.target.value })} />
            </label>
          </div>
          <BreakList schedule={s} />
        </>
      )}
    </section>
  )
}
