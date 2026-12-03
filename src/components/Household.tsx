import { useEffect, useMemo, useState } from 'react'
import { live, store, uid, useStore } from '../lib/store'
import {
  createFamily,
  deleteAccount,
  createInvite,
  joinFamily,
  leaveFamily,
  requestReset,
  setNewPassword,
  signIn,
  signOut,
  signUp,
  syncNow,
  useAuth,
} from '../lib/sync'
import type { Kid } from '../shared/model'
import { AGE_LABELS, KidEditor, PlacePicker } from './Pickers'
import { PrivacySheet } from './Privacy'
import { scheduleOf } from '../lib/day'
import type { Schedule } from '../shared/model'
import { Switch } from './ui'
import { Sheet } from './ui'

export const PENDING_JOIN = 'hs:join'

export function Household({ focus }: { focus?: string }) {
  const settings = useStore((s) => s.settings)
  const kidsMap = useStore((s) => s.kids)
  const kids = useMemo(() => live(kidsMap).sort((a, b) => a.name.localeCompare(b.name)), [kidsMap])
  const [editing, setEditing] = useState<Kid | 'new' | null>(focus === 'kids' && kids.length === 0 ? 'new' : null)
  const [placeOpen, setPlaceOpen] = useState(focus === 'place')
  const [privacy, setPrivacy] = useState(false)

  return (
    <div className="page">
      <h1 className="page-title">Household</h1>

      <Sharing />

      <section className="card">
        <div className="card-head">
          <h2>Kids</h2>
          <button className="link" onClick={() => setEditing('new')}>
            + Add
          </button>
        </div>
        {kids.length === 0 && (
          <div className="empty">Optional. Add one to get an outfit pick for each kid. A nickname and an age range is all it takes.</div>
        )}
        <ul className="rows">
          {kids.map((k) => (
            <li key={k.id} className="row" onClick={() => setEditing(k)} style={{ cursor: 'pointer' }}>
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
              <span className="muted">›</span>
            </li>
          ))}
        </ul>
      </section>

      <SchoolDays schedule={settings.schedule} />

      <section className="card">
        <div className="card-head">
          <h2>Weather</h2>
        </div>
        <div className="toggle" style={{ paddingTop: 0 }}>
          <span>
            📍 {settings.place?.name ?? <span className="muted">No location set</span>}
          </span>
          <button className="btn small ghost" onClick={() => setPlaceOpen(true)}>
            Change
          </button>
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

      <div style={{ textAlign: 'center', margin: '4px 0 24px' }}>
        <button className="textlink" onClick={() => setPrivacy(true)}>
          🔒 What we keep and why
        </button>
        <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
          Weather by Open-Meteo.com
        </p>
      </div>
      {privacy && <PrivacySheet onClose={() => setPrivacy(false)} />}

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
    </div>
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
        </>
      )}
    </section>
  )
}

function Sharing() {
  const { user, ready, available } = useAuth()
  const family = useStore((s) => s.family)
  const [authOpen, setAuthOpen] = useState(false)
  const pendingJoin = sessionStorage.getItem(PENDING_JOIN)

  if (!ready) return null

  if (!user)
    return (
      <section className="card">
        <div className="card-head">
          <h2>Share with your household</h2>
        </div>
        <p style={{ marginTop: 0 }} className="muted">
          {pendingJoin
            ? 'You’ve been invited to a household. Create an account or sign in to join.'
            : 'Create a free account so your partner, a grandparent or the sitter sees the same lists, live. Right now everything stays on this phone.'}
        </p>
        {available ? (
          <button className="btn block" onClick={() => setAuthOpen(true)}>
            {pendingJoin ? 'Join household' : 'Create account or sign in'}
          </button>
        ) : (
          <p className="error">Accounts aren’t switched on for this site yet.</p>
        )}
        {authOpen && <AuthSheet onClose={() => setAuthOpen(false)} />}
      </section>
    )

  if (!family) return <SetupHousehold />

  return <Members />
}

function SetupHousehold() {
  const { user } = useAuth()
  const [name, setName] = useState(user?.name ? `The ${user.name.split(' ').slice(-1)[0]} household` : '')
  const [code, setCode] = useState(sessionStorage.getItem(PENDING_JOIN) ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setErr(null)
    try {
      await fn()
      sessionStorage.removeItem(PENDING_JOIN)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // Joining from an invite link happens automatically after sign-in.
  useEffect(() => {
    const pending = sessionStorage.getItem(PENDING_JOIN)
    if (pending) void run(() => joinFamily(pending))
  }, [])

  return (
    <section className="card">
      <div className="card-head">
        <h2>Set up your household</h2>
      </div>
      <div className="field">
        <label htmlFor="hn">Household name</label>
        <input id="hn" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="The Rivera household" />
      </div>
      <button className="btn block" disabled={busy} onClick={() => run(() => createFamily(name))}>
        Create household
      </button>
      <div className="eyebrow" style={{ textAlign: 'center', margin: '18px 0 10px' }}>
        or join one
      </div>
      <div className="add">
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Invite code" aria-label="Invite code" maxLength={12} />
        <button className="btn ghost" disabled={busy || code.length < 8} onClick={() => run(() => joinFamily(code))}>
          Join
        </button>
      </div>
      {err && <p className="error">{err}</p>}
      <button className="textlink" style={{ paddingLeft: 0 }} onClick={() => void signOut()}>
        Sign out
      </button>
    </section>
  )
}

function Members() {
  const family = useStore((s) => s.family)!
  const { user } = useAuth()
  const [invite, setInvite] = useState<{ code: string; expiresAt: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const link = invite ? `${location.origin}/?join=${invite.code}` : ''

  const makeInvite = async () => {
    setErr(null)
    try {
      setInvite(await createInvite())
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const share = async () => {
    const text = `Join our household on The Homestead so we share the same lists: ${link}`
    if (navigator.share) {
      try {
        await navigator.share({ title: 'The Homestead', text, url: link })
        return
      } catch {
        /* cancelled */
      }
    }
    await navigator.clipboard?.writeText(link)
    setCopied(true)
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>{family.name}</h2>
        <button className="link" onClick={() => void syncNow()}>
          Refresh
        </button>
      </div>
      {family.members.map((m) => (
        <div key={m.userId} className="member">
          <span className="avatar" style={{ background: 'var(--sage)' }} aria-hidden>
            {m.name.slice(0, 1).toUpperCase()}
          </span>
          <span>
            <b>{m.name}</b>
            {m.userId === user?.id && <span className="muted"> (you)</span>}
          </span>
        </div>
      ))}
      {!invite ? (
        <button className="btn block" style={{ marginTop: 10 }} onClick={makeInvite}>
          Invite someone
        </button>
      ) : (
        <div style={{ marginTop: 10 }}>
          <div className="label">Send them this link, or the code</div>
          <div className="code">{invite.code}</div>
          <button className="btn block" onClick={share}>
            {copied ? 'Link copied' : 'Share invite link'}
          </button>
          <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
            Works for 7 days. Anyone with the link can join, so send it only to people in your household.
          </div>
        </div>
      )}
      {err && <p className="error">{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
        <button className="textlink" style={{ paddingLeft: 0 }} onClick={() => void signOut()}>
          Sign out
        </button>
        <button className="textlink" style={{ color: 'var(--muted)' }} onClick={() => setConfirmLeave(true)}>
          Leave household
        </button>
      </div>
      <button className="textlink" style={{ color: 'var(--muted)', paddingLeft: 0, fontSize: 14 }} onClick={() => setConfirmDelete(true)}>
        Delete my account
      </button>
      {confirmDelete && <DeleteAccountSheet onClose={() => setConfirmDelete(false)} />}
      {confirmLeave && (
        <Sheet title="Leave this household?" onClose={() => setConfirmLeave(false)}>
          <p>The lists stay with everyone else in the household, and this phone starts fresh.</p>
          <button
            className="btn block"
            onClick={async () => {
              try {
                await leaveFamily()
              } catch (e) {
                setErr((e as Error).message)
              }
              setConfirmLeave(false)
            }}
          >
            Leave household
          </button>
        </Sheet>
      )}
    </section>
  )
}

function DeleteAccountSheet({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <Sheet title="Delete your account?" onClose={onClose}>
      <p>
        This removes your login and takes you out of your household. If you’re the last person in it, the household’s lists are
        deleted too. It can’t be undone.
      </p>
      {err && <p className="error">{err}</p>}
      <button
        className="btn block"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await deleteAccount()
            onClose()
          } catch (e) {
            setErr((e as Error).message)
            setBusy(false)
          }
        }}
      >
        Delete my account
      </button>
    </Sheet>
  )
}

function AuthSheet({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'signup' | 'signin' | 'reset'>('signup')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true)
    setErr(null)
    setInfo(null)
    try {
      if (mode === 'signup') {
        const { needsConfirmation } = await signUp(name.trim(), email.trim(), password)
        if (needsConfirmation) setInfo('Check your email for a confirmation link, then come back and sign in.')
        else onClose()
      } else if (mode === 'signin') {
        await signIn(email.trim(), password)
        onClose()
      } else {
        await requestReset(email.trim())
        setInfo('If that email has an account, a reset link is on its way.')
      }
    } catch (e) {
      setErr(friendly((e as Error).message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title={mode === 'signup' ? 'Create your account' : mode === 'signin' ? 'Welcome back' : 'Reset password'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {mode === 'signup' && (
          <div className="field">
            <label htmlFor="an">What should your household call you? (optional)</label>
            <input id="an" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" placeholder="e.g. Sam" maxLength={30} />
          </div>
        )}
        <div className="field">
          <label htmlFor="ae">Email</label>
          <input id="ae" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </div>
        {mode !== 'reset' && (
          <div className="field">
            <label htmlFor="ap">Password</label>
            <input
              id="ap"
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              minLength={8}
              required
            />
          </div>
        )}
        {err && <p className="error">{err}</p>}
        {info && <p className="ok">{info}</p>}
        <button className="btn block" disabled={busy}>
          {mode === 'signup' ? 'Create account' : mode === 'signin' ? 'Sign in' : 'Send reset link'}
        </button>
      </form>
      <div style={{ textAlign: 'center', marginTop: 8 }}>
        {mode === 'signup' ? (
          <button className="textlink" onClick={() => setMode('signin')}>
            I already have an account
          </button>
        ) : (
          <button className="textlink" onClick={() => setMode('signup')}>
            Create a new account
          </button>
        )}
        {mode === 'signin' && (
          <button className="textlink" onClick={() => setMode('reset')}>
            Forgot password?
          </button>
        )}
      </div>
      <p className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
        We use your email only to sign you in and reset your password. Anything already on this phone comes with you into your
        household.
      </p>
    </Sheet>
  )
}

function friendly(msg: string) {
  if (/invalid.*(grant|login|credentials)|password/i.test(msg)) return 'That email and password don’t match.'
  if (/already/i.test(msg)) return 'There’s already an account with that email. Try signing in.'
  if (/confirm/i.test(msg)) return 'Please confirm your email first. Check your inbox.'
  return msg
}

export function NewPasswordSheet({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string | null>(null)
  return (
    <Sheet title="Choose a new password" onClose={onClose}>
      <input className="input" type="password" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" aria-label="New password" />
      {err && <p className="error">{err}</p>}
      <button
        className="btn block"
        style={{ marginTop: 10 }}
        disabled={pw.length < 8}
        onClick={async () => {
          try {
            await setNewPassword(pw)
            onClose()
          } catch (e) {
            setErr((e as Error).message)
          }
        }}
      >
        Save password
      </button>
    </Sheet>
  )
}
