/** Homestead's web address. Invites, the apps and the server all name this one. */
export const HOME = 'https://gethomestead.app'

/**
 * Where Homestead lived first. It keeps answering, without a redirect: app
 * builds already on phones call it, and browsers keep each address's login and
 * keys separate, so a device signed in here can still approve the new address.
 */
export const OLD_HOME = 'https://myhomestead.netlify.app'

/** What this browser has saved that wouldn't come along: lists, or a login. */
const SAVED = ['homestead:v1', 'gotrue.user', 'hs:login']

/**
 * Someone opening the old address in a browser that has nothing saved there
 * (a new person, or an older invite link) can go straight to the new one, with
 * the invite code and the keys after # intact. Null: stay put.
 */
export function newAddressFor(loc: Pick<Location, 'origin' | 'pathname' | 'search' | 'hash'>, saved: (key: string) => string | null): string | null {
  if (loc.origin !== OLD_HOME) return null
  try {
    if (SAVED.some((k) => saved(k) !== null)) return null
  } catch {
    return null
  }
  return HOME + loc.pathname + loc.search + loc.hash
}
