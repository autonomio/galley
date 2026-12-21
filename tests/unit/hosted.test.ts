// The hosted image serves the demo host with `vite preview`. A route that only
// `npm run dev` mounts is a feature production never has: that is how
// galley.autonom.io ran for weeks with no paper engine behind it.
import type { Plugin, UserConfigFnObject } from 'vite'
import { expect, it } from 'vitest'
import config from '../../vite.config.js'

it('mounts every route of the dev host in the hosted image too', () => {
  const { plugins = [] } = (config as UserConfigFnObject)({ command: 'build', mode: 'production' })
  const mounted = (plugins as Plugin[]).filter((plugin) => plugin.configureServer)
  expect(mounted.length).toBeGreaterThan(1)
  for (const plugin of mounted) expect(plugin.configurePreviewServer, plugin.name).toBeTruthy()
})
