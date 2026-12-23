import type { Config, Context } from '@netlify/functions'
import { withCors } from '../lib/cors.ts'
import { finishFaceLogin, startFaceLogin } from '../lib/face-login.ts'

// The two steps of logging in with Face ID, the only calls anyone can make
// before logging in. On their own so they can have a tight limit per address.

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } })
const fail = (error: string, status: number) => reply({ error }, status)

export default async (req: Request, context: Context) => {
  if (req.method === 'OPTIONS') return withCors(req, new Response(null, { status: 204 }))
  return withCors(req, await handle(req, context.params.step))
}

async function handle(req: Request, step: string | undefined): Promise<Response> {
  if (req.method !== 'POST') return fail('Method not allowed', 405)
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  try {
    if (step === 'start') {
      const start = await startFaceLogin(body.userId, body.id)
      if (start === 'paused') return fail('Your password was changed, so log in with it once. After that, this works again.', 403)
      return start ? reply(start) : fail('That key isn’t in use any more. Log in with your email and password.', 404)
    }
    if (step === 'finish') {
      const login = await finishFaceLogin(body.userId, body.nonce)
      return login ? reply(login) : fail('That took too long or didn’t match. Try again.', 403)
    }
  } catch {
    return fail('We couldn’t reach your account just now. Try again in a minute.', 503)
  }
  return fail('Not found', 404)
}

export const config: Config = {
  path: '/api/login/:step',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
}
