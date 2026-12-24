import { Sheet } from './ui'
import { serverUrl } from '../lib/native'

export function PrivacySheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="What we keep and why" onClose={onClose}>
      <div className="privacy">
        <h4>Before you share</h4>
        <p>Your lists, notes and anything you add about your kids are saved on this phone only. Nothing goes to us.</p>

        <h4>Your town</h4>
        <p>
          We use your town (or a rough location, accurate to about a kilometer) to get your forecast from Apple Weather. The iPhone app
          asks Apple directly. On the website, the question passes through our server, because Apple requires it. It comes without your
          name or login, and we don’t save it.
        </p>
        <p>
          When you search for a town, what you type goes from your phone to Open-Meteo. In the US, your phone also asks the National
          Weather Service for alerts. Neither passes through us.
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
          Face ID (or a passkey) logs you in and unlocks your lists on a new phone. A recovery code unlocks them too. We can’t reset either one. If you lose
          them and every device, and nobody in your household can let you in, your lists can’t be recovered.
        </p>

        <h4>Ingredients from a recipe link</h4>
        <p>
          Only when you tap to get them: your phone sends us that one link, we open the page and send the ingredients back. We don’t
          save any of it. Pasting ingredients in skips us entirely.
        </p>

        <h4>Notifications</h4>
        <p>
          Only if you turn them on. They’re a short summary of what someone else changed, or a to-do you asked to be reminded of, opened on your phone, so we
          can’t read them. For a reminder we do know the time it’s due and whose phone it goes to.
          They can show item names on your lock screen. You choose which kinds you get, per phone.
        </p>

        <h4>What we never do</h4>
        <p>No ads, no tracking scripts, and we never sell or rent your information.</p>

        <h4>Leaving</h4>
        <p>
          You can leave a household or delete your account at any time from the Household tab. Deleting removes your account right
          away.
        </p>
        <p>
          <a className="link" href={serverUrl('/privacy.html')} target="_blank" rel="noopener">
            Read the full privacy policy
          </a>
        </p>
        <p>
          <a className="link" href={serverUrl('/support.html')} target="_blank" rel="noopener">
            Help and support
          </a>
        </p>
      </div>
      <button className="btn block" onClick={onClose}>
        Got it
      </button>
    </Sheet>
  )
}
