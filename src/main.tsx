import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { Root } from './components/Account'
import { PENDING_JOIN } from './components/Household'
import { initAuth, PENDING_JOIN_KEY, startSyncLoop } from './lib/sync'
import { finishConnect } from './lib/calendars'
import './styles.css'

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

// Back from Google or Microsoft's sign-in page (a calendar being connected). This must run before
// initAuth: it clears Google's pass from the address first, so Netlify's sign-in never sees it.
void finishConnect()
void initAuth()
startSyncLoop()

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'))
}

// Preview links (deploy-preview-5--myhomestead…) keep their own accounts' keys and data, apart from the real app.
const testCopy = /--/.test(location.hostname) && location.hostname.endsWith('.netlify.app')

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
