import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * @netlify/identity finds its server from the page's own address. Inside the
 * iPhone/Android app that address is capacitor://localhost, so point it at the
 * address the app sets in globalThis.__HS_SERVER__ (src/lib/native.ts). In a
 * browser that is unset and nothing changes.
 */
const IDENTITY_FROM_PAGE = '${window.location.origin}${IDENTITY_PATH}'
const identityServer = (): Plugin => ({
  name: 'homestead-identity-server',
  enforce: 'pre',
  transform(code, id) {
    if (!/[\\/]@netlify[\\/]identity[\\/]dist[\\/]main\.js$/.test(id.split('?')[0])) return null
    const parts = code.split(IDENTITY_FROM_PAGE)
    // Fail the build, rather than ship an app that can't sign in, if a library update moves this.
    if (parts.length < 3) throw new Error('@netlify/identity changed: update identityServer() in vite.config.ts')
    return { code: parts.join('${globalThis.__HS_SERVER__ || window.location.origin}${IDENTITY_PATH}'), map: null }
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [identityServer(), react()],
  optimizeDeps: { exclude: ['@netlify/identity'] },
})
