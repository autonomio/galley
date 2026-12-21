// Settings → Accounts: what each CLI's status says, and a sign-in through the
// terminal from Connect to signed in, against stand-in CLIs that keep their
// sign-ins in a home of the test's own.
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { accountClis, firstLine, parseAgyModels, parseClaudeStatus, parseCodexStatus, probeAccount, versionOf } from '../../src/engine/accounts.js'
import { accountsHandler } from '../../src/server/accounts.js'

describe('what a CLI says of its sign-in', () => {
  it('reads Claude Code, Codex and agy, and nothing it cannot read', () => {
    expect(parseClaudeStatus('{"loggedIn":true,"authMethod":"claude.ai","email":"a@b.org","subscriptionType":"max"}'))
      .toEqual({ signedIn: true, identity: 'a@b.org', detail: 'Claude Max subscription' })
    expect(parseClaudeStatus('{"loggedIn":false,"authMethod":"none"}')).toEqual({ signedIn: false, identity: null, detail: null })
    expect(parseClaudeStatus('{"loggedIn":true,"authMethod":"console","email":"x\\u0007@b.org"}')).toEqual({ signedIn: true, identity: null, detail: 'Signed in with console' })
    expect(parseClaudeStatus('not json')).toBeNull()
    expect(parseCodexStatus('Logged in using ChatGPT')).toEqual({ signedIn: true, identity: null, detail: 'Signed in with ChatGPT' })
    expect(parseCodexStatus('Logged in using an API key - sk-***')?.detail).toBe('Signed in with an OpenAI API key')
    expect(parseCodexStatus('Not logged in')?.signedIn).toBe(false)
    expect(parseCodexStatus('something else')).toBeNull()
    expect(parseAgyModels('Fetching available models...\ngemini-4-carbon-high\tGemini 4\ngemini-4-hydrogen-medium\tGemini 4\n')?.detail).toBe('2 models listed')
    expect(parseAgyModels('Error: Please sign in to view available models.')?.signedIn).toBe(false)
    expect(parseAgyModels('Fetching available models...')).toBeNull()
    expect(versionOf('\u001b[1m2.1.353 (Claude Code)\u001b[0m')).toBe('2.1.353')
    expect(firstLine('\n  \u001b[31mfailed\u0007 here\u001b[0m\nmore')).toBe('failed here')
  })
})

const BIN = resolve('tests/fixtures/accounts/bin')

describe('signing in from Settings', () => {
  let home: string
  let server: Server
  let base: string
  const saved = { bin: process.env.GALLEY_ACCOUNT_BIN, home: process.env.GALLEY_ACCOUNT_HOME }

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), 'galley-accounts-'))
    process.env.GALLEY_ACCOUNT_BIN = BIN
    process.env.GALLEY_ACCOUNT_HOME = home
    const handler = accountsHandler({ openalexKey: join(home, '.galley-openalex-key'), antigravityPollMs: 100 })
    server = createServer((req, res) => void handler(req, res))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => {
    server.close()
    rmSync(home, { recursive: true, force: true })
    if (saved.bin === undefined) delete process.env.GALLEY_ACCOUNT_BIN; else process.env.GALLEY_ACCOUNT_BIN = saved.bin
    if (saved.home === undefined) delete process.env.GALLEY_ACCOUNT_HOME; else process.env.GALLEY_ACCOUNT_HOME = saved.home
  })

  const json = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => fetch(base + path, {
    method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })

  /** Reads a terminal's stream until `until` has been shown or it has ended. */
  async function read(id: string, until: (shown: string) => boolean): Promise<{ shown: string; final: { type: string; code?: number; message?: string; ok?: boolean } | null }> {
    const response = await fetch(`${base}/terminal/${id}`)
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    let shown = ''
    let pending = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return { shown, final: null }
      pending += value
      const lines = pending.split('\n')
      pending = lines.pop()!
      for (const line of lines) {
        const frame = JSON.parse(line)
        if (frame.type === 'output') shown += Buffer.from(frame.data, 'base64').toString('utf8')
        if (frame.type === 'exit' || frame.type === 'end') return { shown, final: frame }
      }
      if (until(shown)) { void reader.cancel(); return { shown, final: null } }
    }
  }

  it('reads each CLI where its sign-in is kept, and a missing one as not installed', async () => {
    expect((await probeAccount(accountClis().claude))).toMatchObject({ installed: true, version: '2.1.999', signedIn: false, login: 'claude auth login --claudeai' })
    expect((await probeAccount(accountClis().codex))).toMatchObject({ installed: true, signedIn: false, login: 'codex login --device-auth' })
    expect((await probeAccount(accountClis().antigravity))).toMatchObject({ installed: true, signedIn: false, login: 'agy' })
    const missing = { ...accountClis().claude, command: join(home, 'no-such-cli') }
    expect(await probeAccount(missing)).toMatchObject({ installed: false, signedIn: null })
  })

  it('runs Claude Code’s own login on a terminal, one at a time, and reads it signed in after', async () => {
    expect((await (await json('/')).json()).accounts.map((a: { provider: string }) => a.provider)).toEqual(['claude', 'codex', 'antigravity'])
    const { terminal } = await (await json('/claude/connect', 'POST', { cols: 100, rows: 30 })).json()
    expect(terminal).toMatchObject({ name: 'claude', title: 'claude auth login --claudeai' })
    const second = await json('/codex/connect', 'POST', {})
    expect(second.status).toBe(409)
    expect((await read(terminal.id, (shown) => shown.includes('Paste code here'))).shown).toContain('https://claude.ai/oauth/authorize')
    expect((await json(`/terminal/${terminal.id}/input`, 'POST', { data: 'fake-code\r' })).ok).toBe(true)
    // A page that reloads reads the whole terminal again, and how it ended.
    const { shown, final } = await read(terminal.id, () => false)
    expect(shown).toContain('Login successful.')
    expect(final).toEqual({ type: 'exit', code: 0 })
    expect((await (await json('/claude')).json()).account).toMatchObject({ signedIn: true, identity: 'writer@example.com', detail: 'Claude Max subscription' })
  })

  it('closes agy once it has signed in, since it goes on into its own app', async () => {
    const { terminal } = await (await json('/antigravity/connect', 'POST', {})).json()
    await read(terminal.id, (shown) => shown.includes('Continue with Google'))
    await json(`/terminal/${terminal.id}/input`, 'POST', { data: '\r' })
    const { final } = await read(terminal.id, () => false)
    expect(final).toMatchObject({ type: 'end', ok: true })
    expect(final?.message).toContain('Antigravity is signed in')
  })

  it('refuses another site, and keeps the OpenAlex key to itself', async () => {
    expect((await json('/codex/connect', 'POST', {}, { Origin: 'https://elsewhere.example' })).status).toBe(403)
    expect((await json('/codex/connect', 'POST', {}, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403)
    expect((await json('/openalex', 'PUT', { key: 'not a key' })).status).toBe(400)
    const key = 'oa-test-key-0123456789'
    const answer = await (await json('/openalex', 'PUT', { key })).text()
    expect(answer).not.toContain(key)
    expect(JSON.parse(answer).openalex.source).toBe('settings')
    expect(await (await json('/')).text()).not.toContain(key)
    expect((await (await json('/openalex', 'DELETE')).json()).openalex.source).not.toBe('settings')
  })
})
