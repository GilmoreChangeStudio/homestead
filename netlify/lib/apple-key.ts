import { createPrivateKey, sign, type KeyObject } from 'node:crypto'

/**
 * Reads a .p8 key from an environment variable. Pasting can turn line breaks
 * into spaces, dashes into long dashes, or drop the BEGIN and END lines, so
 * only the key itself is kept and those lines are put back.
 */
export function readAppleKey(raw: string | undefined): KeyObject {
  const body = (raw || '')
    .replace(/\\n/g, '')
    .replace(/(BEGIN|END) PRIVATE KEY/g, '')
    .replace(/[^A-Za-z0-9+/=]/g, '')
  try {
    return createPrivateKey(`-----BEGIN PRIVATE KEY-----\n${body.replace(/(.{64})/g, '$1\n').trim()}\n-----END PRIVATE KEY-----`)
  } catch {
    // Says what's wrong without repeating any of it. Apple's keys are 200 characters.
    throw new Error(`the Apple key in Netlify can't be read (${body.length} characters, expected about 200)`)
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url')

/** The signed token Apple's services take in place of a password. */
export function appleToken(header: { kid: string; id?: string }, claims: Record<string, unknown>, key: KeyObject): string {
  const body = `${b64url(JSON.stringify({ alg: 'ES256', ...header }))}.${b64url(JSON.stringify(claims))}`
  return `${body}.${b64url(sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }))}`
}
