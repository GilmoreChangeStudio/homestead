import { useState } from 'react'
import { useAccess } from '../lib/access'

export const MOVED_KEY = 'homestead.moved.v3'

/** A one-time note on Today for people who knew the old layout. */
export function MovedCard() {
  const access = useAccess()
  const [seen, setSeen] = useState(() => {
    try {
      return localStorage.getItem(MOVED_KEY) === '1'
    } catch {
      return true
    }
  })
  if (seen) return null
  const dismiss = () => {
    setSeen(true)
    try {
      localStorage.setItem(MOVED_KEY, '1')
    } catch {
      /* private mode */
    }
  }
  return (
    <section className="card moved" aria-label="What moved">
      <div className="card-head">
        <h2>A few things moved</h2>
      </div>
      <ul className="moved-list">
        {(access.meals || access.events) && (
          <li>
            <b>Plan</b> is a new tab. Dinners and Coming up live there together, one week at a glance.
          </li>
        )}
        {access.todos && (
          <li>
            <b>To-dos</b> are now Now, Upcoming and Repeats. A repeat shows up under Now on the day it’s due, then goes back to Repeats once
            it’s done.
          </li>
        )}
        <li>
          <b>Settings</b> has its own button in the top corner. Household, notifications and Log out are in there.
        </li>
      </ul>
      <button className="btn block" onClick={dismiss}>
        Got it
      </button>
    </section>
  )
}
