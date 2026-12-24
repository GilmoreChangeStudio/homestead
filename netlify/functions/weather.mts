import type { Config } from '@netlify/functions'
import { askApple, cleanSpot, weatherReady } from '../lib/apple-weather.ts'
import { withCors } from '../lib/cors.ts'

// The forecast for the website. Apple only takes questions signed with our key,
// and the key can't be in a web page, so this passes the question along. It
// works without logging in, so we never learn who is asking. The place arrives
// in the body, not the address, so it stays out of server logs, and nothing
// here may store or log it.

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } })

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return withCors(req, new Response(null, { status: 204 }))
  return withCors(req, await handle(req))
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)
  const spot = cleanSpot(await req.json().catch(() => null))
  if (!spot) return reply({ error: 'That place doesn’t look right' }, 400)
  if (!weatherReady()) return reply({ error: 'Weather isn’t set up yet' }, 503)
  try {
    return reply(await askApple(spot))
  } catch (e) {
    console.error('weather:', (e as Error).message)
    return reply({ error: 'Weather is unavailable right now' }, 502)
  }
}

export const config: Config = {
  path: '/api/weather',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
}
