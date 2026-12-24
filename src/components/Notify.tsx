import { useMemo, useState } from 'react'
import { defaultPrefs, NOTIFY_TYPES, summarize, type ActivityEntry, type ActivityKind } from '../shared/activity'
import type { Base, CollectionName, Grocery, Todo } from '../shared/model'
import { useStore } from '../lib/store'
import { useAuth } from '../lib/sync'
import { disablePush, enablePush, pushSupport, setPref, usePush } from '../lib/push'
import { Switch, todayStr } from './ui'
import { isNative } from '../lib/native'

// "Since you last looked" on Today, and the notification settings in Household.

const SEEN = 'homestead:seenAt'
const PUSH_SNOOZE = 'homestead:pushSnooze'

const read = (k: string) => {
  try {
    return Number(localStorage.getItem(k)) || 0
  } catch {
    return 0
  }
}
const write = (k: string, v: number) => {
  try {
    localStorage.setItem(k, String(v))
  } catch {
    /* ignore */
  }
}

// Whatever was on screen when the app was put away counts as seen.
if (typeof document !== 'undefined') {
  if (!read(SEEN)) write(SEEN, Date.now())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') write(SEEN, Date.now())
  })
}

const EMOJI: Record<string, string> = { groceries: '🛒', todos: '✅', meals: '🍽️', events: '📅', notes: '📝' }

const WATCHED: CollectionName[] = ['groceries', 'todos', 'plan', 'events', 'notes']

function kindOf(c: CollectionName, item: Base, since: number): ActivityKind | null {
  if (c === 'groceries') {
    const g = item as Grocery
    if (g.stocked) return null
    return g.checked ? 'got' : 'added'
  }
  if (c === 'todos') {
    const t = item as Todo
    return t.done || (t.doneAt ?? 0) > since ? 'done' : 'added'
  }
  return c === 'plan' ? 'planned' : 'added'
}

/** Changes other people made since this phone last had the app open. */
function useRecentChanges(since: number) {
  const { user } = useAuth()
  const s = useStore((x) => x)
  return useMemo(() => {
    const me = s.family?.members.find((m) => m.userId === user?.id)
    if (!me || (s.family?.members.length ?? 0) < 2) return null
    const entries: ActivityEntry[] = []
    for (const c of WATCHED) {
      for (const item of Object.values(s[c] as Record<string, Base>)) {
        if (item.deleted || !item.by || item.by === me.userId || item.updatedAt <= since) continue
        const kind = kindOf(c, item, since)
        if (kind) entries.push({ c, id: item.id, kind, by: item.by, at: item.updatedAt })
      }
    }
    entries.sort((a, b) => a.at - b.at)
    return summarize(entries, { ...s, members: s.family!.members }, me, defaultPrefs(), todayStr())
  }, [s, user, since])
}

export function ChangesCard() {
  const [since, setSince] = useState(() => read(SEEN))
  const summary = useRecentChanges(since)
  const push = usePush(!!summary)
  const support = pushSupport()
  const [asked, setAsked] = useState(false)
  if (!summary) return null

  const dismiss = () => {
    write(SEEN, Date.now())
    setSince(Date.now())
  }
  const snoozed = read(PUSH_SNOOZE) > Date.now()
  const offer = push.loaded && !push.on && !snoozed && !asked && (support === 'ok' || support === 'install-first')
  const who = summary.by.length === 1 ? summary.who : 'someone'

  return (
    <section className="card changes" aria-label="Since you last looked">
      <div className="card-head">
        <h2>Since you last looked</h2>
        <button className="link" onClick={dismiss}>
          Got it
        </button>
      </div>
      <p className="muted" style={{ margin: '0 0 6px' }}>
        From {summary.who}
      </p>
      <ul className="change-list">
        {summary.lines.map((l) => (
          <li key={l.text}>
            <span aria-hidden>{EMOJI[l.type]}</span> {l.text}
          </li>
        ))}
      </ul>
      {offer && (
        <div className="push-offer">
          {support === 'install-first' ? (
            <p className="muted" style={{ margin: 0 }}>
              Want a heads-up on your phone next time? On iPhone, add The Homestead to your Home Screen first (Share, then Add to Home Screen).
            </p>
          ) : (
            <>
              <p style={{ margin: 0 }}>Want a heads-up when {who} changes something?</p>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button
                  className="btn ghost"
                  onClick={() => {
                    write(PUSH_SNOOZE, Date.now() + 14 * 864e5)
                    setAsked(true)
                  }}
                >
                  Not now
                </button>
                <button className="btn block" disabled={push.busy} onClick={() => void enablePush().then((ok) => ok && setAsked(true))}>
                  Turn on notifications
                </button>
              </div>
              {push.error && push.error !== 'blocked' && <p className="error">{push.error}</p>}
            </>
          )}
        </div>
      )}
    </section>
  )
}

export function NotificationsCard() {
  const family = useStore((s) => s.family)
  const push = usePush(!!family)
  // On your own there's nobody else's changes to hear about, only your reminders.
  const alone = (family?.members.length ?? 0) < 2
  const support = pushSupport()
  if (!family) return null

  return (
    <section className="card">
      <div className="card-head">
        <h2>Notifications</h2>
      </div>
      {support === 'install-first' && (
        <p className="muted" style={{ marginTop: 0 }}>
          On iPhone and iPad, notifications work once The Homestead is on your Home Screen. In Safari, tap Share, then Add to Home Screen, and open it from there.
        </p>
      )}
      {support === 'unsupported' && (
        <p className="muted" style={{ marginTop: 0 }}>
          {isNative()
            ? 'Notifications in the app are coming soon. “Since you last looked” on Today catches you up meanwhile.'
            : 'This browser can’t show notifications. “Since you last looked” on Today will still catch you up.'}
        </p>
      )}
      {(support === 'blocked' || push.error === 'blocked') && (
        <p className="muted" style={{ marginTop: 0 }}>
          Notifications are blocked for this app. You can allow them in your phone’s settings, then come back here.
        </p>
      )}
      {support === 'ok' && !push.on && push.error !== 'blocked' && (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            {alone
              ? 'Get a notification when a to-do you set a reminder on is due.'
              : 'Get your to-do reminders, and a heads-up when someone else adds to the list, plans dinner or adds something coming up. Quick bursts of edits come as one.'}
          </p>
          <button className="btn block" disabled={push.busy || !push.loaded} onClick={() => void enablePush()}>
            Turn on for this phone
          </button>
        </>
      )}
      {push.on && (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            {alone ? 'On for this phone. You’ll get the reminders you set on to-dos.' : 'On for this phone. You’ll get your to-do reminders. Also tell me about:'}
          </p>
          {!alone && NOTIFY_TYPES.map((t) => (
            <div className="setting-row" key={t.id}>
              <span className="txt">
                <b>{t.label}</b>
                <span className="sub">{t.hint}</span>
              </span>
              <Switch on={push.prefs[t.id]} onChange={(v) => void setPref({ [t.id]: v })} label={t.label} />
            </div>
          ))}
          <button className="textlink" style={{ paddingLeft: 0, marginTop: 6, color: 'var(--muted)' }} disabled={push.busy} onClick={() => void disablePush()}>
            Turn off for this phone
          </button>
        </>
      )}
      {push.error && push.error !== 'blocked' && <p className="error">{push.error}</p>}
    </section>
  )
}
