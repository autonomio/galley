// Canary is never pinned: before every use galley brings it to the tip of its
// main and restarts a service still running an older copy, but it never
// replaces the code a running review is on.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CANARY_SOURCE } from '../../src/engine/evidence.js'
import { ensureCanary } from '../../src/engine/literature.js'

const h = vi.hoisted(() => ({ calls: [] as string[][], up: true, live: false, onUv: () => {} }))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: (command: string, args: string[], ...rest: ((error: Error | null, out: string, err: string) => void)[]) => {
    h.calls.push([command, ...args])
    if (command === 'uv') h.onUv()
    rest[rest.length - 1](null, command === 'lsof' ? '4242\n' : '', '')
  },
  spawn: (command: string, args: string[]) => { h.calls.push([command, ...args]); h.up = true; return { pid: 777, unref: () => {} } },
}))

let home = ''
const before = process.env.HOME
const main = CANARY_SOURCE.replace(/^git\+/, '')
const installed = (commit: string, from = main) => {
  const tool = join(home, '.local/share/uv/tools/canary')
  const info = join(tool, 'lib/python3.12/site-packages/canary-0.7.0.dist-info')
  mkdirSync(info, { recursive: true })
  writeFileSync(join(tool, 'uv-receipt.toml'), `[tool]\nrequirements = [{ name = "canary", git = "${from}" }]\n`)
  writeFileSync(join(info, 'direct_url.json'), JSON.stringify({ url: main, vcs_info: { vcs: 'git', commit_id: commit } }))
}
const served = (pid: number, commit: string) => {
  mkdirSync(join(home, '.galley'), { recursive: true })
  writeFileSync(join(home, '.galley', 'canary-service.json'), JSON.stringify({ pid, commit }))
}
const record = () => JSON.parse(readFileSync(join(home, '.galley', 'canary-service.json'), 'utf8'))

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'galley-canary-'))
  process.env.HOME = home
  Object.assign(h, { calls: [], up: true, live: false, onUv: () => installed('bbb') })
  vi.stubGlobal('fetch', async (url: string) => {
    if (!h.up) throw new Error('connection refused')
    return { ok: true, text: async () => '{}', json: async () => ({ runs: [{ key: 'r1', live: h.live }] }) }
  })
  vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal?: string | number) => {
    if (signal === 'SIGTERM') { h.up = false; return true }
    if (pid === 4243 || pid === 777) return true
    throw Object.assign(new Error('no such process'), { code: 'ESRCH' })
  }) as typeof process.kill)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  process.env.HOME = before
  rmSync(home, { recursive: true, force: true })
})

describe('Canary at the tip of its main', () => {
  it('upgrades Canary before use and restarts a service still on the older copy', async () => {
    installed('aaa')
    served(4243, 'aaa')
    await ensureCanary()

    expect(h.calls).toContainEqual(['uv', 'tool', 'upgrade', 'canary'])
    expect(h.calls).toContainEqual(['lsof', '-t', '-iTCP:8789', '-sTCP:LISTEN'])
    expect(h.calls.some((c) => c.includes('serve'))).toBe(true)
    expect(record()).toEqual({ pid: 777, commit: 'bbb' })
  })

  it('replaces a copy pinned to a commit, which an upgrade would keep, with one that follows main', async () => {
    installed('aaa', `${main}?rev=aaa`)
    await ensureCanary()

    expect(h.calls).toContainEqual(['uv', 'tool', 'install', '--force', CANARY_SOURCE])
  })

  it('leaves Canary and its service as they are while a review runs on them', async () => {
    installed('aaa')
    served(4243, 'older')
    h.live = true
    await ensureCanary()

    expect(h.calls).toEqual([])
    expect(record()).toEqual({ pid: 4243, commit: 'older' })
  })
})
