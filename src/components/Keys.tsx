import { useEffect, useRef, useState } from 'react'
import { formatRecovery, isRecoveryComplete, normalizeRecovery } from '../lib/crypto'
import {
  approvePairing,
  codeForAsk,
  confirmCodeSaved,
  createAccountKey,
  denyPairing,
  dismissShare,
  initKeys,
  restoreWithCode,
  shareWith,
  startPairing,
  useKeys,
} from '../lib/keys'
import { useStore } from '../lib/store'
import { lockHousehold, replaceAccountKey, signOut, syncNow } from '../lib/sync'
import { roleOf } from '../shared/access'
import type { Member } from '../shared/model'
import { Sheet } from './ui'
import { canShareSheet, isNative, shareSheet } from '../lib/native'

// Screens for end-to-end encryption, in plain words: making the recovery code,
// letting a new phone in, sharing keys with family, and locking a household.

/** Full screen, shown after sign-in until this phone has its keys. */
export function KeysGate() {
  const k = useKeys()
  return (
    <main className="onboard keys">
      {k.status === 'loading' && <Busy text="Unlocking…" />}
      {k.status === 'error' && <Failed message={k.error} />}
      {k.status === 'setup' && <MakeCode />}
      {k.status === 'confirm' && k.code && <ConfirmCode code={k.code} />}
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
      </div>
    </>
  )
}

function MakeCode() {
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
        <button className="textlink" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </>
  )
}

function ConfirmCode({ code }: { code: string }) {
  const [typed, setTyped] = useState('')
  const [copied, setCopied] = useState(false)
  const last = normalizeRecovery(code).slice(-4)
  const ok = normalizeRecovery(typed) === last
  const text = `The Homestead recovery code\n\n${code}\n\nKeep this somewhere safe. It's the spare key to your household's lists. Nobody can reset it for you.\n`
  const canShare = canShareSheet()

  return (
    <>
      <div className="grow">
        <h1>Your recovery code</h1>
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
        <button
          className="btn block"
          disabled={!ok}
          onClick={async () => {
            await confirmCodeSaved()
            void syncNow({ full: true })
          }}
        >
          I’ve saved it
        </button>
      </div>
    </>
  )
}

function LetPhoneIn() {
  const [mode, setMode] = useState<'choose' | 'pair' | 'code' | 'over'>('choose')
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
              Your household’s lists are locked, so this {isNative() ? 'app' : 'device'} needs your key. Type your recovery code, or approve it from
              anywhere you’re already signed in{isNative() ? ', like your computer or The Homestead in Safari on this phone' : ''}.
            </p>
          </div>
          <div className="foot">
            <button className="btn block" onClick={() => setMode('code')}>
              Use my recovery code
            </button>
            <button className="btn block ghost" onClick={() => setMode('pair')}>
              Approve from another device
            </button>
            <div className="foot-links">
              <button className="textlink" onClick={() => setMode('over')}>
                I have neither
              </button>
              <button className="textlink" onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
        </>
      )}
      {mode === 'pair' && <Pair onBack={() => setMode('choose')} onCode={() => setMode('code')} />}
      {mode === 'code' && <EnterCode onBack={() => setMode('choose')} />}
      {mode === 'over' && <StartOver onBack={() => setMode('choose')} />}
    </>
  )
}

function Pair({ onBack, onCode }: { onBack: () => void; onCode: () => void }) {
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
        <p className="center">
          <button className="textlink" onClick={onCode}>
            Use my recovery code instead
          </button>
        </p>
      </div>
    </>
  )
}

function EnterCode({ onBack }: { onBack: () => void }) {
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
              else setErr('That code doesn’t match this account. Check it and try again.')
            } catch (e) {
              setErr((e as Error).message)
            }
            setBusy(false)
          }}
        >
          {busy ? 'Checking…' : 'Unlock'}
        </button>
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
        <p className="lead">Nobody, including us, can open your old key without a phone or the code. Here’s what starting over means:</p>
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
        <button
          className="btn block"
          disabled={!sure || busy}
          onClick={async () => {
            setBusy(true)
            try {
              await createAccountKey(true)
            } catch (e) {
              setErr((e as Error).message)
              setBusy(false)
            }
          }}
        >
          Start over
        </button>
      </div>
    </>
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
    <Sheet title="Signing in somewhere new?" onClose={() => void denyPairing(pairAsk)}>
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
          {m.name}’s account key changed. That happens when they start over after losing their phone and recovery code. <b>Only continue if {m.name} told you they did that.</b>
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
          <p>Everyone else in the household gets asked to save their own recovery code, then you’ll tap to let each of them in. Helpers lose access until you do.</p>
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
          <span>You’ll get a <b>new recovery code</b>. The old one stops working.</span>
        </li>
        <li>
          <span aria-hidden>📱</span>
          <span>Your other devices will need to be let in again.</span>
        </li>
      </ul>
      {err && <p className="error">{err}</p>}
      <button
        className="btn block"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setErr(null)
          try {
            await replaceAccountKey()
            onClose()
          } catch (e) {
            setErr((e as Error).message)
            setBusy(false)
          }
        }}
      >
        {busy ? 'Making new keys…' : 'Make new keys'}
      </button>
    </Sheet>
  )
}

/** A short note under a member's name about their keys. */
export function memberKeyNote(m: Member, family: { encrypted?: boolean; keys?: { have: Record<string, unknown> } }): string | null {
  if (!family.encrypted) return null
  if (!m.pub) return 'Needs to open the app and save a recovery code'
  if (!family.keys?.have[m.userId]) return 'Waiting for keys'
  return null
}
