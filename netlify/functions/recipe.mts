import type { Config, Context } from '@netlify/functions'
import { callerOf } from '../lib/caller.ts'
import { withCors } from '../lib/cors.ts'
import { readRecipe } from '../lib/recipe-page.ts'

// "Get the ingredients": opens one recipe link and sends back its ingredients.
// Only for people who are logged in, and nothing about it is stored or logged.

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } })

export default async (req: Request, context: Context) => {
  if (req.method === 'OPTIONS') return withCors(req, new Response(null, { status: 204 }))
  return withCors(req, await handle(req, context))
}

async function handle(req: Request, context: Context): Promise<Response> {
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)
  if (!(await callerOf(req, context))) return reply({ error: 'Please sign in' }, 401)
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  return reply(await readRecipe(body.url))
}

export const config: Config = {
  path: '/api/recipe',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
}
