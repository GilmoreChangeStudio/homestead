import type { Todo } from '../shared/model'
import { useAccess } from '../lib/access'
import { useAssignees } from '../lib/people'
import { enablePush, pushSupport, usePush } from '../lib/push'
import { remindTimes, remindWho } from '../lib/remind'
import { isNative } from '../lib/native'
import { Switch, todayStr } from './ui'

// Setting a reminder on a to-do: a time, who gets it, and whether this phone can.

type For = Pick<Todo, 'due' | 'repeat' | 'assignee' | 'ownerOnly'>

/** The next full hour for something due today, else 9 in the morning. */
export function defaultRemindAt(due: string, now = new Date()): string {
  if (due !== todayStr()) return '09:00'
  return now.getHours() < 23 ? `${String(now.getHours() + 1).padStart(2, '0')}:00` : '23:59'
}

/** The on/off row, with the time under it once it's on. */
export function RemindSwitch({ value, onChange, todo }: { value?: string; onChange: (v?: string) => void; todo: For }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div className="toggle">
        <div>
          <b>⏰ Reminder</b>
          <div className="muted" style={{ fontSize: 14 }}>
            A notification on the phone, even when the app is closed.
          </div>
        </div>
        <Switch on={!!value} label="Reminder" onChange={(on) => onChange(on ? defaultRemindAt(todo.due!) : undefined)} />
      </div>
      {value && <RemindDetails value={value} onChange={onChange} todo={todo} />}
    </div>
  )
}

export function RemindDetails({ value, onChange, todo }: { value: string; onChange: (v: string) => void; todo: For }) {
  const access = useAccess()
  const people = useAssignees()
  const push = usePush(access.inFamily)
  const support = pushSupport()
  const to = remindWho(todo)
  const person = people.find((p) => p.id === to)
  const grownUps = people.filter((p) => !p.id.startsWith('kid:'))
  const forMe = !person || person.me
  const passed = !remindTimes({ ...todo, id: '', updatedAt: 0, title: '', done: false, remindAt: value }).length

  return (
    <div className="remind">
      <input className="input" type="time" aria-label="Remind at" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
      {!access.inFamily ? (
        <p className="muted hint">Reminders need an account, so they can reach your phone while the app is closed. Set up sharing in Household first. It works for just you, too.</p>
      ) : (
        <>
          {passed ? (
            <p className="hint late">That time has already gone by. Pick a later one.</p>
          ) : (
            grownUps.length > 1 && <p className="muted hint">{person ? (person.me ? 'Goes to you.' : `Goes to ${person.name}.`) : `Goes to every grown-up here: ${grownUps.map((p) => (p.me ? 'you' : p.name)).join(' and ')}.`}</p>
          )}
          {forMe && push.loaded && !push.on && (
            support === 'ok' && push.error !== 'blocked' ? (
              <>
                <p className="hint">Notifications are off on this phone, so it won’t show here yet.</p>
                <button type="button" className="btn ghost" disabled={push.busy} onClick={() => void enablePush()}>
                  Turn on notifications
                </button>
                {push.error && <p className="error">{push.error}</p>}
              </>
            ) : (
              <p className="hint">
                {support === 'install-first'
                  ? 'To get it on this iPhone, add The Homestead to your Home Screen first (Share, then Add to Home Screen).'
                  : support === 'unsupported'
                    ? isNative()
                      ? 'Notifications aren’t available in this app yet.'
                      : 'This browser can’t show notifications, so it won’t show here.'
                    : 'Notifications are blocked for this app. Allow them in your phone’s settings to get it here.'}
              </p>
            )
          )}
        </>
      )}
    </div>
  )
}
