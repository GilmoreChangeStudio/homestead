import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'

// Reads the ingredients off a recipe website. A browser isn't allowed to read
// another site's page, so this is the one thing a phone has to ask us to open.
// The address and the page are used for this one answer and never kept or logged.

const MAX_BYTES = 4_000_000
const TIMEOUT_MS = 9000
const MAX_HOPS = 6

/** Addresses inside a private network. Someone could otherwise use us to reach things they can't. */
const PRIVATE = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) PRIVATE.addSubnet(net, bits, 'ipv4')

/** IPv6 is let through only from the public range, minus the parts that wrap an IPv4 address. */
const PUBLIC6 = new BlockList()
PUBLIC6.addSubnet('2000::', 3, 'ipv6')
const WRAPS4 = new BlockList()
WRAPS4.addSubnet('2002::', 16, 'ipv6')
WRAPS4.addSubnet('2001::', 32, 'ipv6')
WRAPS4.addSubnet('2001:db8::', 32, 'ipv6')

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return !PRIVATE.check(ip, 'ipv4')
  return kind === 6 && PUBLIC6.check(ip, 'ipv6') && !WRAPS4.check(ip, 'ipv6')
}

/** Checked at the moment of connecting, so a name can't be swapped for a private address after a check. */
export const publicLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { all: true, family: options.family }).then(
    (found) => {
      const ok = found.filter((a) => isPublicAddress(a.address))
      if (!ok.length) return done(Object.assign(new Error('Not a public address'), { code: 'EPRIVATE' }), '', 4)
      if (options.all) (done as unknown as (e: null, a: typeof ok) => void)(null, ok)
      else done(null, ok[0].address, ok[0].family)
    },
    (e) => done(e, '', 4),
  )
}

export function webAddress(raw: unknown, base?: string): URL | null {
  if (typeof raw !== 'string' || raw.length > 2000) return null
  try {
    const u = new URL(raw, base)
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.port || u.username || u.password) return null
    const host = u.hostname.replace(/^\[|\]$/g, '')
    // A bare IP skips the name lookup, so it's checked here.
    if (isIP(host) ? !isPublicAddress(host) : !host.includes('.')) return null
    return u
  } catch {
    return null
  }
}

interface Got {
  status: number
  location?: string
  html: string
}
export type Fetcher = (url: URL, signal: AbortSignal) => Promise<Got>

const getPage: Fetcher = (url, signal) =>
  new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).get(
      url,
      {
        lookup: publicLookup,
        signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; Homestead/1.0; +https://gethomestead.app)',
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'en-US,en;q=0.8',
          'accept-encoding': 'gzip, br, deflate',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400 && res.headers.location) {
          res.destroy()
          return resolve({ status, location: res.headers.location, html: '' })
        }
        if (status !== 200 || !/html/i.test(res.headers['content-type'] ?? '')) {
          res.destroy()
          return resolve({ status: status === 200 ? 415 : status, html: '' })
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > MAX_BYTES) res.destroy(new Error('Too big'))
          else chunks.push(c)
        })
        res.on('error', reject)
        res.on('end', () => {
          try {
            const raw = Buffer.concat(chunks)
            const cap = { maxOutputLength: MAX_BYTES * 2 }
            const how = (res.headers['content-encoding'] ?? '').toLowerCase()
            const body = how === 'br' ? brotliDecompressSync(raw, cap) : how === 'gzip' ? gunzipSync(raw, cap) : how === 'deflate' ? inflateSync(raw, cap) : raw
            resolve({ status, html: body.toString('utf8') })
          } catch (e) {
            reject(e)
          }
        })
      },
    )
    req.on('error', reject)
  })

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', frac12: '½', frac14: '¼', frac34: '¾', deg: '°', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', eacute: 'é', egrave: 'è', ntilde: 'ñ', frasl: '/' }
const char = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ')
const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h: string) => char(parseInt(h, 16)))
    .replace(/&#(\d{1,7});/g, (_, d: string) => char(Number(d)))
    .replace(/&([a-z]+\d*);/gi, (all, n: string) => NAMED[n.toLowerCase()] ?? all)

/** Plain words only: no tags, no entities (some sites encode them twice). */
const plain = (v: unknown) =>
  typeof v === 'string'
    ? decode(decode(v.slice(0, 2000)).replace(/<[^>]*>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200)
    : ''

/** The first recipe with ingredients anywhere in a page's machine-readable data. */
function findRecipe(node: unknown, depth = 0): string[] {
  if (!node || typeof node !== 'object' || depth > 8) return []
  if (Array.isArray(node)) {
    for (const n of node) {
      const got = findRecipe(n, depth + 1)
      if (got.length) return got
    }
    return []
  }
  const o = node as Record<string, unknown>
  const types = ([] as unknown[]).concat(o['@type'] ?? [])
  if (types.some((t) => typeof t === 'string' && /(^|\/)recipe$/i.test(t))) {
    const raw = o.recipeIngredient ?? o.ingredients
    const lines = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split('\n') : []).map(plain).filter(Boolean)
    if (lines.length) return lines
  }
  return findRecipe(Object.values(o).filter((v) => v && typeof v === 'object'), depth + 1)
}

/** Recipe sites publish their ingredients in a standard form for search engines (schema.org). That's what this reads. */
export function ingredientsIn(html: string): string[] {
  // Tag matches have a length limit so a hostile page can't tie the server up.
  for (const m of html.matchAll(/<script\b[^>]{0,500}application\/ld\+json[^>]{0,500}>/gi)) {
    const from = m.index + m[0].length
    const end = html.indexOf('</script', from)
    if (end < 0) break
    // Line breaks inside the text are common and not valid JSON.
    const text = html
      .slice(from, end)
      .replace(/^\s*(?:<!--|<!\[CDATA\[)|(?:-->|\]\]>)\s*$/g, '').replace(/[\u0000-\u001f]+/g, ' ')
    try {
      const got = findRecipe(JSON.parse(text))
      if (got.length) return got.slice(0, 60)
    } catch {
      /* a broken block: try the next */
    }
  }
  // The older way: each ingredient marked in the page itself.
  const marked = [...html.matchAll(/<(\w{1,12})\b[^>]{0,500}itemprop=["']?(?:recipeIngredient|ingredients)\b[^>]{0,500}>([\s\S]{0,1500}?)<\/\1>/gi)]
  return marked.map((m) => plain(m[2])).filter(Boolean).slice(0, 60)
}

/** A Pinterest pin has no recipe on it, but it names the site it came from. */
function pinnedFrom(html: string): string | undefined {
  const tag = /<meta\b[^>]{0,2500}og:see_also[^>]{0,2500}>/i.exec(html)?.[0]
  const url = tag && /content=["']([^"']+)["']/i.exec(tag)?.[1]
  return url ? decode(url) : undefined
}
const isPinterest = (u: URL) => /(^|\.)pinterest\.[a-z.]+$/i.test(u.hostname) || u.hostname === 'pin.it'

export type RecipeResult = { ingredients: string[] } | { problem: 'address' | 'blocked' | 'none' }

export async function readRecipe(raw: unknown, get: Fetcher = getPage): Promise<RecipeResult> {
  let url = webAddress(raw)
  if (!url) return { problem: 'address' }
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const page: Got = await get(url, signal)
      if (page.location) {
        url = webAddress(page.location, url.href)
        if (!url) return { problem: 'blocked' }
        continue
      }
      if (page.status !== 200) return { problem: 'blocked' }
      const ingredients = ingredientsIn(page.html)
      if (ingredients.length) return { ingredients }
      const from: URL | null = isPinterest(url) ? webAddress(pinnedFrom(page.html)) : null
      if (!from || isPinterest(from)) return { problem: 'none' }
      url = from
    }
  } catch {
    /* slow, broken, too big or not public: the person can still paste */
  }
  return { problem: 'blocked' }
}
