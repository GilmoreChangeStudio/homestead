import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { Root } from './components/Account'
import { NewAddressBar } from './components/NewAddress'
import { PENDING_JOIN } from './components/Household'
import { initAuth, PENDING_JOIN_KEY, startSyncLoop, syncNow } from './lib/sync'
import { onNotificationTap } from './lib/nativePush'
import { HOME, newAddressFor } from './lib/address'
import { isNative, isTestCopy, setUpNative } from './lib/native'
import { applyNight, getLook, isNight } from './lib/night'
import { store } from './lib/store'
import './styles.css'

// In the iPhone/Android app: cookies, server address and opened links. Must run before Identity starts.
setUpNative()
applyNight(isNight(new Date(), store.get().settings.schedule, getLook()))

// Nothing saved at the old address: carry on at the new one, before anything uses up the link.
const moveTo = newAddressFor(location, (k) => localStorage.getItem(k))
if (moveTo) location.replace(moveTo)
else start()

function start() {
  // Netlify floats its own bar over the bottom of preview links; .is-test-copy hides it.
  document.documentElement.classList.toggle('is-test-copy', isTestCopy())

  // Two taps to try Face ID on a real phone, without an account. Never on the real app.
  if ((isTestCopy() || location.hostname === 'localhost') && new URLSearchParams(location.search).has('face-id-test')) {
    void import('./components/FaceIdTest').then(({ FaceIdTest }) => createRoot(document.getElementById('root')!).render(<FaceIdTest />))
    return
  }

  // Invite links look like /?join=ABCD2345. Remember the code, then tidy the URL.
  const params = new URLSearchParams(location.search)
  const join = params.get('join')
  if (join) {
    sessionStorage.setItem(PENDING_JOIN, join.toUpperCase())
    // A locked household's invite carries its keys after the #. Keep them for joining, then tidy them away.
    const key = new URLSearchParams(location.hash.slice(1)).get('k')
    if (key) sessionStorage.setItem(PENDING_JOIN_KEY, key)
    history.replaceState(null, '', location.pathname)
  }

  void initAuth()
  startSyncLoop()
  void onNotificationTap(() => void syncNow({ full: false }))

  // The apps get notifications natively (not from a service worker) and update through the store.
  if ('serviceWorker' in navigator && import.meta.env.PROD && !isNative()) {
    window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'))
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {isTestCopy() && (
        <div className="test-copy" role="note">
          Test copy. Not your real household. <a href={HOME}>Go to the real app</a>
        </div>
      )}
      <NewAddressBar />
      <Root>
        <App />
      </Root>
    </StrictMode>,
  )
}
