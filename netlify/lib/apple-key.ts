import { createPrivateKey, sign, type KeyObject } from 'node:crypto'

/** Reads a .p8 key from an environment variable: the file's text, or the same text pasted on one line. */
export function readAppleKey(raw: string | undefined): KeyObject {
  let pem = (raw || '').trim().replace(/\\n/g, '\n')
  if (!pem.includes('BEGIN')) pem = `-----BEGIN PRIVATE KEY-----\n${pem}\n-----END PRIVATE KEY-----`
  pem = pem.replace(/-----BEGIN PRIVATE KEY-----\s*/, '-----BEGIN PRIVATE KEY-----\n').replace(/\s*-----END PRIVATE KEY-----/, '\n-----END PRIVATE KEY-----')
  return createPrivateKey(pem)
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url')

/** The signed token Apple's services take in place of a password. */
export function appleToken(header: { kid: string; id?: string }, claims: Record<string, unknown>, key: KeyObject): string {
  const body = `${b64url(JSON.stringify({ alg: 'ES256', ...header }))}.${b64url(JSON.stringify(claims))}`
  return `${body}.${b64url(sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }))}`
}
