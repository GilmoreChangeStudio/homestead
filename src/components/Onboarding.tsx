import { useEffect, useState } from 'react'
import { store, useStore } from '../lib/store'
import { PlacePicker } from './Pickers'
import { AuthSheet, PENDING_JOIN } from './Household'
import { useAuth } from '../lib/sync'
import { PrivacySheet } from './Privacy'
import { GetApp } from './GetApp'
import { appOffer } from '../lib/getApp'

// First run asks for one thing, a town for the forecast, and even that is
// skippable. Kids are added later, from the Today screen, only if wanted.

export function Onboarding({ onSignIn }: { onSignIn: () => void }) {
  const [step, setStep] = useState(0)
  const [privacy, setPrivacy] = useState(false)
  const settings = useStore((s) => s.settings)
  const invited = !!sessionStorage.getItem(PENDING_JOIN)
  // Not for someone with an invite: a trip to the App Store would lose the link's keys.
  const app = invited ? null : appOffer()
  const finish = () => store.set({ onboarded: true })
  const { user, available } = useAuth()
  const [loggingIn, setLoggingIn] = useState(false)
  // Signed in from the welcome screen: straight into the app.
  useEffect(() => {
    if (user) onSignIn()
  }, [user, onSignIn])

  return (
    <main className="onboard">
      {step === 0 && (
        <>
          <div className="grow">
            {available && (
              <div className="onboard-top">
                <span className="muted">Been here before?</span>
                <button className="hero-login" onClick={() => setLoggingIn(true)}>
                  Log in
                </button>
              </div>
            )}
            <PreviewCard />
            <h1>Your household’s morning, at a glance.</h1>
            <p className="lead">Weather, what to wear, to-dos and groceries on one calm screen.</p>
            {app && <GetApp on={app} note="It’s free. You can also keep going right here in your browser." />}
            <ul className="promises">
              <li>
                <span aria-hidden>🔒</span>
                <span>
                  <b>Try it before you sign up.</b> Everything stays on this phone. To share lists with your household, you’ll make a free account.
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
            {available && (
              <button className="btn ghost block login-btn" onClick={() => setLoggingIn(true)}>
                I have an account, log in
              </button>
            )}
            <div className="foot-links">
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
      {loggingIn && <AuthSheet initialMode="signin" onClose={() => setLoggingIn(false)} />}
      {privacy && <PrivacySheet onClose={() => setPrivacy(false)} />}
    </main>
  )
}

/** A small, static taste of the Today screen, so people see the payoff first. */
function PreviewCard() {
  return (
    <div className="preview" aria-hidden>
      <div className="preview-top">
        <span className="preview-temp">7:15<small>AM</small></span>
        <span className="preview-meta">
          <b>45 min</b>to drop-off
        </span>
      </div>
      <div className="preview-line">
        Rain around pickup. <span className="mk">Umbrellas by the door.</span>
      </div>
      <div className="preview-wear">
        <b>Mia: cool and damp</b> Warm jacket, long pants, rain boots
      </div>
    </div>
  )
}
