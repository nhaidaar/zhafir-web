import * as Alchemy from 'alchemy'
import * as Cloudflare from '@alchemy.run/cloudflare'
import { Config, Effect } from 'effect'

export default Alchemy.Stack(
  'ZhafirWeb',
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    if ((yield* Alchemy.Stage) !== 'staging') throw Error('Staging only')
    const domain = 'zhafir-staging.naufal.work'
    const group = yield* Config.String('CMS_ACCESS_GROUP_ID')
    if (!/^[a-f0-9-]{36}$/i.test(group)) throw Error('Configure the restricted CMS Access group')
    const allow = yield* Cloudflare.Access.Policy('CmsStaff', {
      decision: 'allow',
      include: [{ group }],
    })
    const access = yield* Cloudflare.Access.Application('CmsAccess', {
      type: 'self_hosted',
      domain: domain + '/admin',
      destinations: ['/admin', '/admin/*', '/_emdash', '/_emdash/*'].map((path) => ({
        type: 'public' as const,
        uri: domain + path,
      })),
      sessionDuration: '8h',
      policies: [allow],
    })
    const db = yield* Cloudflare.D1.Database('CmsDatabase', { name: 'zhafir-cms-staging' })
    const media = yield* Cloudflare.R2.Bucket('CmsMedia', { name: 'zhafir-cms-staging' })
    const session = yield* Cloudflare.KV.Namespace('CmsSessions', {
      title: 'zhafir-cms-sessions-staging',
    })
    const build = './.cloudflare/output/v1/workers/default'
    yield* Cloudflare.Worker('Cms', {
      name: 'zhafir-web-staging',
      domain,
      workersDev: false,
      compatibility: { date: '2026-12-01', flags: ['nodejs_compat'] },
      main: build + '/bundle/entry.mjs',
      bundle: false,
      assets: build + '/assets',
      env: {
        DB: db,
        MEDIA: media,
        SESSION: session,
        CF_ACCESS_AUDIENCE: access.aud,
        EMDASH_SITE_URL: 'https://' + domain,
        EMDASH_ENCRYPTION_KEY: Config.Redacted('EMDASH_ENCRYPTION_KEY'),
      },
    })
    return { domain }
  }),
)
