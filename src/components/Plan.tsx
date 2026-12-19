import { useMemo } from 'react'
import { useAccess } from '../lib/access'
import { nextDays } from '../lib/meals'
import { ComingUpCard } from './ComingUp'
import { Dinners } from './Dinners'
import { PageHead } from './PageHead'
import type { Go } from './Today'
import { todayStr } from './ui'

/** The week ahead: dinners and what's on each day, then what's further out, then dinner ideas. */
export function Plan({ go }: { go: Go }) {
  const access = useAccess()
  const today = todayStr()
  const lastDay = useMemo(() => nextDays(new Date(`${today}T12:00:00`), 7).at(-1)!, [today])
  return (
    <div className="page">
      <PageHead title="Plan" go={go} />
      {access.meals ? (
        <Dinners withEvents={access.events} between={access.events && <ComingUpCard emptyPrompt after={lastDay} title="Later on" />} />
      ) : (
        access.events && <ComingUpCard emptyPrompt limit={8} />
      )}
    </div>
  )
}
