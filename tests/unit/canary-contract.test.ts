// The recorded review (tests/fixtures/canary-review) against a live Canary: galley upgrades Canary to the tip of its
// main before every use, so a field galley reads can go while the tests built on the recording still pass. This fetches
// the recorded routes again and names every field galley reads that is gone, and every name it finds its way through
// Canary's methods appendix by. It is skipped when no Canary answers on galley's port, or when that Canary does not
// hold the recorded run, finished.
import { describe, expect, it } from 'vitest'
import { canaryPort } from '../../src/engine/evidence.js'
import { CANARY_RECORD } from '../../src/engine/literature.js'
import { checklistFigures } from '../../src/engine/prisma.js'
import { labels, present, READS } from '../fixtures/canary-review/reads.js'
import { recorded, recording } from '../fixtures/canary-review/replay.js'

const { key, routes } = recording()
const url = (route: string) => `http://127.0.0.1:${canaryPort()}${route.replace('{key}', encodeURIComponent(key))}`
const METHODS = `/api/runs/{key}/${CANARY_RECORD.routes.methods}`
const CHECKLIST = `/api/runs/{key}/${CANARY_RECORD.routes.checklist}`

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
  it('keeps every field galley reads from the recorded routes, and every name it finds its way by', { timeout: 600_000 }, async () => {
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
      // A part, entry or flow row galley looks for by name, renamed, is gone as a field is.
      if (route === METHODS) for (const name of labels(kept)) if (!labels(live).includes(name)) gone.push(`${route}: ${name}`)
      // The abstract's figures are read from the wording of Canary's answers: one read otherwise is a name gone too.
      if (route === CHECKLIST) {
        const was = checklistFigures(kept), now = checklistFigures(live)
        for (const [figure, value] of Object.entries(was)) if (now[figure] !== value) gone.push(`${route}: galley reads {{${figure}}} as "${now[figure] ?? 'nothing'}", not "${value}"`)
      }
    }
    expect(gone, `Canary no longer returns these fields and names galley reads; adapt galley, then re-record with npm run record:canary`).toEqual([])
  })
})
