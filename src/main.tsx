import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { Root } from './components/Account'
import { PENDING_JOIN } from './components/Household'
import { initAuth, PENDING_JOIN_KEY, startSyncLoop, syncNow } from './lib/sync'
import { onNotificationTap } from './lib/nativePush'
<<<<<<< HEAD
import { isNative, isTestCopy, setUpNative } from './lib/native'
=======
import { isNative, setUpNative } from './lib/native'
import { applyNight, getLook, isNight } from './lib/night'
import { store } from './lib/store'
>>>>>>> origin/main
import './styles.css'

// In the iPhone/Android app: cookies, server address and opened links. Must run before Identity starts.
setUpNative()
applyNight(isNight(new Date(), store.get().settings.schedule, getLook()))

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

const testCopy = isTestCopy()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {testCopy && (
      <div className="test-copy" role="note">
        Test copy. Not your real household. <a href="https://myhomestead.netlify.app/">Go to the real app</a>
      </div>
    )}
    <Root>
      <App />
    </Root>
  </StrictMode>,
)
