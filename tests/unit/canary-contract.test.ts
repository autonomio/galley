// The recorded review (tests/fixtures/canary-review) against a live Canary: galley upgrades Canary to the tip of its
// main before every use, so a field galley reads can go while the tests built on the recording still pass. This fetches
// the recorded routes again and names every field galley reads that is gone. It is skipped when no Canary answers on
// galley's port, or when that Canary does not hold the recorded run, finished.
import { describe, expect, it } from 'vitest'
import { canaryPort } from '../../src/engine/evidence.js'
import { present, READS } from '../fixtures/canary-review/reads.js'
import { recorded, recording } from '../fixtures/canary-review/replay.js'

const { key, routes } = recording()
const url = (route: string) => `http://127.0.0.1:${canaryPort()}${route.replace('{key}', encodeURIComponent(key))}`

/** Why there is nothing to check against, or '' when a live Canary holds the recorded run, finished. */
async function unavailable(): Promise<string> {
  let response: Response
  try {
    response = await fetch(url('/api/runs/{key}'), { signal: AbortSignal.timeout(10_000) })
  } catch {
    return `no Canary answers on port ${canaryPort()}`
  }
  const run = await response.json().catch(() => null)
  if (response.status === 404 || run?.key !== key) return `the Canary on port ${canaryPort()} does not hold run ${key}`
  return run.live === false ? '' : `run ${key} has not finished`
}
const skip = await unavailable()

describe.skipIf(!!skip)(`Canary still returns what galley reads${skip ? ` (skipped: ${skip})` : ''}`, () => {
  it('keeps every field galley reads from the recorded routes', { timeout: 600_000 }, async () => {
    const gone: string[] = []
    for (const [route, file] of Object.entries(routes)) {
      const response = await fetch(url(route), { signal: AbortSignal.timeout(300_000) })
      if (!response.ok) {
        gone.push(`${route} answers HTTP ${response.status}`)
        continue
      }
      if (!file.endsWith('.json')) continue
      const live = await response.json()
      const kept = recorded(route)
      // Only what the recording holds is checked: a field galley falls back from may never have been there.
      for (const path of READS[route] ?? []) if (present(kept, path) && !present(live, path)) gone.push(`${route}: ${path}`)
    }
    expect(gone, `Canary no longer returns these fields galley reads; adapt galley, then re-record with npm run record:canary`).toEqual([])
  })
})
