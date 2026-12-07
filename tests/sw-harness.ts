import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import type { composeOpened } from '../src/shared/activity'

/** Run public/sw.js in a sandbox and hand back its test hooks. */
export function loadServiceWorker(extra: Record<string, unknown> = {}) {
  const self: Record<string, unknown> = { addEventListener: () => undefined }
  const ctx = vm.createContext({ self, crypto: globalThis.crypto, atob, TextEncoder, TextDecoder, Uint8Array, Promise, JSON, Map, Set, String, ...extra })
  vm.runInContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), ctx)
  return self as { __composeOpened: typeof composeOpened; __openSealed: (msg: unknown) => Promise<{ title: string; body: string } | null> }
}

