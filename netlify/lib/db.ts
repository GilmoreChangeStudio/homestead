import { getStore } from '@netlify/blobs'
import { BUILD_CONTEXT } from './build-context.ts'

// Only the live site reads and writes real households. Deploy previews and
// branch deploys get a separate store, so trying a preview (for example one
// that locks a household with encryption) can never change live data.

function deployContext(): string {
  try {
    const ctx = (globalThis as { Netlify?: { context?: { deploy?: { context?: string } } | null } }).Netlify?.context?.deploy?.context
    if (ctx) return ctx
  } catch {
    /* not available here */
  }
  return BUILD_CONTEXT
}

export const storeName = () => (deployContext() === 'production' ? 'homestead' : 'homestead-preview')
export const db = () => getStore({ name: storeName(), consistency: 'strong' })
