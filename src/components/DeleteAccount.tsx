import { useState } from 'react'
import { deleteAccount } from '../lib/sync'
import { Sheet } from './ui'

// Anyone with an account can delete it, wherever they've got to: in a
// household, not in one yet, or still on the key screens. Apple asks for this.

export function DeleteAccountButton({ disabled }: { disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="textlink" style={{ color: 'var(--muted)', paddingLeft: 0, fontSize: 14 }} disabled={disabled} onClick={() => setOpen(true)}>
        Delete my account
      </button>
      {open && <DeleteAccountSheet onClose={() => setOpen(false)} />}
    </>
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
