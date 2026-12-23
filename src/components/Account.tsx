import { useState, type ReactNode } from 'react'
import { live, useStore } from '../lib/store'
import { endRecovery, setNewPassword, useAuth } from '../lib/sync'
import { COLLECTIONS, type Base } from '../shared/model'
import { AuthSheet } from './Household'

// Getting back into an account, and never losing track of whether you're in one.

/**
 * Arriving from a password-reset email comes first, before the rest of the app
 * (and before any other sign-in screens), so choosing a new password can't be
 * skipped or hidden behind another screen.
 */
export function Root({ children }: { children: ReactNode }) {
  const { recovery, user } = useAuth()
  if (recovery === 'ready' && user) return <NewPasswordScreen />
  if (recovery === 'expired') return <ExpiredLinkScreen />
  return children
}

const installed = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone

function NewPasswordScreen() {
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<false | 'all' | 'here'>(false)
  const [err, setErr] = useState<string | null>(null)

  if (done)
    return (
      <main className="onboard">
        <div className="grow">
          <div className="welcome-art" aria-hidden>
            ✅
          </div>
          <h1>Password saved.</h1>
          <p className="lead">You’re logged in here.{' '}
            {done === 'all'
              ? 'Your other devices are being logged out, which can take up to an hour. Log in there with the new password.'
              : 'We couldn’t log out your other devices just now. If someone else may be using your account, reset your password again.'}
          </p>
          {!installed() && (
            <p className="reset-tip">
              Use The Homestead from your home screen? Open it there and log in with your new password. Anything you added
              there while logged out comes with you.
            </p>
          )}
        </div>
        <div className="foot">
          <button className="btn block" onClick={endRecovery}>
            Continue
          </button>
        </div>
      </main>
    )

  return (
    <main className="onboard">
      <form
        className="grow"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setErr(null)
          try {
            setDone((await setNewPassword(pw)).othersOut ? 'all' : 'here')
          } catch (e) {
            setErr((e as Error).message || 'That didn’t save. Try again.')
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="welcome-art" aria-hidden>
          🔑
        </div>
        <h1>Choose a new password.</h1>
        <p className="lead">Your reset link worked. Pick a password you’ll remember, at least 8 characters.</p>
        <div className="field">
          <label htmlFor="np">New password</label>
          <div className="pw">
            <input
              id="np"
              className="input"
              type={show ? 'text' : 'password'}
              minLength={8}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              autoComplete="new-password"
              autoFocus
              required
            />
            <button type="button" className="pw-toggle" aria-pressed={show} onClick={() => setShow(!show)}>
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>
        {err && <p className="error">{err}</p>}
        <button className="btn block" disabled={busy || pw.length < 8}>
          {busy ? 'Saving…' : 'Save new password'}
        </button>
      </form>
    </main>
  )
}

function ExpiredLinkScreen() {
  const [resend, setResend] = useState(false)
  return (
    <main className="onboard">
      <div className="grow">
        <div className="welcome-art" aria-hidden>
          ⌛
        </div>
        <h1>That reset link has expired.</h1>
        <p className="lead">Each link works once, and only for a little while. Send yourself a fresh one and use the newest email.</p>
      </div>
      <div className="foot">
        <button className="btn block" onClick={() => setResend(true)}>
          Send a new link
        </button>
        <button className="textlink" onClick={endRecovery}>
          Not now
        </button>
      </div>
      {resend && (
        <AuthSheet
          initialMode="reset"
          onClose={() => {
            setResend(false)
            endRecovery()
          }}
        />
      )}
    </main>
  )
}

/** How many things someone has added on this phone. */
const localCount = (s: Parameters<Parameters<typeof useStore>[0]>[0]) =>
  COLLECTIONS.reduce((n, c) => n + live(s[c] as Record<string, Base>).length, 0)

/**
 * Shown on every tab while logged out, just above the tab bar: say plainly
 * that nothing is saved to an account yet, with Log in and Sign up one tap away.
 */
export function SaveBar() {
  const { user, ready, available } = useAuth()
  const n = useStore(localCount)
  const [open, setOpen] = useState<'signin' | 'signup' | null>(null)
  if (user || !ready || !available) return null
  return (
    <>
      <div className={`savebar${n ? ' has-data' : ''}`} role="region" aria-label="Not logged in">
        <span className="savebar-icon" aria-hidden>
          {n ? '⚠️' : '👤'}
        </span>
        <span className="savebar-text">
          <b>Not logged in</b>
          <span>{n ? `${n} ${n === 1 ? 'thing' : 'things'} not saved` : 'Save your lists'}</span>
        </span>
        <button className="savebar-btn ghost" onClick={() => setOpen('signin')}>
          Log in
        </button>
        <button className="savebar-btn" onClick={() => setOpen('signup')}>
          Sign up
        </button>
      </div>
      {open && <AuthSheet initialMode={open} onClose={() => setOpen(null)} />}
    </>
  )
}
