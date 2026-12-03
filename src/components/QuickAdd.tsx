import { useState } from 'react'
import { guessAisle } from '../lib/aisles'
import { store, uid } from '../lib/store'
import { Sheet, todayStr } from './ui'

type Kind = 'todo' | 'grocery' | 'note'

export function QuickAdd({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<Kind>('todo')
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<string | null>(null)

  const save = () => {
    const t = text.trim()
    if (!t) return
    if (kind === 'todo') store.upsert('todos', { id: uid(), updatedAt: 0, title: t, done: false, due: todayStr() })
    if (kind === 'grocery')
      for (const name of t.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))
        store.upsert('groceries', { id: uid(), updatedAt: 0, name, aisle: guessAisle(name), checked: false })
    if (kind === 'note') store.upsert('notes', { id: uid(), updatedAt: 0, text: t, createdAt: Date.now() })
    setText('')
    setSaved(kind === 'todo' ? 'Added to today' : kind === 'grocery' ? 'On the grocery list' : 'Note saved')
  }

  return (
    <Sheet title="Quick add" onClose={onClose}>
      <div className="kinds" role="group" aria-label="Type">
        <button aria-pressed={kind === 'todo'} onClick={() => setKind('todo')}>
          ✅ To-do
        </button>
        <button aria-pressed={kind === 'grocery'} onClick={() => setKind('grocery')}>
          🛒 Grocery
        </button>
        <button aria-pressed={kind === 'note'} onClick={() => setKind('note')}>
          📝 Note
        </button>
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
