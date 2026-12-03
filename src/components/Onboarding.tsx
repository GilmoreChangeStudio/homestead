import { useState } from 'react'
import { store, useStore } from '../lib/store'
import { PlacePicker } from './Pickers'
import { PENDING_JOIN } from './Household'
import { PrivacySheet } from './Privacy'

// First run asks for one thing, a town for the forecast, and even that is
// skippable. Kids are added later, from the Today screen, only if wanted.

export function Onboarding({ onSignIn }: { onSignIn: () => void }) {
  const [step, setStep] = useState(0)
  const [privacy, setPrivacy] = useState(false)
  const settings = useStore((s) => s.settings)
  const invited = !!sessionStorage.getItem(PENDING_JOIN)
  const finish = () => store.set({ onboarded: true })

  return (
    <main className="onboard">
      {step === 0 && (
        <>
          <div className="grow">
            <PreviewCard />
            <h1>Your household’s morning, at a glance.</h1>
            <p className="lead">Weather, what to wear, to-dos and groceries on one calm screen.</p>
            <ul className="promises">
              <li>
                <span aria-hidden>🔒</span>
                <span>
                  <b>No account needed.</b> Everything stays on this phone until you choose to share it.
                </span>
              </li>
              <li>
                <span aria-hidden>🙈</span>
                <span>
                  <b>Nothing about your kids to start.</b> Later, an age range is all we need. No names, birthdays or photos.
                </span>
              </li>
              <li>
                <span aria-hidden>🚫</span>
                <span>
                  <b>No ads, no tracking.</b> Your information is never sold.
                </span>
              </li>
            </ul>
          </div>
          <div className="foot">
            <button className="btn block" onClick={() => setStep(1)}>
              {invited ? 'Join your household' : 'Take a look'}
            </button>
            <div className="foot-links">
              <button className="textlink" onClick={onSignIn}>
                I have an account
              </button>
              <button className="textlink" onClick={() => setPrivacy(true)}>
                What we keep and why
              </button>
            </div>
          </div>
        </>
      )}

      {step === 1 && (
        <>
          <div className="grow">
            <button className="textlink back" onClick={() => setStep(0)}>
              ‹ Back
            </button>
            <h1>Where’s home?</h1>
            <p className="lead">Just so we can show your forecast. A town or zip code is plenty.</p>
            <PlacePicker value={settings.place} onPick={(p) => store.updateSettings({ place: p })} />
          </div>
          <div className="foot">
            <button className="btn block" disabled={!settings.place} onClick={finish}>
              Show me today
            </button>
            <button className="textlink" onClick={finish}>
              Skip, I’ll add it later
            </button>
          </div>
        </>
      )}
      {privacy && <PrivacySheet onClose={() => setPrivacy(false)} />}
    </main>
  )
}

/** A small, static taste of the Today screen, so people see the payoff first. */
function PreviewCard() {
  return (
    <div className="preview" aria-hidden>
      <div className="preview-top">
        <span className="preview-temp">☀️ 41°</span>
        <span className="preview-meta">High 56° · rain at 3 PM</span>
      </div>
      <div className="preview-line">☔ Rain around pickup. Umbrellas by the door.</div>
      <div className="chips" style={{ marginTop: 10 }}>
        <span className="chip">🧥 Warm jacket</span>
        <span className="chip">👖 Long pants</span>
        <span className="chip">☔ Rain boots</span>
      </div>
    </div>
  )
}
