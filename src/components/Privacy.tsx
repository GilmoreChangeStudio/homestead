import { Sheet } from './ui'

export function PrivacySheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="What we keep and why" onClose={onClose}>
      <div className="privacy">
        <h4>Before you share</h4>
        <p>Your lists, notes and anything you add about your kids are saved on this phone only. Nothing goes to us.</p>

        <h4>Your town</h4>
        <p>
          We send your town (or a rough location, accurate to about a kilometer) to our weather provider, Open-Meteo, to get your
          forecast. Nothing else goes with it.
        </p>

        <h4>Your kids</h4>
        <p>
          Only what you choose: a nickname or a label like “Kid 1”, an age range and whether they run cold. That’s all the outfit
          picks need. We never ask for real names, birthdays, schools or photos.
        </p>

        <h4>If you share with your household</h4>
        <p>
          Sharing needs an account, which is an email, a password and the name you want others to see. Your household’s lists are
          then stored on our servers so everyone sees the same thing. Only people you invite can see them.
        </p>

        <h4>Locked, even from us</h4>
        <p>
          Your lists, notes, kids, settings and names are locked on your phone before they’re sent, with keys only your household’s
          phones hold. We store them but can’t read them. We can still see emails, who’s in the household, and when things change.
        </p>
        <p>
          Keep your recovery code somewhere safe. We don’t have a copy, so if you lose every phone and nobody in your household can
          let a new one in, it’s the only way back.
        </p>

        <h4>Notifications</h4>
        <p>
          Only if you turn them on. They’re a short summary of what someone else changed, opened on your phone, so we can’t read them.
          They can show item names on your lock screen. You choose which kinds you get, per phone.
        </p>

        <h4>Connected calendars</h4>
        <p>
          Only if you connect one. Your phone signs in to Google or Microsoft itself and reads event titles, dates and times for the
          next 60 days. The sign-in stays on your phone, and events are locked before they’re shared, so we can’t see them. It’s
          read-only and never changes your calendar.
        </p>

        <h4>What we never do</h4>
        <p>No ads, no tracking scripts, and we never sell or rent your information.</p>

        <h4>Leaving</h4>
        <p>
          You can leave a household or delete your account at any time from the Household tab. Deleting removes your account right
          away.
        </p>
        <p>
          <a className="link" href="/privacy.html" target="_blank" rel="noopener">
            Read the full privacy policy
          </a>
        </p>
      </div>
      <button className="btn block" onClick={onClose}>
        Got it
      </button>
    </Sheet>
  )
}
