import { PageHead } from './PageHead'
import type { Go } from './Today'
import { useMemo, useState } from 'react'
import { live, store, uid, useStore } from '../lib/store'
import type { Note } from '../shared/model'
import { useAccess } from '../lib/access'
import { PrivateSwitch } from './Lists'
import { Icon, Lock, Sheet, Switch, timeAgo } from './ui'

export function Notes({ go }: { go: Go }) {
  const map = useStore((s) => s.notes)
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Note | null>(null)
  const access = useAccess()

  const notes = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return live(map)
      .filter((n) => !needle || n.text.toLowerCase().includes(needle))
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAt - a.createdAt)
  }, [map, q])

  const add = () => {
    const t = text.trim()
    if (!t) return
    store.upsert('notes', { id: uid(), updatedAt: 0, text: t, createdAt: Date.now(), forHelpers: access.helper || undefined })
    setText('')
  }

  return (
    <div className="page">
      <PageHead title="Notes" go={go} />
      <section className="card">
        <textarea
          className="input"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Jot it down before you forget…"
          aria-label="New note"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add()
          }}
        />
        <button className="btn block" style={{ marginTop: 10 }} disabled={!text.trim()} onClick={add}>
          Save note
        </button>
      </section>
      {live(map).length > 4 && (
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes" aria-label="Search notes" />
      )}
      {notes.length === 0 ? (
        <div className="empty" style={{ padding: '0 4px' }}>
          {q ? 'No notes match.' : 'Shoe sizes, the plumber’s number, what the teacher said at pickup. It all goes here.'}
        </div>
      ) : (
        <div className="notes">
          {notes.map((n) => (
            <div key={n.id} className={`note${n.pinned ? ' pinned' : ''}`}>
              <div onClick={() => setEditing(n)} style={{ cursor: 'pointer' }}>
                {n.text}
              </div>
              <span className="when">
                {n.ownerOnly && <Lock />}
                {n.forHelpers && !access.helper && <span className="shared-tag">Helpers see this</span>}
                {timeAgo(n.createdAt)}
              </span>
              <div className="actions">
                <button aria-label={n.pinned ? 'Unpin' : 'Pin'} onClick={() => store.update('notes', n.id, { pinned: !n.pinned })}>
                  <Icon.pin on={n.pinned} />
                </button>
                <button aria-label="Delete note" onClick={() => store.remove('notes', n.id)}>
                  <Icon.trash />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <EditNote note={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function EditNote({ note, onClose }: { note: Note; onClose: () => void }) {
  const [text, setText] = useState(note.text)
  const access = useAccess()
  const [mine, setMine] = useState(!!note.ownerOnly)
  const [helpers, setHelpers] = useState(!!note.forHelpers)
  return (
    <Sheet title="Edit note" onClose={onClose}>
      <textarea className="input" rows={6} value={text} onChange={(e) => setText(e.target.value)} aria-label="Note" autoFocus />
      {access.inFamily && !access.helper && (
        <div style={{ marginTop: 10 }}>
          <PrivateSwitch
            on={mine}
            onChange={(v) => {
              setMine(v)
              if (v) setHelpers(false)
            }}
            what="note"
          />
          {access.hasHelpers && !mine && (
            <div className="toggle" style={{ marginBottom: 4 }}>
              <div>
                <b>Share with helpers</b>
                <div className="muted" style={{ fontSize: 14 }}>
                  Grandparents and sitters who can see notes will see this one.
                </div>
              </div>
              <Switch on={helpers} onChange={setHelpers} label="Share with helpers" />
            </div>
          )}
        </div>
      )}
      <button
        className="btn block"
        style={{ marginTop: 10 }}
        onClick={() => {
          if (text.trim())
            store.update('notes', note.id, {
              text: text.trim(),
              ...(access.inFamily && !access.helper ? { ownerOnly: mine ? access.userId : undefined, forHelpers: helpers || undefined } : {}),
            })
          onClose()
        }}
      >
        Save
      </button>
    </Sheet>
  )
}
