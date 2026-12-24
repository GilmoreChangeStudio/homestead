import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatRecovery, isRecoveryComplete, newRecoveryCode, normalizeRecovery } from '../lib/crypto'
import {
  addPasskey,
  approvePairing,
  codeForAsk,
  confirmCodeSaved,
  createAccountKey,
  denyPairing,
  dismissShare,
  endOffer,
  initKeys,
  newPasskey,
  OtherAnswer,
  passkeyRefused,
  removePasskey,
  restoreWithCode,
  restoreWithPasskey,
  saveNewCode,
  shareWith,
  startPairing,
  useKeys,
  type NewPasskey,
} from '../lib/keys'
import { passkeyKeeper, passkeysHere, unlockName } from '../lib/passkey'
import { useStore } from '../lib/store'
import { lockHousehold, replaceAccountKey, signOut, syncNow, useAuth } from '../lib/sync'
import { useNewestOnReturn } from '../lib/refresh'
import { roleOf } from '../shared/access'
import type { Member } from '../shared/model'
import { DeleteAccountButton } from './DeleteAccount'
import { Sheet } from './ui'
import { canShareSheet, isNative, isTestCopy, shareSheet } from '../lib/native'

// Screens for end-to-end encryption, in plain words: turning on Face ID (or
// what this device calls it), the recovery code as a spare, letting a new phone in, sharing keys with family, and locking a household.

/** Whether this device can unlock with Face ID or similar. Undefined while finding out. */
function usePasskeysHere() {
  const [here, setHere] = useState<boolean>()
  useEffect(() => {
    void passkeysHere().then(setHere)
  }, [])
  return here
}

/** The name Apple or Google shows next to the saved passkey. */
const usePasskeyLabel = () => useAuth().user?.email || 'My account'

/** Full screen, shown after sign-in until this phone has its keys. */
export function KeysGate() {
  const k = useKeys()
  return (
    <main className="onboard keys">
      {k.status === 'loading' && <Busy text="Unlocking…" />}
      {k.status === 'error' && <Failed message={k.error} />}
      {k.status === 'setup' && <Setup />}
      {k.status === 'confirm' && k.code && <ConfirmCode code={k.code} />}
      {k.status === 'offer' && <OfferPasskey />}
      {k.status === 'phone' && <LetPhoneIn />}
    </main>
  )
}

function Busy({ text }: { text: string }) {
  return (
    <div className="grow center">
      <div className="welcome-art" aria-hidden>
        🔐
      </div>
      <p className="lead">{text}</p>
    </div>
  )
}

function Failed({ message }: { message?: string }) {
  const k = useKeys()
  return (
    <>
      <div className="grow">
        <div className="welcome-art" aria-hidden>
          📶
        </div>
        <h1>Couldn’t reach your keys</h1>
        <p className="lead">Check your connection and try again. {message ? <span className="muted">({message})</span> : null}</p>
      </div>
      <div className="foot">
        <button className="btn block" onClick={() => k.userId && void initKeys(k.userId)}>
          Try again
        </button>
        <button className="textlink" onClick={() => void signOut()}>
          Sign out
        </button>
        <DeleteAccountButton />
      </div>
    </>
  )
}

function Setup() {
  const here = usePasskeysHere()
  const [code, setCode] = useState(false)
  if (here === undefined) return <Busy text="Getting ready…" />
  return here && !code ? <SetupPasskey onCode={() => setCode(true)} /> : <MakeCode onBack={here ? () => setCode(false) : undefined} />
}

/** One tap: the passkey and the account key are made together. */
function SetupPasskey({ onCode }: { onCode: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const label = usePasskeyLabel()
  const name = unlockName()
  return (
    <>
      <div className="grow">
        <div className="welcome-art" aria-hidden>
          🔐
        </div>
        <h1>Only your household can read it.</h1>
        <p className="lead">Your lists, notes and kids’ details are locked on this device before they’re sent. Not even The Homestead can open them. Use {name} as your key.</p>
        <ul className="promises">
          <li>
            <span aria-hidden>✨</span>
            <span>
              <b>Nothing to write down.</b> Your key is saved in your {passkeyKeeper()}, so it’s there on your next phone too.
            </span>
          </li>
          <li>
            <span aria-hidden>👪</span>
            <span>
              <b>Your household can let you back in</b> to your shared lists.
            </span>
          </li>
          <li>
            <span aria-hidden>⚠️</span>
            <span>
              <b>We can’t reset it for you.</b> If you lose that key and every device, and nobody else is in your household, your lists are gone. You can save a recovery code as a spare any time.
            </span>
          </li>
        </ul>
      </div>
      <div className="foot">
        {err && <p className="error">{err}</p>}
        <button
          className="btn block"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            try {
              await createAccountKey(false, await newPasskey(label))
              void syncNow({ full: true })
            } catch (e) {
              setErr((e as Error).message)
              setBusy(false)
            }
          }}
        >
          {busy ? 'Setting up…' : `Use ${name}`}
        </button>
        <div className="foot-links">
          <button className="textlink" disabled={busy} onClick={onCode}>
            Use a recovery code instead
          </button>
          <button className="textlink" disabled={busy} onClick={() => void signOut()}>
            Sign out
          </button>
          <DeleteAccountButton disabled={busy} />
        </div>
      </div>
    </>
  )
}

/** Just let in the slow way: offer the quick way for next time. */
function OfferPasskey() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const label = usePasskeyLabel()
  const name = unlockName()
  const done = () => {
    endOffer()
    void syncNow({ full: true })
  }
  return (
    <>
      <div className="grow">
        <div className="welcome-art" aria-hidden>
          ✅
        </div>
        <h1>You’re in.</h1>
        <p className="lead">
          Use {name} next time, and skip all that? Your key is saved in your {passkeyKeeper()}. 
        </p>
      </div>
      <div className="foot">
        {err && <p className="error">{err}</p>}
        <button
          className="btn block"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            try {
              await addPasskey(label)
              done()
            } catch (e) {
              setErr((e as Error).message)
              setBusy(false)
            }
          }}
        >
          {busy ? 'Setting up…' : `Use ${name}`}
        </button>
        <button
          className="textlink"
          disabled={busy}
          onClick={() => {
            stopNudging()
            done()
          }}
        >
          Not now
        </button>
      </div>
    </>
  )
}

function MakeCode({ onBack }: { onBack?: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      <div className="grow">
        <div className="welcome-art" aria-hidden>
          🔐
        </div>
        <h1>Only your household can read it.</h1>
        <p className="lead">First, a key for your account. With it, your household’s lists, notes and kids’ details are locked on your phone before they’re sent. Not even The Homestead can open them.</p>
        <ul className="promises">
          <li>
            <span aria-hidden>🗝️</span>
            <span>
              <b>You’ll get a recovery code.</b> It’s the spare key to your account. Save it in your password manager or print it.
            </span>
          </li>
          <li>
            <span aria-hidden>👪</span>
            <span>
              <b>Your household can let you back in</b> if you lose your phone.
            </span>
          </li>
          <li>
            <span aria-hidden>⚠️</span>
            <span>
              <b>We can’t reset it for you.</b> If you lose your phones and the code, and nobody else in your household has access, your data can’t be recovered.
            </span>
          </li>
        </ul>
      </div>
      <div className="foot">
        {err && <p className="error">{err}</p>}
        <button
          className="btn block"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            try {
              await createAccountKey()
            } catch (e) {
              setErr((e as Error).message)
              setBusy(false)
            }
          }}
        >
          {busy ? 'Making your keys…' : 'Make my recovery code'}
        </button>
        {onBack && (
          <button className="textlink" onClick={onBack}>
            Use {unlockName()} instead
          </button>
        )}
        <button className="textlink" onClick={() => void signOut()}>
          Sign out
        </button>
        <DeleteAccountButton />
      </div>
    </>
  )
}

function ConfirmCode({ code }: { code: string }) {
  return (
    <SaveCode
      code={code}
      title={<h1>Your recovery code</h1>}
      onSaved={async () => {
        await confirmCodeSaved()
        void syncNow({ full: true })
      }}
    />
  )
}

/** Show a code, offer ways to keep it, and check it was kept. */
function SaveCode({ code, title, onSaved }: { code: string; title?: ReactNode; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [copied, setCopied] = useState(false)
  const last = normalizeRecovery(code).slice(-4)
  const ok = normalizeRecovery(typed) === last
  const text = `The Homestead recovery code\n\n${code}\n\nKeep this somewhere safe. It's the spare key to your household's lists. Nobody can reset it for you.\n`
  const canShare = canShareSheet()

  return (
    <>
      <div className="grow">
        {title}
        <p className="lead">Save it now. You’ll need it if you sign in somewhere new and none of your other devices are handy.</p>
        <div className="code recovery" aria-label="Recovery code">
          {code.split('-').map((g, i) => (
            <span key={i}>{g}</span>
          ))}
        </div>
        <div className="row-btns">
          <button
            className="btn small ghost"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code)
                setCopied(true)
              } catch {
                /* ignore */
              }
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          {canShare && (
            <button className="btn small ghost" onClick={() => void shareSheet({ title: 'The Homestead recovery code', text })}>
              Save to…
            </button>
          )}
          <button
            className="btn small ghost"
            onClick={() => {
              const a = document.createElement('a')
              a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
              a.download = 'homestead-recovery-code.txt'
              a.click()
              setTimeout(() => URL.revokeObjectURL(a.href), 1000)
            }}
          >
            Download
          </button>
        </div>
        <div className="field" style={{ marginTop: 22 }}>
          <label htmlFor="last5">To check you saved it, type the last 4 characters</label>
          <input id="last5" className="input mono" value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={6} placeholder="••••" />
        </div>
      </div>
      <div className="foot">
        {err && <p className="error">{err}</p>}
        <button
          className="btn block"
          disabled={!ok || busy}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            try {
              await onSaved()
            } catch (e) {
              setErr((e as Error).message)
              setBusy(false)
            }
          }}
        >
          {busy ? 'Saving…' : 'I’ve saved it'}
        </button>
      </div>
    </>
  )
}

function LetPhoneIn() {
  const { passkeys, hasCode } = useKeys()
  const here = usePasskeysHere()
  // Refused once here: asking again won't help until they're in another way.
  const refused = passkeyRefused()
  const quick = !!here && passkeys.length > 0 && !refused
  const [mode, setMode] = useState<'choose' | 'pair' | 'code' | 'over'>('choose')
  const [busy, setBusy] = useState(false)
  useNewestOnReturn(mode === 'choose' && !busy)
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      {mode === 'choose' && (
        <>
          <div className="grow">
            <div className="welcome-art" aria-hidden>
              📱
            </div>
            <h1>Let this device in</h1>
            <p className="lead">
              Your household’s lists are locked, so this {isNative() ? 'app' : 'device'} needs your key.{' '}
              {refused && `${unlockName().replace(/^a p/, 'Your p')} isn’t set up on this device yet. Get in another way this once, and we’ll set it up for next time. `}
              {quick
                ? `Use ${unlockName()} to open them.`
                : `${hasCode ? 'Type your recovery code, or approve' : 'Approve'} it from anywhere you’re already signed in${isNative() ? ', like your computer or The Homestead in Safari on this phone' : ''}.`}
            </p>
          </div>
          <div className="foot">
            {err && <p className="error">{err}</p>}
            {quick && (
              <button
                className="btn block"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  setErr(null)
                  try {
                    if (await restoreWithPasskey()) return void syncNow({ full: true })
                    setErr('That one doesn’t open this account any more. Use another way below.')
                  } catch (e) {
                    if (!(e instanceof OtherAnswer)) setErr((e as Error).message)
                  }
                  setBusy(false)
                }}
              >
                {busy ? 'Unlocking…' : `Use ${unlockName()}`}
              </button>
            )}
            {hasCode && (
              <button className={`btn block${quick ? ' ghost' : ''}`} onClick={() => setMode('code')}>
                Use my recovery code
              </button>
            )}
            <button className="btn block ghost" onClick={() => setMode('pair')}>
              Approve from another device
            </button>
            <LockedOut onClick={() => setMode('over')} />
            <button className="textlink" onClick={() => void signOut()}>
              Sign out
            </button>
            <DeleteAccountButton />
          </div>
        </>
      )}
      {mode === 'pair' && <Pair onBack={() => setMode('choose')} onCode={hasCode ? () => setMode('code') : undefined} onLockedOut={() => setMode('over')} />}
      {mode === 'code' && <EnterCode onBack={() => setMode('choose')} onLockedOut={() => setMode('over')} />}
      {mode === 'over' && <StartOver onBack={() => setMode('choose')} />}
    </>
  )
}

/** The last way out, worded the same on every one of these screens so it can be pointed to. */
function LockedOut({ onClick }: { onClick: () => void }) {
  return (
    <button className="btn block ghost" onClick={onClick}>
      I can’t get in
    </button>
  )
}

function Pair({ onBack, onCode, onLockedOut }: { onBack: () => void; onCode?: () => void; onLockedOut: () => void }) {
  const [code, setCode] = useState<string | null>(null)
  const [state, setState] = useState<'waiting' | 'failed'>('waiting')
  const abort = useRef<AbortController | null>(null)
  useEffect(() => {
    const ac = new AbortController()
    abort.current = ac
    startPairing(setCode, ac.signal)
      .then((ok) => {
        if (ok) void syncNow({ full: true })
        else if (!ac.signal.aborted) setState('failed')
      })
      .catch(() => !ac.signal.aborted && setState('failed'))
    return () => ac.abort()
  }, [])
  return (
    <>
      <div className="grow">
        <button className="textlink back" onClick={onBack}>
          ‹ Back
        </button>
        <h1>Approve from another device</h1>
        <p className="lead">
          {isNative()
            ? 'Open The Homestead where you’re already signed in: on your computer, or from your home screen or Safari on this phone.'
            : 'Open The Homestead on a phone or computer where you’re already signed in.'}{' '}
          It will ask to let this device in. Check that it shows the same number, then tap Approve.
        </p>
        <div className="code big" aria-live="polite">
          {code ? `${code.slice(0, 3)} ${code.slice(3)}` : '··· ···'}
        </div>
        {state === 'waiting' ? <p className="muted center">Waiting for your other device…</p> : <p className="error center">That request ran out of time. Go back and try again.</p>}
        {onCode && (
          <p className="center">
            <button className="textlink" onClick={onCode}>
              Use my recovery code instead
            </button>
          </p>
        )}
      </div>
      <div className="foot">
        <LockedOut onClick={onLockedOut} />
      </div>
    </>
  )
}

function EnterCode({ onBack, onLockedOut }: { onBack: () => void; onLockedOut: () => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const complete = isRecoveryComplete(code)
  return (
    <>
      <div className="grow">
        <button className="textlink back" onClick={onBack}>
          ‹ Back
        </button>
        <h1>Type your recovery code</h1>
        <p className="lead">Dashes and capitals don’t matter.</p>
        <textarea
          className="input mono"
          rows={2}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onBlur={() => complete && setCode(formatRecovery(normalizeRecovery(code)))}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          aria-label="Recovery code"
        />
        {err && <p className="error">{err}</p>}
      </div>
      <div className="foot">
        <button
          className="btn block"
          disabled={!complete || busy}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            try {
              if (await restoreWithCode(code)) void syncNow({ full: true })
              else
                setErr(
                  isTestCopy()
                    ? 'That code doesn’t match. This is a test copy with its own keys, so the code from the real app won’t work here.'
                    : 'That code doesn’t match this account. Check it and try again. If you’ve made a newer code, only the newest one works.',
                )
            } catch (e) {
              setErr((e as Error).message)
            }
            setBusy(false)
          }}
        >
          {busy ? 'Checking…' : 'Unlock'}
        </button>
        <LockedOut onClick={onLockedOut} />
      </div>
    </>
  )
}

function StartOver({ onBack }: { onBack: () => void }) {
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      <div className="grow">
        <button className="textlink back" onClick={onBack}>
          ‹ Back
        </button>
        <h1>Start over with a new key</h1>
        <p className="lead">Nobody, including us, can open your old key for you. Here’s what starting over means:</p>
        <ul className="promises">
          <li>
            <span aria-hidden>👪</span>
            <span>
              <b>Shared lists come back</b> once someone else in your household taps “Let them in” on their phone.
            </span>
          </li>
          <li>
            <span aria-hidden>🗑️</span>
            <span>
              <b>Your “Just me” items are gone for good.</b> So is everything, if you’re the only one in your household.
            </span>
          </li>
        </ul>
        <label className="toggle" style={{ marginTop: 16 }}>
          <span>I understand</span>
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
        </label>
        {err && <p className="error">{err}</p>}
      </div>
      <div className="foot">
        <NewKeyButtons
          disabled={!sure || busy}
          verb="Start over"
          onPick={async (passkey) => {
            setBusy(true)
            setErr(null)
            try {
              await createAccountKey(true, await passkey?.())
              if (passkey) void syncNow({ full: true })
            } catch (e) {
              setErr((e as Error).message)
              setBusy(false)
            }
          }}
        />
      </div>
    </>
  )
}

/** A new account key needs a new way back in: Face ID where this device can, or a code. */
function NewKeyButtons({ verb, disabled, onPick }: { verb: string; disabled: boolean; onPick: (passkey?: () => Promise<NewPasskey>) => void }) {
  const here = usePasskeysHere()
  const label = usePasskeyLabel()
  return (
    <>
      {here && (
        <button className="btn block" disabled={disabled} onClick={() => onPick(() => newPasskey(label))}>
          {verb} with {unlockName()}
        </button>
      )}
      <button className={`btn block${here ? ' ghost' : ''}`} style={here ? { marginTop: 8 } : undefined} disabled={disabled || here === undefined} onClick={() => onPick()}>
        {verb} with a recovery code
      </button>
    </>
  )
}

const NUDGED = 'homestead.passkeyNudge'
const stopNudging = () => {
  try {
    localStorage.setItem(NUDGED, '1')
  } catch {
    /* private mode */
  }
}

/** On Today, once per device: people who set up with a code before Face ID was here can add it. */
export function PasskeyNudge() {
  const k = useKeys()
  const here = usePasskeysHere()
  const label = usePasskeyLabel()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState(() => {
    try {
      return localStorage.getItem(NUDGED) === '1'
    } catch {
      return true
    }
  })
  if (done || !here || k.status !== 'ready' || k.passkeys.length) return null
  const finish = () => {
    stopNudging()
    setDone(true)
  }
  const name = unlockName()
  return (
    <section className="card nudge" aria-label={`Use ${name} to get back in`}>
      <div className="nudge-row">
        <span className="big-emoji" aria-hidden>
          🔐
        </span>
        <div>
          <h2 style={{ margin: 0 }}>Skip the recovery code</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Use {name} to get back in on a new phone or after signing out. Your code still works as a spare.
          </p>
        </div>
      </div>
      {err && <p className="error">{err}</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn ghost" disabled={busy} onClick={finish}>
          Not now
        </button>
        <button
          className="btn block"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            try {
              await addPasskey(label)
              finish()
            } catch (e) {
              setErr((e as Error).message)
              setBusy(false)
            }
          }}
        >
          {busy ? 'Setting up…' : `Use ${name}`}
        </button>
      </div>
    </section>
  )
}

/** On the Household tab: the ways back into this account. */
export function WaysBackCard() {
  const k = useKeys()
  const here = usePasskeysHere()
  const label = usePasskeyLabel()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  if (k.status !== 'ready') return null
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setErr(null)
    setInfo(null)
    try {
      await fn()
    } catch (e) {
      setErr((e as Error).message)
    }
    setBusy(false)
  }
  const setUpHere = async () => {
    const did = await addPasskey(label)
    const name = unlockName().replace(/^a /, 'Your ')
    setInfo(did === 'added' ? `Done. ${name} opens your account on this device now.` : `${name} already works on this device.`)
  }
  return (
    <section className="card">
      <div className="card-head">
        <h2>Getting back in</h2>
      </div>
      <p className="muted" style={{ margin: '0 0 6px', fontSize: 14 }}>
        For a new phone, or after signing out. We can’t reset these for you, so it’s worth having two.
      </p>
      {k.passkeys.map((p) => (
        <div className="toggle" key={p.id}>
          <span>
            Quick unlock
            <span className="sub">
              Face ID or similar. Added {new Date(p.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              {p.synced ? '' : ' · that device only'}
            </span>
          </span>
          <button className="btn small ghost" disabled={busy} onClick={() => setRemoving(p.id)}>
            Remove
          </button>
        </div>
      ))}
      {here && (
        <div className="toggle">
          <span>
            {k.passkeys.length ? 'This device' : unlockName().replace(/^a /, 'A ')}
            <span className="sub">{k.passkeys.length ? 'Tap if quick unlock doesn’t work here' : 'No code to type'}</span>
          </span>
          <button className={`btn small${k.passkeys.length ? ' ghost' : ''}`} disabled={busy} onClick={() => void run(setUpHere)}>
            {k.passkeys.length ? 'Set up here' : 'Turn on'}
          </button>
        </div>
      )}
      <div className="toggle">
        <span>
          Recovery code
          <span className="sub">{k.hasCode ? 'You have one' : 'Optional spare. Not saved yet'}</span>
        </span>
        <button className="btn small ghost" disabled={busy} onClick={() => setCode(newRecoveryCode())}>
          {k.hasCode ? 'Make a new one' : 'Save one'}
        </button>
      </div>
      {err && <p className="error">{err}</p>}
      {info && <p className="muted" role="status">{info}</p>}
      {code && (
        <Sheet title={k.hasCode ? 'New recovery code' : 'Your recovery code'} onClose={() => setCode(null)} noSwipe>
          {k.hasCode && <p>Your old code keeps working until you save this one.</p>}
          <SaveCode
            code={code}
            onSaved={async () => {
              await saveNewCode(code)
              setCode(null)
            }}
          />
        </Sheet>
      )}
      {removing && (
        <Sheet title="Remove quick unlock?" onClose={() => setRemoving(null)}>
          <p>It stops opening this account. Devices that are already in stay in.</p>
          <button
            className="btn block"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const id = removing
                setRemoving(null)
                await removePasskey(id)
              })
            }
          >
            Remove
          </button>
        </Sheet>
      )}
    </section>
  )
}

/** On a phone that's already in: another phone of mine wants in. */
export function PairApproveSheet() {
  const { pairAsk } = useKeys()
  const [code, setCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (pairAsk) void codeForAsk(pairAsk).then(setCode)
  }, [pairAsk])
  if (!pairAsk || !code) return null
  return (
    <Sheet title="Signing in somewhere new?" onClose={() => void denyPairing(pairAsk)} noSwipe>
      <p>Only approve if the new phone or computer is showing this number:</p>
      <div className="code big">{`${code.slice(0, 3)} ${code.slice(3)}`}</div>
      <button
        className="btn block"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          await approvePairing(pairAsk).catch(() => undefined)
          setBusy(false)
        }}
      >
        Approve
      </button>
      <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => void denyPairing(pairAsk)}>
        That’s not me
      </button>
    </Sheet>
  )
}

/** On a household member's phone: someone needs the household keys. */
export function ShareKeysSheet() {
  const { shareAsks } = useKeys()
  const family = useStore((s) => s.family)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const m: Member | undefined = shareAsks[0]
  if (!m || !family?.encrypted) return null
  const changed = !!family.keys?.have[m.userId]
  const helper = roleOf(m) === 'helper'
  return (
    <Sheet title={changed ? `${m.name} has a new key` : `Let ${m.name} in?`} onClose={() => dismissShare(m)}>
      {changed ? (
        <p>
          {m.name}’s account key changed. That happens when they start over after losing their way back in. <b>Only continue if {m.name} told you they did that.</b>
        </p>
      ) : (
        <p>
          {m.name} joined as {helper ? 'a helper' : 'part of the household'}. Share the keys so their phone can open {helper ? 'what you shared with them' : 'your lists'}.
        </p>
      )}
      {err && <p className="error">{err}</p>}
      <button
        className="btn block"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setErr(null)
          try {
            await shareWith(family.id, family.keys, [m])
            void syncNow()
          } catch (e) {
            setErr((e as Error).message)
          }
          setBusy(false)
        }}
      >
        Share keys with {m.name}
      </button>
      <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => dismissShare(m)}>
        Not now
      </button>
    </Sheet>
  )
}

/** On the Household tab: lock an existing household, or show that it's locked. */
export function LockCard({ canManage }: { canManage: boolean }) {
  const family = useStore((s) => s.family)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!family) return null

  if (family.encrypted) {
    const waiting = !family.keys?.mine
    return (
      <div className={`lock-note${waiting ? ' waiting' : ''}`}>
        <span aria-hidden>{waiting ? '⏳' : '🔒'}</span>
        <span>
          {waiting ? (
            <>
              <b>Waiting to be let in.</b> Someone in the household needs to open The Homestead and tap “Share keys”.
            </>
          ) : (
            <>
              <b>Locked.</b> Only phones in this household can read it.
            </>
          )}
        </span>
      </div>
    )
  }

  if (!canManage) return null
  return (
    <section className="card lock-card">
      <div className="card-head">
        <h2>🔒 Lock your household</h2>
      </div>
      <p style={{ marginTop: 0 }}>Lock your lists, notes and kids’ details so only your household’s phones can read them. Not even The Homestead can.</p>
      <button className="btn block" onClick={() => setOpen(true)}>
        Lock it
      </button>
      {open && (
        <Sheet title="Lock your household?" onClose={() => !busy && setOpen(false)}>
          <p>This phone locks everything and replaces the readable copy on our server. It takes a few seconds.</p>
          <p>Everyone else in the household gets asked to set up their own key, then you’ll tap to let each of them in. Helpers lose access until you do.</p>
          {err && <p className="error">{err}</p>}
          <button
            className="btn block"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setErr(null)
              try {
                await lockHousehold()
                setOpen(false)
              } catch (e) {
                setErr((e as Error).message)
              }
              setBusy(false)
            }}
          >
            {busy ? 'Locking…' : 'Lock it now'}
          </button>
        </Sheet>
      )}
    </section>
  )
}

/** "Lost a phone?": cut it off with a new account key and new household keys. */
export function LostPhoneSheet({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <Sheet title="Lost a phone?" onClose={() => !busy && onClose()}>
      <p>This phone makes a new key for your account, and your household gets new keys. The lost phone can’t open anything added from now on.</p>
      <ul className="promises" style={{ margin: '12px 0 16px' }}>
        <li>
          <span aria-hidden>🗝️</span>
          <span>You’ll set up a <b>new way back in</b>. The old ones stop working.</span>
        </li>
        <li>
          <span aria-hidden>📱</span>
          <span>Your other devices will need to be let in again.</span>
        </li>
      </ul>
      {err && <p className="error">{err}</p>}
      <NewKeyButtons
        disabled={busy}
        verb="Make new keys"
        onPick={async (passkey) => {
          setBusy(true)
          setErr(null)
          try {
            await replaceAccountKey(await passkey?.())
            onClose()
          } catch (e) {
            setErr((e as Error).message)
            setBusy(false)
          }
        }}
      />
    </Sheet>
  )
}

/** A short note under a member's name about their keys. */
export function memberKeyNote(m: Member, family: { encrypted?: boolean; keys?: { have: Record<string, unknown> } }): string | null {
  if (!family.encrypted) return null
  if (!m.pub) return 'Needs to open the app and set up their key'
  if (!family.keys?.have[m.userId]) return 'Waiting for keys'
  return null
}
