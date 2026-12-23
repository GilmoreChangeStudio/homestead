/**
 * The iPhone and Android apps run at their own addresses (capacitor://localhost,
 * https://localhost), so the browser inside them asks before each call. Only
 * these exact app addresses are let in; any other site still can't call the API.
 */
const APP_ORIGINS = new Set(['capacitor://localhost', 'https://localhost'])
const CORS_HEADERS = {
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-homestead-client, x-homestead-login',
  'access-control-max-age': '86400',
  vary: 'origin',
}

export function withCors(req: Request, res: Response): Response {
  const origin = req.headers.get('origin')
  if (!origin || !APP_ORIGINS.has(origin)) return res
  const out = new Response(res.body, res)
  for (const [k, v] of Object.entries(CORS_HEADERS)) out.headers.set(k, v)
  out.headers.set('access-control-allow-origin', origin)
  return out
}
