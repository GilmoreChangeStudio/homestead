import type { Kid } from '../shared/model'
import type { Hour } from './weather'
import { hourLabel, isRainCode, isSnowCode } from './weather'

export interface DayConditions {
  morningFeels: number // coldest feels-like 7–9 AM
  afternoonFeels: number // warmest feels-like noon–4 PM
  rainChance: number // max precip probability 7 AM–6 PM
  rainStartHour?: number // first hour ≥ 50%
  snow: boolean
  uvMax: number
  windMax: number
}

export interface OutfitItem {
  emoji: string
  label: string
}

export interface Outfit {
  headline: string
  items: OutfitItem[]
  tips: string[]
}

export function summarize(hours: Hour[]): DayConditions | null {
  const within = (a: number, b: number) => hours.filter((h) => h.hour >= a && h.hour <= b)
  const morning = within(7, 9)
  const afternoon = within(12, 16)
  const day = within(7, 18)
  if (!morning.length || !afternoon.length || !day.length) return null
  const wet = day.find((h) => h.precipProb >= 50)
  return {
    morningFeels: Math.min(...morning.map((h) => h.feels)),
    afternoonFeels: Math.max(...afternoon.map((h) => h.feels)),
    rainChance: Math.max(...day.map((h) => h.precipProb)),
    rainStartHour: wet?.hour,
    snow: day.some((h) => isSnowCode(h.code)),
    uvMax: Math.max(...day.map((h) => h.uv)),
    windMax: Math.max(...day.map((h) => h.wind)),
  }
}

// Babies lose heat fast; teens run warm (and won't wear the hat anyway).
const AGE_OFFSET: Record<Kid['ageGroup'], number> = { baby: -8, little: -3, kid: 0, teen: 3 }

/** What the temperature feels like *for this kid*, in °F. */
export function effectiveTemp(feels: number, kid: Pick<Kid, 'ageGroup' | 'runsCold'>) {
  return feels + AGE_OFFSET[kid.ageGroup] - (kid.runsCold ? 6 : 0)
}

function baseLayer(t: number): { headline: string; items: OutfitItem[] } {
  if (t < 20)
    return {
      headline: 'Bundle up',
      items: [
        { emoji: '🧥', label: 'Heavy winter coat' },
        { emoji: '🧣', label: 'Hat, scarf & gloves' },
        { emoji: '👖', label: 'Warm layer under pants' },
        { emoji: '🧦', label: 'Thick socks' },
      ],
    }
  if (t < 35)
    return {
      headline: 'Winter coat day',
      items: [
        { emoji: '🧥', label: 'Winter coat' },
        { emoji: '🧤', label: 'Hat & gloves' },
        { emoji: '👕', label: 'Long sleeves' },
        { emoji: '👖', label: 'Long pants' },
      ],
    }
  if (t < 50)
    return {
      headline: 'Warm jacket',
      items: [
        { emoji: '🧥', label: 'Warm jacket' },
        { emoji: '👕', label: 'Long sleeves' },
        { emoji: '👖', label: 'Long pants' },
      ],
    }
  if (t < 60)
    return {
      headline: 'Light jacket',
      items: [
        { emoji: '🧶', label: 'Hoodie or light jacket' },
        { emoji: '👕', label: 'Long or short sleeves' },
        { emoji: '👖', label: 'Pants' },
      ],
    }
  if (t < 70)
    return {
      headline: 'Easy layers',
      items: [
        { emoji: '👕', label: 'T-shirt' },
        { emoji: '🧶', label: 'Light sweater to start' },
        { emoji: '👖', label: 'Pants or leggings' },
      ],
    }
  if (t < 80)
    return {
      headline: 'T-shirt weather',
      items: [
        { emoji: '👕', label: 'T-shirt' },
        { emoji: '🩳', label: 'Shorts' },
      ],
    }
  return {
    headline: 'Hot one',
    items: [
      { emoji: '🎽', label: 'Light, breathable top' },
      { emoji: '🩳', label: 'Shorts' },
      { emoji: '💧', label: 'Water bottle' },
    ],
  }
}

export function outfitFor(kid: Pick<Kid, 'name' | 'ageGroup' | 'runsCold'>, c: DayConditions): Outfit {
  const start = effectiveTemp(c.morningFeels, kid)
  const peak = effectiveTemp(c.afternoonFeels, kid)
  const { headline, items } = baseLayer(start)
  const out: Outfit = { headline, items: [...items], tips: [] }

  const swing = c.afternoonFeels - c.morningFeels
  if (swing >= 15 && peak >= 50) {
    if (peak >= 60) out.headline = 'Layers'
    out.tips.push(`It warms up ${Math.round(swing)}° by afternoon, so dress in layers that come off.`)
  } else if (peak - start <= -10) {
    out.tips.push('It gets colder later, so send an extra layer.')
  }

  if (c.snow) {
    out.items.push({ emoji: '🥾', label: 'Snow boots' })
    if (start >= 35) out.items.push({ emoji: '🧤', label: 'Gloves' })
  } else if (c.rainChance >= 50) {
    out.items.push({ emoji: '☔', label: 'Rain jacket & boots' })
    if (c.rainStartHour !== undefined && c.rainStartHour >= 12)
      out.tips.push(`Rain likely from ${hourLabel(c.rainStartHour)}.`)
  } else if (c.rainChance >= 30) {
    out.tips.push(`${c.rainChance}% chance of rain. Pack a rain jacket just in case.`)
  }

  if (c.uvMax >= 6 && c.afternoonFeels >= 55) out.items.push({ emoji: '🧴', label: 'Sunscreen & hat' })
  else if (c.uvMax >= 3 && c.afternoonFeels >= 70) out.items.push({ emoji: '🧴', label: 'Sunscreen' })

  if (c.windMax >= 20 && start < 65) out.tips.push('Windy today. A hood or windbreaker helps.')

  if (kid.ageGroup === 'baby' && start < 50) out.tips.push('Add a blanket for the stroller or car seat (not under the straps).')
  if (kid.ageGroup === 'teen' && start < 45) out.tips.push('Worth a reminder about the coat.')
  if (kid.runsCold && start < 60) out.tips.push(`${kid.name} runs cold, so this leans warm.`)

  return out
}

export interface HeadsUp {
  emoji: string
  text: string
}

/** One short line for the top of the Today screen, about today or tomorrow. */
export function headsUp(c: DayConditions, hours: Hour[], day: 'today' | 'tomorrow' = 'today'): HeadsUp | null {
  const t = day === 'today'
  const d = t ? 'today' : 'tomorrow'
  if (c.snow) return { emoji: '❄️', text: `Snow ${d}. Leave extra time and grab the boots.` }
  if (c.morningFeels <= 20) return { emoji: '🥶', text: `Bitter cold ${t ? 'this' : 'tomorrow'} morning. Warm up the car.` }
  if (c.rainStartHour !== undefined) {
    const h = c.rainStartHour
    const when = h >= 14 && h <= 16 ? `around pickup${t ? '' : ' tomorrow'}` : h < 10 ? `${t ? 'this' : 'tomorrow'} morning` : `${t ? '' : 'tomorrow '}from ${hourLabel(h)}`
    return { emoji: '☔', text: `Rain ${when}. Umbrellas by the door.` }
  }
  const storm = hours.find((h) => h.hour >= 7 && h.hour <= 20 && h.code >= 95)
  if (storm) return { emoji: '⛈️', text: `Storms possible ${t ? '' : 'tomorrow '}around ${hourLabel(storm.hour)}.` }
  if (c.afternoonFeels - c.morningFeels >= 20)
    return { emoji: '🌡️', text: `Big swing ${d}: ${Math.round(c.morningFeels)}° to ${Math.round(c.afternoonFeels)}°. Layers.` }
  if (c.uvMax >= 7) return { emoji: '🧴', text: `Strong sun ${d}. Sunscreen before they leave.` }
  if (c.afternoonFeels >= 90) return { emoji: '💧', text: `Hot afternoon ${d}. Send extra water.` }
  if (hours.some((h) => isRainCode(h.code) && h.hour >= 7 && h.hour <= 18) && c.rainChance >= 30)
    return { emoji: '🌦️', text: `A few showers ${d}. Pack a light rain layer.` }
  return null
}
