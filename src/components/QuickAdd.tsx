import { useState } from 'react'
import { store, uid } from '../lib/store'
import { addGrocery } from '../lib/groceries'
import { useAccess } from '../lib/access'
import { Sheet, todayStr } from './ui'

export type Kind = 'todo' | 'grocery' | 'note'

export function QuickAdd({ onClose, initial = 'todo' }: { onClose: () => void; initial?: Kind }) {
  const access = useAccess()
  const allowed = (k: Kind) => (k === 'todo' ? access.todos : k === 'grocery' ? access.groceries : access.notes)
  const [picked, setKind] = useState<Kind>(initial)
  const kind: Kind = allowed(picked) ? picked : (['todo', 'grocery', 'note'] as Kind[]).find(allowed) ?? 'note'
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<string | null>(null)

  const save = () => {
    const t = text.trim()
    if (!t) return
    if (kind === 'todo') store.upsert('todos', { id: uid(), updatedAt: 0, title: t, done: false, due: todayStr() })
    if (kind === 'grocery')
      for (const name of t.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))
        addGrocery(name)
    if (kind === 'note') store.upsert('notes', { id: uid(), updatedAt: 0, text: t, createdAt: Date.now(), forHelpers: access.helper || undefined })
    setText('')
    setSaved(kind === 'todo' ? 'Added to today' : kind === 'grocery' ? 'On the grocery list' : 'Note saved')
  }

  return (
    <Sheet title="Quick add" onClose={onClose}>
      <div className="kinds" role="group" aria-label="Type">
        {access.todos && (
          <button aria-pressed={kind === 'todo'} onClick={() => setKind('todo')}>
            ✅ To-do
          </button>
        )}
        {access.groceries && (
          <button aria-pressed={kind === 'grocery'} onClick={() => setKind('grocery')}>
            🛒 Grocery
          </button>
        )}
        {access.notes && (
          <button aria-pressed={kind === 'note'} onClick={() => setKind('note')}>
            📝 Note
          </button>
        )}
      </div>
      <textarea
        className="input"
        rows={kind === 'note' ? 4 : 2}
        value={text}
        autoFocus
        onChange={(e) => {
          setText(e.target.value)
          setSaved(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && kind !== 'note') {
            e.preventDefault()
            save()
          }
        }}
        placeholder={kind === 'todo' ? 'Call the dentist' : kind === 'grocery' ? 'Milk, bananas, diapers' : 'Anything you want to remember'}
        aria-label="What to add"
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
        {saved && <span className="ok">✓ {saved}</span>}
        <button className="btn" style={{ marginLeft: 'auto' }} disabled={!text.trim()} onClick={save}>
          Add
        </button>
      </div>
    </Sheet>
  )
}
