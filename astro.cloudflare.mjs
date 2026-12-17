import cloudflare from '@astrojs/cloudflare'
import react from '@astrojs/react'
import { defineConfig } from 'astro/config'
import emdash from 'emdash/astro'
import { access, d1 } from '@emdash-cms/cloudflare'

const teamDomain = process.env.CF_ACCESS_TEAM_DOMAIN
if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain ?? ''))
  throw Error('Set CF_ACCESS_TEAM_DOMAIN')
export default defineConfig({
  output: 'server',
  session: false,
  adapter: cloudflare({ imageService: 'passthrough', remoteBindings: false }),
  integrations: [
    react(),
    emdash({
      database: d1({ binding: 'DB', session: 'auto', coalesce: true }),
      // An omitted adapter defaults to local disk. An empty entrypoint disables uploads.
      storage: { entrypoint: '', config: {} },
      auth: access({
        teamDomain,
        audienceEnvVar: 'CF_ACCESS_AUDIENCE',
        defaultRole: 10,
        syncRoles: true,
        roleMapping: { 'Zhafir CMS Admins': 50, 'Zhafir CMS Editors': 40 },
      }),
    }),
  ],
  devToolbar: { enabled: false },
})
