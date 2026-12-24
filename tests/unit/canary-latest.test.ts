// Canary is never pinned: before every use galley brings it to the tip of its
// main and restarts a service still running an older copy, but it never
// replaces the code a running review is on, and never stops a program that is
// not Canary's service.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CANARY_SOURCE, canarySearch, latestCanary } from '../../src/engine/evidence.js'
import { awaitReview, ensureCanary } from '../../src/engine/literature.js'

const PORT = '18789'
const h = vi.hoisted(() => ({ calls: [] as string[][], up: true, live: false, reply: '', lsof: true, onUv: (): Error | null => null, search: [] as object[] }))
vi.mock('node:child_process', async (original) => {
  const { EventEmitter } = await import('node:events')
  return {
    ...(await original<typeof import('node:child_process')>()),
    execFile: (command: string, args: string[], ...rest: ((error: Error | null, out: string, err: string) => void)[]) => {
      h.calls.push([command, ...args])
      const error = command === 'uv' ? h.onUv() : command === 'lsof' && !h.lsof ? new Error('lsof: command not found') : null
      rest[rest.length - 1](error, command === 'lsof' ? '4242\n' : '', '')
    },
    spawn: (command: string, args: string[]) => {
      h.calls.push([command, ...args])
      if (args.includes('serve')) { h.up = true; return { pid: 777, unref: () => {} } }
      // The search sidecar: it answers each pass with the next reply.
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { end: () => setTimeout(() => { child.stdout.emit('data', JSON.stringify(h.search.shift())); child.emit('close', 0) }) } })
      return child
    },
  }
})

let home = ''
const main = CANARY_SOURCE.replace(/^git\+/, '')
const tool = () => join(home, '.local/share/uv/tools/canary')
const installed = (commit: string, from = main) => {
  const info = join(tool(), 'lib/python3.12/site-packages/canary-0.7.0.dist-info')
  mkdirSync(info, { recursive: true })
  writeFileSync(join(tool(), 'uv-receipt.toml'), `[tool]\nrequirements = [{ name = "canary", git = "${from}" }]\n`)
  writeFileSync(join(info, 'direct_url.json'), JSON.stringify({ url: main, vcs_info: { vcs: 'git', commit_id: commit } }))
}
const served = (pid: number, commit: string) => {
  mkdirSync(join(home, '.galley'), { recursive: true })
  writeFileSync(join(home, '.galley', `canary-service-${PORT}.json`), JSON.stringify({ pid, commit }))
}
const record = () => JSON.parse(readFileSync(join(home, '.galley', `canary-service-${PORT}.json`), 'utf8'))
const serves = () => h.calls.filter((c) => c.includes('serve'))

/** `work` run to its end, its waits passed in fake time. */
async function settled<T>(work: Promise<T>): Promise<T> {
  let done = false
  work.then(() => { done = true }, () => { done = true })
  while (!done) await vi.advanceTimersByTimeAsync(1000)
  return work
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'galley-canary-'))
  // Nothing of the host's Canary reaches the test: its home, its interpreter, its tools folder or its port.
  vi.stubEnv('HOME', home)
  vi.stubEnv('GALLEY_CANARY_PYTHON', undefined)
  vi.stubEnv('UV_TOOL_DIR', undefined)
  vi.stubEnv('CANARY_RUNS_PORT', PORT)
  vi.useFakeTimers()
  Object.assign(h, { calls: [], up: true, live: false, reply: '', lsof: true, onUv: () => { installed('bbb'); return null }, search: [] })
  vi.stubGlobal('fetch', async (url: string) => {
    if (!h.up) throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
    const body = h.reply || JSON.stringify(url.endsWith('/api/runs') ? { runs: [{ key: 'r1', live: h.live }] } : { status: 'done', live: false, answered: true })
    return { ok: true, status: 200, text: async () => body }
  })
  vi.spyOn(process, 'kill').mockImplementation(((pid: number, signal?: string | number) => {
    if (signal === 'SIGTERM') { h.calls.push(['kill', String(pid)]); h.up = false; return true }
    if (pid === 4243 || pid === 777) return true
    throw Object.assign(new Error('no such process'), { code: 'ESRCH' })
  }) as typeof process.kill)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(home, { recursive: true, force: true })
})

describe('Canary at the tip of its main', () => {
  it('upgrades Canary before use and restarts a service still on the older copy', async () => {
    installed('aaa')
    served(4243, 'aaa')
    await settled(ensureCanary())

    expect(h.calls).toContainEqual(['uv', 'tool', 'upgrade', 'canary'])
    expect(h.calls).toContainEqual(['lsof', '-t', `-iTCP:${PORT}`, '-sTCP:LISTEN'])
    expect(serves()).toHaveLength(1)
    expect(record()).toEqual({ pid: 777, commit: 'bbb' })
  })

  it('replaces a copy pinned to a commit, which an upgrade would keep, with one that follows main', async () => {
    installed('aaa', `${main}?rev=aaa`)
    await settled(ensureCanary())

    expect(h.calls).toContainEqual(['uv', 'tool', 'install', '--force', CANARY_SOURCE])
  })

  it('leaves Canary and its service as they are while a review runs on them', async () => {
    installed('aaa')
    served(4243, 'older')
    h.live = true
    await settled(ensureCanary())

    expect(h.calls).toEqual([])
    expect(record()).toEqual({ pid: 4243, commit: 'older' })
  })

  it('never stops another program on its port, and says the port is taken', async () => {
    installed('aaa')
    h.reply = '<html>a development server</html>'

    await expect(settled(ensureCanary())).rejects.toThrow(/does not answer as Canary's service/)
    expect(h.calls.filter((c) => c[0] === 'lsof' || c[0] === 'kill' || c.includes('serve'))).toEqual([])
  })

  it('leaves Canary as it is when its service does not answer in time', async () => {
    installed('aaa')
    vi.stubGlobal('fetch', async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') })

    expect(await settled(latestCanary())).toBe('aaa')
    expect(h.calls).toEqual([])
  })

  it('waits while another galley process changes Canary, and takes over a lock its process left behind', async () => {
    installed('aaa')
    const lock = join(home, '.galley', 'canary.lock')
    mkdirSync(join(home, '.galley'), { recursive: true })
    writeFileSync(lock, '4243')
    const upgrade = latestCanary()
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.calls).toEqual([])
    rmSync(lock)
    expect(await settled(upgrade)).toBe('bbb')

    writeFileSync(lock, '999999')
    await settled(latestCanary())
    expect(h.calls.filter((c) => c[0] === 'uv')).toHaveLength(2)
    expect(existsSync(lock)).toBe(false)
  })

  it('restarts an older service once when two reviews start together', async () => {
    installed('aaa')
    served(4243, 'aaa')
    await settled(Promise.all([ensureCanary(), ensureCanary()]))

    expect(serves()).toHaveLength(1)
  })

  it('takes no record of a service on another port for the service on its own', async () => {
    installed('aaa')
    await settled(ensureCanary())
    vi.stubEnv('CANARY_RUNS_PORT', '18790')
    h.calls = []
    await settled(ensureCanary())

    expect(h.calls).toContainEqual(['lsof', '-t', '-iTCP:18790', '-sTCP:LISTEN'])
  })

  it('goes on with an older service it cannot find to stop, and says so', async () => {
    installed('aaa')
    h.lsof = false

    expect(await settled(ensureCanary())).toMatch(/cannot stop it/)
    expect(h.calls.filter((c) => c[0] === 'kill' || c.includes('serve'))).toEqual([])
  })

  it('brings a review\'s service back only on the copy it ran, while that is the copy installed', async () => {
    installed('bbb')
    served(4244, 'aaa')
    h.up = false
    const review = awaitReview('k')
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    expect(serves()).toEqual([])

    served(4244, 'bbb')
    expect(await settled(review)).toEqual({ status: 'done', answered: true })
    expect(serves()).toHaveLength(1)
  })

  it('brings Canary to the tip of its main once a batch, so a later pass never loses what earlier passes found', async () => {
    installed('aaa')
    mkdirSync(join(tool(), 'bin'), { recursive: true })
    writeFileSync(join(tool(), 'bin', 'python3'), '')
    h.onUv = () => { installed('bbb'); h.onUv = () => new Error('github.com cannot be reached'); return null }
    const hit = { id: 'W1', doi: null, title: 'Soil', year: 2020, venue: null, type: null, authors: [], abstract: '', oa: null, url: null }
    const pass = (q2: boolean) => ({ progress: '', retry_not_before: null, queries: { q1: { matched: 1, status: 200, results: [hit], done: true }, q2: { matched: q2 ? 1 : null, status: q2 ? 200 : 429, results: q2 ? [hit] : [], done: q2 } } })
    h.search = [pass(false), pass(true)]
    const found = await settled(canarySearch(join(home, 'search'), 'q', [{ id: 'q1', search: 'soil volume' }, { id: 'q2', search: 'tree pits' }]))

    expect(Object.keys(found)).toEqual(['q1', 'q2'])
    expect(h.calls.filter((c) => c[0] === 'uv')).toHaveLength(1)
  })
})
