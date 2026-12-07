import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { Root } from './components/Account'
import { PENDING_JOIN } from './components/Household'
import { initAuth, PENDING_JOIN_KEY, startSyncLoop } from './lib/sync'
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

void initAuth()
startSyncLoop()

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root>
      <App />
    </Root>
  </StrictMode>,
)
