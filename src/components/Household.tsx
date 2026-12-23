import { useEffect, useMemo, useState } from 'react'
import { live, store, uid, useStore } from '../lib/store'
import {
  createFamily,
  deleteAccount,
  createInvite,
  joinFamily,
  leaveFamily,
  requestReset,
  signInWithFace,
  signIn,
  signOut,
  signUp,
  syncNow,
  removeMember,
  renameHousehold,
  updateMember,
  useAuth,
  useMyName,
} from '../lib/sync'
import { useAccess } from '../lib/access'
import { passkeysHere, unlockName, wasCancelled } from '../lib/passkey'
import { lastEmail } from '../lib/session'
import { roleOf } from '../shared/access'
import { HELPER_SECTIONS, type HelperSection, type Member, type Role } from '../shared/model'
import type { Kid } from '../shared/model'
import { AGE_LABELS, KidEditor, PlacePicker } from './Pickers'
import { PrivacySheet } from './Privacy'
import { NotificationsCard } from './Notify'
import { scheduleOf } from '../lib/day'
import { setLook, useLook, type Look } from '../lib/night'
import type { Schedule } from '../shared/model'
import { Check, Switch } from './ui'
import { Sheet } from './ui'
import { LockCard, LostPhoneSheet, memberKeyNote, WaysBackCard } from './Keys'
import { isNative, shareSheet, siteOrigin } from '../lib/native'

export const PENDING_JOIN = 'hs:join'

export function Household({ focus }: { focus?: string }) {
  const settings = useStore((s) => s.settings)
  const kidsMap = useStore((s) => s.kids)
  const kids = useMemo(() => live(kidsMap).sort((a, b) => a.name.localeCompare(b.name)), [kidsMap])
  const [editing, setEditing] = useState<Kid | 'new' | null>(focus === 'kids' && kids.length === 0 ? 'new' : null)
  const [placeOpen, setPlaceOpen] = useState(focus === 'place')
  const [privacy, setPrivacy] = useState(false)
  const access = useAccess()

  return (
    <div className="page">
      <h1 className="page-title">Household</h1>

      <Sharing />
      <NotificationsCard />
      <WaysBackCard />

      {access.outfits && (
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
      )}

      {access.manage && <SchoolDays schedule={settings.schedule} />}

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

      <LightAndDark />

      <div style={{ textAlign: 'center', margin: '4px 0 24px' }}>
        <button className="textlink" onClick={() => setPrivacy(true)}>
          🔒 What we keep and why
        </button>
        <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
          Weather by Open-Meteo.com. Alerts by the National Weather Service (US only).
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
      <SignOutButton />
    </section>
  )
}

/** Saves before signing out, and warns if some edits couldn't be saved. */
function SignOutButton() {
  const [busy, setBusy] = useState(false)
  const [unsaved, setUnsaved] = useState(0)
  const go = async (force = false) => {
    setBusy(true)
    const r = await signOut({ force }).catch(() => ({ unsaved: 0 }))
    setBusy(false)
    setUnsaved(r.unsaved)
  }
  const n = unsaved === 1 ? '1 change' : `${unsaved} changes`
  return (
    <>
      <button className="textlink" style={{ paddingLeft: 0 }} disabled={busy} onClick={() => void go()}>
        {busy ? 'Saving…' : 'Sign out'}
      </button>
      {unsaved > 0 && (
        <Sheet title="Not saved yet" onClose={() => setUnsaved(0)}>
          <p>
            {n} on this device {unsaved === 1 ? 'hasn’t' : 'haven’t'} reached your household yet. You may be offline. Signing out
            clears this device, so {unsaved === 1 ? 'it' : 'they'} would be lost.
          </p>
          <button className="btn block" disabled={busy} onClick={() => void go()}>
            {busy ? 'Saving…' : 'Try again'}
          </button>
          <button className="btn ghost block" style={{ marginTop: 10 }} disabled={busy} onClick={() => void go(true)}>
            Sign out anyway
          </button>
        </Sheet>
      )}
    </>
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
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [lostPhone, setLostPhone] = useState(false)

  const sorted = [...family.members].sort((a, b) => Number(roleOf(a) === 'helper') - Number(roleOf(b) === 'helper') || a.joinedAt - b.joinedAt)

  return (
    <>
    <LockCard canManage={access.manage} />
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
        <SignOutButton />
        <button className="textlink" style={{ color: 'var(--muted)' }} onClick={() => setConfirmLeave(true)}>
          Leave household
        </button>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <button className="textlink" style={{ color: 'var(--muted)', paddingLeft: 0, fontSize: 14 }} onClick={() => setConfirmDelete(true)}>
          Delete my account
        </button>
        {family.encrypted && (
          <button className="textlink" style={{ color: 'var(--muted)', fontSize: 14 }} onClick={() => setLostPhone(true)}>
            Lost a phone?
          </button>
        )}
      </div>
      {isNative() && (
        <p className="muted" style={{ fontSize: 13, margin: '10px 0 0' }}>
          You’re in the Homestead app, not the website.
        </p>
      )}
      {lostPhone && <LostPhoneSheet onClose={() => setLostPhone(false)} />}
      {inviting && <InviteSheet onClose={() => setInviting(false)} />}
      {renaming && <RenameSheet onClose={() => setRenaming(false)} />}
      {managing && <MemberSheet member={managing} onClose={() => setManaging(null)} />}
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
    </>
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
