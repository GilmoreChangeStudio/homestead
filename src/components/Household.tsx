import { useEffect, useState } from 'react'
import { useStore } from '../lib/store'
import {
  createFamily,
  createInvite,
  joinFamily,
  leaveFamily,
  requestReset,
  signInWithFace,
  signIn,
  signUp,
  syncNow,
  removeMember,
  renameHousehold,
  updateMember,
  useAuth,
  useMyName,
} from '../lib/sync'
import { OtherAnswer } from '../lib/keys'
import { useAccess } from '../lib/access'
import { passkeysHere, unlockName, wasCancelled } from '../lib/passkey'
import { lastEmail } from '../lib/session'
import { roleOf } from '../shared/access'
import { HELPER_SECTIONS, type HelperSection, type Member, type Role } from '../shared/model'
import { Check, Sheet } from './ui'
import { LostPhoneSheet, memberKeyNote } from './Keys'
import { shareSheet, siteOrigin } from '../lib/native'

export const PENDING_JOIN = 'hs:join'

/** Setting up sharing: an account, then a household, then who's in it. */
export function Sharing() {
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
            ? 'You’ve been invited to a household. Create an account or log in to join.'
            : 'Create a free account so your partner, a grandparent or the sitter sees the same lists, live. Right now everything stays on this phone.'}
        </p>
        {available ? (
          <button className="btn block" onClick={() => setAuthOpen(true)}>
            {pendingJoin ? 'Join household' : 'Create account or log in'}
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
  const me = useMyName()
  const [name, setName] = useState(me ? `The ${me.split(' ').slice(-1)[0]} household` : '')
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
    </section>
  )
}

function Members() {
  const family = useStore((s) => s.family)!
  const { user } = useAuth()
  const access = useAccess()
  const [inviting, setInviting] = useState(false)
  const [managing, setManaging] = useState<Member | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [lostPhone, setLostPhone] = useState(false)

  const sorted = [...family.members].sort((a, b) => Number(roleOf(a) === 'helper') - Number(roleOf(b) === 'helper') || a.joinedAt - b.joinedAt)

  return (
    <section className="card">
      <div className="card-head">
        <h2>{family.name || 'Your household'}</h2>
        <div style={{ display: 'flex', gap: 14 }}>
          <button className="link" onClick={() => setRenaming(true)}>
            Edit
          </button>
          <button className="link" onClick={() => void syncNow()}>
            Refresh
          </button>
        </div>
      </div>
      {sorted.map((m) => {
        const helper = roleOf(m) === 'helper'
        const mine = m.userId === user?.id
        const canEdit = access.manage && !mine
        return (
          <div
            key={m.userId}
            className="member"
            onClick={() => canEdit && setManaging(m)}
            style={{ cursor: canEdit ? 'pointer' : undefined }}
          >
            <span className="avatar" style={{ background: helper ? 'var(--sky, #4f8fbf)' : 'var(--sage)' }} aria-hidden>
              {m.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="txt">
              <b>{m.name}</b>
              {mine && <span className="muted"> (you)</span>}
              <span className="sub">{helper ? `Helper · ${sectionSummary(m.sections)}` : 'Household'}</span>
              {memberKeyNote(m, family) && <span className="sub key-note">{memberKeyNote(m, family)}</span>}
            </span>
            {canEdit && <span className="muted">›</span>}
          </div>
        )
      })}
      {access.manage && (
        <button className="btn block" style={{ marginTop: 10 }} onClick={() => setInviting(true)}>
          Invite someone
        </button>
      )}
      {access.helper && (
        <p className="muted" style={{ fontSize: 14 }}>
          You’re a helper here. You see what the household chose to share with you.
        </p>
      )}
      {err && <p className="error">{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
        <button className="textlink" style={{ paddingLeft: 0, color: 'var(--muted)' }} onClick={() => setConfirmLeave(true)}>
          Leave household
        </button>
        {family.encrypted && (
          <button className="textlink" style={{ color: 'var(--muted)' }} onClick={() => setLostPhone(true)}>
            Lost a phone?
          </button>
        )}
      </div>
      {lostPhone && <LostPhoneSheet onClose={() => setLostPhone(false)} />}
      {inviting && <InviteSheet onClose={() => setInviting(false)} />}
      {renaming && <RenameSheet onClose={() => setRenaming(false)} />}
      {managing && <MemberSheet member={managing} onClose={() => setManaging(null)} />}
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

function RenameSheet({ onClose }: { onClose: () => void }) {
  const family = useStore((s) => s.family)!
  const { user } = useAuth()
  const access = useAccess()
  const mine = family.members.find((m) => m.userId === user?.id)
  const [name, setName] = useState(mine?.name || user?.name || '')
  const [house, setHouse] = useState(family.name)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    setBusy(true)
    setErr(null)
    try {
      await renameHousehold(name.trim(), access.manage ? house.trim() : undefined)
      onClose()
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Sheet title="Edit household" onClose={onClose}>
      <div className="field">
        <label htmlFor="rn-me">Your name</label>
        <input id="rn-me" className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="What should we call you?" />
        <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
          Shown in your greeting and to people in your household. A first name or nickname is plenty.
        </div>
      </div>
      {access.manage && (
        <div className="field">
          <label htmlFor="rn-house">Household name</label>
          <input id="rn-house" className="input" value={house} maxLength={60} onChange={(e) => setHouse(e.target.value)} placeholder="The Rivera household" />
        </div>
      )}
      {err && <p className="error">{err}</p>}
      <button className="btn block" disabled={busy || !name.trim() || (access.manage && !house.trim())} onClick={save}>
        Save
      </button>
    </Sheet>
  )
}

function sectionSummary(sections: HelperSection[] = []) {
  if (!sections.length) return 'nothing shared yet'
  const short: Record<HelperSection, string> = { outfits: 'outfits', groceries: 'groceries', meals: 'dinners', events: 'coming up', notes: 'notes' }
  return `sees ${sections.map((s) => short[s]).join(', ')}`
}

function SectionPicker({ value, onChange }: { value: HelperSection[]; onChange: (v: HelperSection[]) => void }) {
  return (
    <ul className="rows section-pick">
      {HELPER_SECTIONS.map((s) => {
        const on = value.includes(s.id)
        return (
          <li key={s.id} className="row">
            <Check on={on} label={s.label} onToggle={() => onChange(on ? value.filter((x) => x !== s.id) : [...value, s.id])} />
            <span className="txt">
              {s.label}
              <span className="sub">{s.hint}</span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function RolePicker({ role, onChange }: { role: Role; onChange: (r: Role) => void }) {
  return (
    <div className="role-pick" role="group" aria-label="Access">
      <button aria-pressed={role === 'household'} onClick={() => onChange('household')}>
        <b>🏠 Household</b>
        <span>Partner or co-parent. Sees and edits everything shared.</span>
      </button>
      <button aria-pressed={role === 'helper'} onClick={() => onChange('helper')}>
        <b>🤝 Helper</b>
        <span>Grandparent, sitter, nanny. Sees only what you pick.</span>
      </button>
    </div>
  )
}

function InviteSheet({ onClose }: { onClose: () => void }) {
  const [role, setRole] = useState<Role>('household')
  const [sections, setSections] = useState<HelperSection[]>(['outfits', 'groceries'])
  const [invite, setInvite] = useState<{ code: string; expiresAt: number; key?: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  // For a locked household the part after # carries the keys. Browsers never send it to the server.
  const link = invite ? `${siteOrigin()}/?join=${invite.code}${invite.key ? `#k=${invite.key}` : ''}` : ''

  const make = async () => {
    setErr(null)
    try {
      setInvite(await createInvite(role, sections))
    } catch (e) {
      setErr((e as Error).message)
    }
  }
  const share = async () => {
    const text =
      role === 'helper'
        ? `Here’s an invite to see a few things from our household on The Homestead: ${link}`
        : `Join our household on The Homestead so we share the same lists: ${link}`
    if (await shareSheet({ title: 'The Homestead', text, url: link })) return
    await navigator.clipboard?.writeText(link)
    setCopied(true)
  }

  return (
    <Sheet title={invite ? (role === 'helper' ? 'Helper invite ready' : 'Invite ready') : 'Invite someone'} onClose={onClose}>
      {!invite ? (
        <>
          <RolePicker role={role} onChange={setRole} />
          {role === 'helper' && (
            <>
              <div className="label" style={{ margin: '14px 0 4px' }}>
                What they can see
              </div>
              <SectionPicker value={sections} onChange={setSections} />
              <p className="muted" style={{ fontSize: 13 }}>
                Helpers never see your to-dos, private items, or anyone’s email. You can change this any time.
              </p>
            </>
          )}
          {err && <p className="error">{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} disabled={role === 'helper' && !sections.length} onClick={make}>
            Create invite link
          </button>
        </>
      ) : (
        <>
          <div className="label">{invite.key ? 'Send them this link' : 'Send them this link, or the code'}</div>
          <div className="code">{invite.code}</div>
          <button className="btn block" onClick={share}>
            {copied ? 'Link copied' : 'Share invite link'}
          </button>
          <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
            Works for 7 days. Anyone with the link can join with this access, so send it only to the person you mean.
            {invite.key && ' The link also carries the keys, so they get in right away. With only the code, you’ll need to tap to let them in.'}
          </div>
        </>
      )}
    </Sheet>
  )
}

function MemberSheet({ member, onClose }: { member: Member; onClose: () => void }) {
  const [role, setRole] = useState<Role>(roleOf(member))
  const [sections, setSections] = useState<HelperSection[]>(member.sections ?? [])
  const [busy, setBusy] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setErr(null)
    try {
      await fn()
      onClose()
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Sheet title={member.name} onClose={onClose}>
      <RolePicker role={role} onChange={setRole} />
      {role === 'helper' && (
        <>
          <div className="label" style={{ margin: '14px 0 4px' }}>
            What they can see
          </div>
          <SectionPicker value={sections} onChange={setSections} />
        </>
      )}
      {err && <p className="error">{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy} onClick={() => run(() => updateMember(member.userId, role, sections))}>
        Save
      </button>
      {!confirmRemove ? (
        <button className="textlink" style={{ color: 'var(--muted)', paddingLeft: 0, marginTop: 8 }} onClick={() => setConfirmRemove(true)}>
          Remove from household
        </button>
      ) : (
        <div className="leftover" style={{ marginTop: 12 }}>
          <p style={{ marginTop: 0 }}>
            {member.name} will lose access right away. Their phone clears the household the next time it syncs.
          </p>
          <button className="btn block" disabled={busy} onClick={() => run(() => removeMember(member.userId))}>
            Remove {member.name}
          </button>
        </div>
      )}
    </Sheet>
  )
}

type AuthMode = 'signup' | 'signin' | 'reset'

export function AuthSheet({ onClose, initialMode = 'signup' }: { onClose: () => void; initialMode?: AuthMode }) {
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [name, setName] = useState('')
  const [email, setEmail] = useState(() => (initialMode === 'signin' ? lastEmail() : ''))
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<{ text: string; offerReset?: boolean } | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)

  const [face, setFace] = useState(false)
  useEffect(() => void passkeysHere().then(setFace), [])
  const logInWithFace = async () => {
    setBusy(true)
    setErr(null)
    try {
      await signInWithFace()
      onClose()
    } catch (e) {
      if (wasCancelled(e)) setErr({ text: `That was cancelled, or ${unlockName()} isn’t set up for your account yet. You can log in with your email.` })
      else if ((e as { status?: number }).status === 429) setErr({ text: 'Too many tries. Wait a minute, or log in with your email.' })
      // Our own words, not the login service's: "friendly" would read them as a wrong password.
      else if (e instanceof OtherAnswer || (e as { status?: number }).status) setErr({ text: (e as Error).message })
      else setErr(friendly(e as Error, mode))
    } finally {
      setBusy(false)
    }
  }

  const switchTo = (m: AuthMode) => {
    setMode(m)
    if (m === 'signin' && !email) setEmail(lastEmail())
    setErr(null)
    setInfo(null)
    setSentTo(null)
  }

  const submit = async () => {
    setBusy(true)
    setErr(null)
    setInfo(null)
    try {
      if (mode === 'signup') {
        const { needsConfirmation } = await signUp(name.trim(), email.trim(), password)
        if (needsConfirmation) setInfo('Check your email for a confirmation link, then come back and log in.')
        else onClose()
      } else if (mode === 'signin') {
        await signIn(email.trim(), password)
        onClose()
      } else {
        await requestReset(email.trim())
        setSentTo(email.trim())
      }
    } catch (e) {
      setErr(friendly(e as Error & { status?: number }, mode))
    } finally {
      setBusy(false)
    }
  }

  const title = mode === 'reset' ? 'Reset your password' : 'Your account'

  return (
    <Sheet title={title} onClose={onClose}>
      {mode !== 'reset' && (
        <div className="auth-tabs" role="tablist" aria-label="Log in or create an account">
          <button role="tab" aria-selected={mode === 'signin'} onClick={() => switchTo('signin')}>
            Log in
          </button>
          <button role="tab" aria-selected={mode === 'signup'} onClick={() => switchTo('signup')}>
            Create account
          </button>
        </div>
      )}

      {mode === 'reset' && sentTo ? (
        <div className="reset-sent" role="status">
          <p style={{ marginTop: 0 }}>
            <b>Check your email.</b> If <b>{sentTo}</b> has an account, a reset link is on its way.
          </p>
          <ol>
            <li>Open the email from The Homestead. It can take a minute, and it may land in spam.</li>
            <li>Tap the link in it. The Homestead opens.</li>
            <li>Choose a new password. You’re logged in right after.</li>
          </ol>
          <button className="btn block" onClick={() => switchTo('signin')}>
            Back to log in
          </button>
          <button className="textlink block-link" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Sending…' : 'Didn’t get it? Send again'}
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {mode === 'signin' && face && (
            <>
              <button type="button" className="btn block" disabled={busy} onClick={() => void logInWithFace()}>
                Log in with {unlockName()}
              </button>
              <p className="or">or use your email</p>
            </>
          )}
          {mode === 'reset' && <p style={{ marginTop: 0 }}>Enter the email you log in with. We’ll send a link to choose a new password.</p>}
          {mode === 'signup' && (
            <div className="field">
              <label htmlFor="an">What should your household call you? (optional)</label>
              <input id="an" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" placeholder="e.g. Sam" maxLength={30} />
            </div>
          )}
          <div className="field">
            <label htmlFor="ae">Email</label>
            <input id="ae" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete={mode === 'signup' ? 'email' : 'username'} required />
          </div>
          {mode !== 'reset' && (
            <div className="field">
              <label htmlFor="ap">Password</label>
              <div className="pw">
                <input
                  id="ap"
                  className="input"
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  minLength={8}
                  required
                />
                <button type="button" className="pw-toggle" aria-pressed={show} onClick={() => setShow(!show)}>
                  {show ? 'Hide' : 'Show'}
                </button>
              </div>
              {mode === 'signin' && (
                <button type="button" className="textlink forgot" onClick={() => switchTo('reset')}>
                  Forgot password?
                </button>
              )}
              {mode === 'signup' && <div className="hint">At least 8 characters.</div>}
            </div>
          )}
          {err && (
            <div className="auth-err" role="alert">
              <p className="error">{err.text}</p>
              {err.offerReset && (
                <button type="button" className="btn ghost block" onClick={() => switchTo('reset')}>
                  Reset my password
                </button>
              )}
            </div>
          )}
          {info && <p className="ok">{info}</p>}
          <button className={mode === 'signin' && face ? 'btn ghost block' : 'btn block'} disabled={busy}>
            {busy ? 'One moment…' : mode === 'signup' ? 'Create account' : mode === 'signin' ? 'Log in' : 'Email me a reset link'}
          </button>
          {mode === 'reset' && (
            <button type="button" className="textlink block-link" onClick={() => switchTo('signin')}>
              ‹ Back to log in
            </button>
          )}
        </form>
      )}
      <p className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
        Anything already on this phone comes with you into your account. We use your email only to log you in and reset your
        password.
      </p>
    </Sheet>
  )
}

function friendly(e: Error & { status?: number }, mode: AuthMode): { text: string; offerReset?: boolean } {
  const msg = e.message || ''
  if (e.status === 429 || /too many|rate limit/i.test(msg))
    return mode === 'reset'
      ? { text: 'Too many reset emails for now. Wait a few minutes, then check your inbox and spam before sending another.' }
      : { text: 'Too many tries for now, so logging in is paused for a few minutes. Resetting your password is the quickest way back in.', offerReset: true }
  if (mode === 'signin' && /invalid.*(grant|login|credentials)|password|no user/i.test(msg))
    return { text: 'That email and password don’t match. Check for typos, or reset your password.', offerReset: true }
  if (/already/i.test(msg)) return { text: 'There’s already an account with that email. Tap Log in above.' }
  if (/confirm/i.test(msg)) return { text: 'Please confirm your email first. Check your inbox for the link.' }
  if (/failed to fetch|network/i.test(msg)) return { text: 'Can’t reach the internet right now. Your lists are still safe on this phone.' }
  return { text: msg }
}
