import { useCallback, useEffect, useRef, useState } from 'react'
import { PENDING_JOIN } from './components/Household'
import { SaveBar } from './components/Account'
import { Settings } from './components/Settings'
import { Lists } from './components/Lists'
import { Notes } from './components/Notes'
import { Plan } from './components/Plan'
import { MOVED_KEY } from './components/Moved'
import { Onboarding } from './components/Onboarding'
import { QuickAdd, type Kind } from './components/QuickAdd'
import { Today, type Go } from './components/Today'
import { Icon } from './components/ui'
import { store, useStore } from './lib/store'
import { useAuth } from './lib/sync'
import { useAccess } from './lib/access'
import { usePullToRefresh } from './lib/refresh'
import { initKeys, useKeys } from './lib/keys'
import { useNightMode } from './lib/night'
import { useAlerts } from './lib/alerts'
import { refreshDevice } from './lib/push'
import { AlertBar, AlertPopup } from './components/WeatherAlerts'
import { KeysGate, PairApproveSheet, ShareKeysSheet } from './components/Keys'

type Tab = 'today' | 'lists' | 'plan' | 'notes' | 'home'

export default function App() {
  const onboarded = useStore((s) => s.onboarded)
  const family = useStore((s) => s.family)
  const { user } = useAuth()
  const keys = useKeys()
  const access = useAccess()
  const pull = usePullToRefresh()
  useNightMode(useStore((s) => s.settings.schedule))
  const place = useStore((s) => s.settings.place)
  const { alerts, fresh, allSeen, markSeen } = useAlerts(place)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('today')
  const [sub, setSub] = useState<string | undefined>()
  // Home-screen shortcuts open the app at /?add=grocery (or todo, note).
  const [adding, setAdding] = useState<Kind | 'menu' | null>(() => {
    const k = new URLSearchParams(location.search).get('add')
    if (k === 'grocery' || k === 'todo' || k === 'note') {
      history.replaceState(null, '', location.pathname)
      return k
    }
    return null
  })

  const go: Go = useCallback((t, s) => {
    setTab(t)
    setSub(s)
    window.scrollTo({ top: 0 })
  }, [])
  // Logging in from the welcome screen lands on Today (or Settings, to finish joining from an invite).
  const signedIn = useCallback(() => {
    store.set({ onboarded: true })
    go(sessionStorage.getItem(PENDING_JOIN) ? 'home' : 'today')
  }, [go])

  // Someone new to the app never had the old layout, so the "here's what moved" card skips them.
  const startedOnboarded = useRef(onboarded)
  useEffect(() => {
    if (onboarded && !startedOnboarded.current) {
      try {
        localStorage.setItem(MOVED_KEY, '1')
      } catch {
        /* private mode */
      }
    }
  }, [onboarded])

  // Signed in on this device and already in a household: skip the intro.
  useEffect(() => {
    if (user && family && !onboarded) store.set({ onboarded: true })
  }, [user, family, onboarded])

  // Invite links land on Settings.
  useEffect(() => {
    if (onboarded && sessionStorage.getItem(PENDING_JOIN) && !family) go('home')
  }, [onboarded, family, go])

  const userId = user?.id
  useEffect(() => {
    if (userId) refreshDevice()
  }, [userId])

  // A signed-in phone sorts out its keys before anything else.
  useEffect(() => {
    if (user && keys.status === 'off') void initKeys(user.id)
  }, [user, keys.status])
  if (user && keys.status !== 'ready') return <KeysGate />

  if (!onboarded)
    return (
      <Onboarding
        onSignIn={signedIn}
      />
    )

  return (
    <div className="app">
      <div
        className={`ptr${pull.busy ? ' busy' : ''}${pull.ready ? ' ready' : ''}`}
        style={{ transform: `translate(-50%, ${pull.pull - 48}px)`, opacity: Math.min(1, pull.pull / 50) }}
        aria-hidden={!pull.busy}
        role="status"
      >
        <span className="ptr-icon">↻</span>
        {pull.busy && <span className="sr-only">Refreshing</span>}
      </div>
      <div key={`${tab}:${sub ?? ''}`} style={pull.pull ? { transform: `translateY(${pull.pull * 0.6}px)` } : undefined}>
        {tab === 'today' && <Today go={go} alertBar={<AlertBar alerts={alerts} small={allSeen} timeZone={place?.timezone} onOpen={() => setAlertsOpen(true)} />} />}
        {tab === 'lists' && <Lists initial={sub} go={go} />}
        {tab === 'plan' && <Plan go={go} />}
        {tab === 'notes' && <Notes go={go} />}
        {tab === 'home' && <Settings focus={sub} go={go} />}
      </div>

      <SaveBar />
      <nav className="tabbar" aria-label="Main">
        <TabButton id="today" tab={tab} go={go} label="Today" icon={<Icon.sun />} />
        {(access.todos || access.groceries) && <TabButton id="lists" tab={tab} go={go} label="Lists" icon={<Icon.list />} />}
        {(access.todos || access.groceries || access.notes) && (
          <button className="fab" aria-label="Quick add" onClick={() => setAdding('menu')}>
            +
          </button>
        )}
        {(access.meals || access.events) && <TabButton id="plan" tab={tab} go={go} label="Plan" icon={<Icon.calendar />} />}
        {access.notes && <TabButton id="notes" tab={tab} go={go} label="Notes" icon={<Icon.note />} />}
      </nav>

      <PairApproveSheet />
      <ShareKeysSheet />
      {adding && <QuickAdd initial={adding === 'menu' ? undefined : adding} onClose={() => setAdding(null)} />}
      <AlertPopup
        alerts={alerts}
        fresh={fresh}
        timeZone={place?.timezone}
        open={alertsOpen}
        onClose={(shown) => {
          markSeen(shown)
          setAlertsOpen(false)
        }}
      />
    </div>
  )
}

function TabButton({ id, tab, go, label, icon }: { id: Tab; tab: Tab; go: Go; label: string; icon: React.ReactNode }) {
  return (
    <button className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>
      {icon}
      {label}
    </button>
  )
}
