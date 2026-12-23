import { useAssignee, useAssignees } from '../lib/people'

/** A small "For Kelli" tag on a to-do. Says nothing once that person or kid is gone. */
export function AssigneeTag({ id }: { id?: string }) {
  const who = useAssignee(id)
  if (!who) return null
  return (
    <span className={`who-tag${who.me ? ' mine' : ''}`} style={who.color ? { ['--kid' as string]: who.color } : undefined}>
      {who.color ? <i className="who-dot" aria-hidden /> : '👤 '}
      {who.me ? 'You' : who.name}
    </span>
  )
}

/** "Who's it for?" Pills for each grown-up and kid, plus Anyone. */
export function AssigneePicker({ value, onChange, title = 'Who’s it for?' }: { value?: string; onChange: (v?: string) => void; title?: string }) {
  const people = useAssignees()
  if (people.length < 2) return null
  return (
    <div style={{ marginBottom: 16 }}>
      {title && (
        <div className="label" style={{ marginBottom: 6 }}>
          {title}
        </div>
      )}
      <div className="pills" role="group" aria-label="Who it's for">
        <button aria-pressed={!value} onClick={() => onChange(undefined)}>
          Anyone
        </button>
        {people.map((p) => (
          <button key={p.id} aria-pressed={value === p.id} onClick={() => onChange(value === p.id ? undefined : p.id)}>
            {p.color && <i className="who-dot" style={{ ['--kid' as string]: p.color }} aria-hidden />}
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}
