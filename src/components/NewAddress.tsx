import { useState } from 'react'
import { HOME, OLD_HOME } from '../lib/address'
import { useAuth } from '../lib/sync'

/** At the old web address: say where Homestead lives now, and how to bring your things along. */
export function NewAddressBar() {
  const { user, ready } = useAuth()
  const [hidden, setHidden] = useState(false)
  if (location.origin !== OLD_HOME || !ready || hidden) return null
  return (
    <div className="new-address" role="note">
      <span>
        <b>Homestead moved to gethomestead.app.</b>{' '}
        {user ? (
          <>
            <a href={HOME}>Log in there</a>, then approve it from a device that’s already in.
          </>
        ) : (
          'Log in or sign up here first, so your lists come with you.'
        )}
      </span>
      <button onClick={() => setHidden(true)}>Later</button>
    </div>
  )
}
