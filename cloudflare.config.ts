import { bindings, defineConfig } from '@cloudflare/config'
export default defineConfig({
  worker: {
    name: 'zhafir-web-staging',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    env: { DB: bindings.d1(), MEDIA: bindings.r2() },
  },
})
