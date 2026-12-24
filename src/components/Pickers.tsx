import { useEffect, useState } from 'react'
import { searchPlaces } from '../lib/weather'
import type { AgeGroup, Kid, Place } from '../shared/model'
import { KID_COLORS, Switch } from './ui'

export function PlacePicker({ value, onPick }: { value?: Place; onPick: (p: Place) => void }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Place[]>([])
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([])
      return
    }
    const t = setTimeout(() => {
      searchPlaces(q)
        .then((r) => {
          setResults(r)
          setMsg(r.length ? null : 'No matches. Try your town name.')
        })
        .catch(() => setMsg('Couldn’t search right now.'))
    }, 300)
    return () => clearTimeout(t)
  }, [q])

  const useMine = () => {
    if (!navigator.geolocation) return setMsg('Location isn’t available on this device.')
    setMsg('Finding you…')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onPick({
          name: 'Current location',
          lat: Math.round(pos.coords.latitude * 100) / 100, // ~1 km; no need for more
          lon: Math.round(pos.coords.longitude * 100) / 100,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
        setMsg(null)
      },
      () => setMsg('Couldn’t get your location. Search instead.'),
      { timeout: 10000 },
    )
  }

  return (
    <div>
      {value && (
        <p style={{ margin: '0 0 10px' }}>
          📍 <b>{value.name}</b>
        </p>
      )}
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Town or zip code" aria-label="Search for your town" />
      {results.length > 0 && (
        <ul className="results">
          {results.map((p) => (
            <li key={`${p.lat},${p.lon}`}>
              <button
                onClick={() => {
                  onPick(p)
                  setQ('')
                  setResults([])
                }}
              >
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button className="textlink" onClick={useMine} style={{ paddingLeft: 0 }}>
        Use my location
      </button>
      {msg && <div className="muted" style={{ fontSize: 14 }}>{msg}</div>}
    </div>
  )
}

export const AGE_LABELS: Record<AgeGroup, string> = {
  baby: 'Baby (0–2)',
  little: 'Little (3–5)',
  kid: 'Kid (6–12)',
  teen: 'Teen (13+)',
}

export function KidEditor({
  kid,
  index,
  onSave,
  onDelete,
}: {
  kid?: Kid
  index: number
  onSave: (k: Omit<Kid, 'id' | 'updatedAt'> & { id?: string }) => void
  onDelete?: () => void
}) {
  const [name, setName] = useState(kid?.name ?? '')
  const [ageGroup, setAge] = useState<AgeGroup>(kid?.ageGroup ?? 'kid')
  const [runsCold, setCold] = useState(kid?.runsCold ?? false)
  const color = kid?.color ?? KID_COLORS[index % KID_COLORS.length]
  return (
    <div>
      <div className="field">
        <label htmlFor="kn">Nickname or label</label>
        <input
          id="kn"
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={20}
          placeholder={`Kid ${index + 1}`}
          autoComplete="off"
        />
        <div className="muted" style={{ fontSize: 13 }}>
          No real name needed. “Bug”, “Oldest” or just “Kid {index + 1}” works.
        </div>
      </div>
      <div className="label" style={{ marginBottom: 6 }}>
        Age
      </div>
      <div className="pills" role="group" aria-label="Age">
        {(Object.keys(AGE_LABELS) as AgeGroup[]).map((a) => (
          <button key={a} aria-pressed={ageGroup === a} onClick={() => setAge(a)}>
            {AGE_LABELS[a]}
          </button>
        ))}
      </div>
      <div className="toggle">
        <div>
          <b>Runs cold</b>
          <div className="muted" style={{ fontSize: 14 }}>
            Suggest a warmer outfit
          </div>
        </div>
        <Switch on={runsCold} onChange={setCold} label="Runs cold" />
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        {onDelete && (
          <button className="btn ghost" onClick={onDelete}>
            Remove
          </button>
        )}
        <button className="btn block" onClick={() => onSave({ id: kid?.id, name: name.trim() || `Kid ${index + 1}`, ageGroup, runsCold, color })}>
          {kid ? 'Save' : 'Add'}
        </button>
      </div>
    </div>
  )
}
