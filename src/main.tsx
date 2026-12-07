import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { Root } from './components/Account'
import { PENDING_JOIN } from './components/Household'
import { initAuth, startSyncLoop } from './lib/sync'
import './styles.css'

// Invite links look like /?join=ABCD2345. Remember the code, then tidy the URL.
const params = new URLSearchParams(location.search)
const join = params.get('join')
if (join) {
  sessionStorage.setItem(PENDING_JOIN, join.toUpperCase())
  history.replaceState(null, '', location.pathname + location.hash)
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
