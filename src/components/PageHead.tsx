import type { Go } from './Today'
import { Icon } from './ui'

/** In the top corner of every page: settings, the household, and logging out. */
export function SettingsButton({ go }: { go: Go }) {
  return (
    <button className="settings-btn" onClick={() => go('home')}>
      <Icon.gear />
      Settings
    </button>
  )
}

/** A page's big title, with Settings on the right. */
export function PageHead({ title, go }: { title: string; go: Go }) {
  return (
    <div className="page-head">
      <h1 className="page-title">{title}</h1>
      <SettingsButton go={go} />
    </div>
  )
}
