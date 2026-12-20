import { useStore } from '../lib/store'
import { useMyName } from '../lib/sync'
import type { Go } from './Today'
import { Icon } from './ui'

/** The round initial in the corner: it opens Household (settings, kids, sharing). */
export function MeButton({ go }: { go: Go }) {
  const name = useMyName()
  const family = useStore((s) => s.family)
  const initial = (name || '').trim().slice(0, 1).toUpperCase()
  return (
    <button className="me" aria-label={`Household${family?.name ? `: ${family.name}` : ''} and settings`} onClick={() => go('home')}>
      {initial || <Icon.home />}
    </button>
  )
}

/** A page's big title, with the initial on the right. */
export function PageHead({ title, go }: { title: string; go: Go }) {
  return (
    <div className="page-head">
      <h1 className="page-title">{title}</h1>
      <MeButton go={go} />
    </div>
  )
}
