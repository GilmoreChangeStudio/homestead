import { useMemo, useState } from 'react'
import { live, store, uid, useStore } from '../lib/store'
import { AGE_LABELS, KidEditor, PlacePicker } from './Pickers'
import { PENDING_JOIN } from './Household'

export function Onboarding({ onSignIn }: { onSignIn: () => void }) {
  const [step, setStep] = useState(0)
  const settings = useStore((s) => s.settings)
  const kidsMap = useStore((s) => s.kids)
  const kids = useMemo(() => live(kidsMap), [kidsMap])
  const [adding, setAdding] = useState(false)
  const invited = !!sessionStorage.getItem(PENDING_JOIN)

  const finish = () => store.set({ onboarded: true })

  return (
    <main className="onboard">
      <div className="dots" aria-hidden>
        {[0, 1, 2].map((i) => (
          <i key={i} className={i <= step ? 'on' : ''} />
        ))}
      </div>

      {step === 0 && (
        <>
          <div className="grow">
            <div className="welcome-art" aria-hidden>
              🌤️🏡
            </div>
            <h1>Your household’s morning, at a glance.</h1>
            <p className="lead">
              What the kids should wear for today’s weather, the day’s to-dos, the grocery list and quick notes. All on one screen, shared with whoever runs the house with you.
            </p>
          </div>
          <div className="foot">
            <button className="btn block" onClick={() => setStep(1)}>
              {invited ? 'Get started' : 'Set up in 1 minute'}
            </button>
            <button className="textlink" onClick={onSignIn}>
              {invited ? 'I already have an account' : 'I have an account'}
            </button>
          </div>
        </>
      )}

      {step === 1 && (
        <>
          <div className="grow">
            <h1>Where’s home?</h1>
            <p className="lead">We use it for your forecast. Nothing more.</p>
            <PlacePicker value={settings.place} onPick={(p) => store.updateSettings({ place: p })} />
          </div>
          <div className="foot">
            <button className="btn block" disabled={!settings.place} onClick={() => setStep(2)}>
              Next
            </button>
            <button className="textlink" onClick={() => setStep(2)}>
              Skip for now
            </button>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <div className="grow">
            <h1>Who are we dressing?</h1>
            <p className="lead">Each kid gets their own outfit pick every morning. A first name or nickname is plenty.</p>
            {kids.length > 0 && (
              <ul className="rows card" style={{ padding: '4px 16px', marginBottom: 14 }}>
                {kids.map((k) => (
                  <li key={k.id} className="row">
                    <span className="avatar" style={{ background: k.color }} aria-hidden>
                      {k.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="txt">
                      <b>{k.name}</b>
                      <span className="sub">{AGE_LABELS[k.ageGroup]}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {adding || kids.length === 0 ? (
              <div className="card">
                <KidEditor
                  key={kids.length}
                  index={kids.length}
                  onSave={(k) => {
                    store.upsert('kids', { ...k, id: uid(), updatedAt: 0 })
                    setAdding(false)
                  }}
                />
              </div>
            ) : (
              <button className="btn ghost block" onClick={() => setAdding(true)}>
                + Add another
              </button>
            )}
          </div>
          <div className="foot">
            <button className="btn block" onClick={finish} disabled={adding}>
              {kids.length ? 'Show me today' : 'Skip, no kids to dress'}
            </button>
          </div>
        </>
      )}
    </main>
  )
}
