// Records which kind of Netlify deploy this is (production, deploy-preview,
// branch-deploy), so functions on a preview never touch the live households.
import { writeFileSync } from 'node:fs'

const ctx = process.env.CONTEXT || 'local'
if (process.env.NETLIFY === 'true' && !process.env.CONTEXT) {
  console.error('Netlify build without CONTEXT: refusing to guess which data store to use.')
  process.exit(1)
}
writeFileSync(
  new URL('../netlify/lib/build-context.ts', import.meta.url),
  `// Written by scripts/build-context.mjs at build time. Do not edit.\nexport const BUILD_CONTEXT: string = ${JSON.stringify(ctx)}\n`,
)
console.log(`build context: ${ctx}`)
