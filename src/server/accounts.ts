// Settings → Accounts over HTTP, the way Poise's Settings does it: each model
// CLI's state from its own status command, and Connect, which runs the CLI's
// own login on a terminal under the account's row, one at a time. The page
// reads a terminal as a stream of JSON lines and writes to it with POSTs, so
// it needs nothing of the proxy in front of galley beyond plain HTTP. The
// OpenAlex key is written here and never read back.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { accountClis, accountEnv, accountHome, loginLabel, probeAccount, type AccountCli, type AccountState } from '../engine/accounts.js'
import { findOpenalexKey } from '../engine/evidence.js'
import type { Provider } from '../engine/model-catalog.js'
import { removeOpenalexKey, saveOpenalexKey } from '../engine/settings.js'
import { fromAnotherSite } from './same-site.js'
import { clampSize, TERMINAL_LIMITS, TerminalHost, type TerminalFrame, type TerminalSession } from './terminal.js'

export interface AccountsHandlerOptions {
  /** Where a key saved here is kept: .galley-openalex-key in the documents folder. */
  openalexKey: string
  terminals?: TerminalHost
  /** How often a running Antigravity sign-in asks agy whether it has signed in. */
  antigravityPollMs?: number
}

// What a status answer is good for: long enough that opening Settings twice
// asks each CLI once, short enough that a sign-in elsewhere shows soon.
const STATUS_MS = 15_000
// The browser draws the terminal with xterm.js.
const TERMINAL_ENV: NodeJS.ProcessEnv = { TERM: 'xterm-256color', COLORTERM: 'truecolor' }
const PING_MS = 15_000

export function accountsHandler(options: AccountsHandlerOptions) {
  const terminals = options.terminals ?? new TerminalHost()
  // Short, since agy's own app is open to whoever holds the terminal until it is closed.
  const pollMs = options.antigravityPollMs ?? 2_000
  const states = new Map<Provider, { at: number; state: Promise<AccountState> }>()

  const clis = () => accountClis()
  const isProvider = (value: string): value is Provider => Object.hasOwn(clis(), value)
  function state(provider: Provider, fresh = false): Promise<AccountState> {
    const known = states.get(provider)
    if (!fresh && known && Date.now() - known.at < STATUS_MS) return known.state
    const next = probeAccount(clis()[provider])
    states.set(provider, { at: Date.now(), state: next })
    return next
  }
  const terminalInfo = () => terminals.current()?.info ?? null
  const openalex = () => ({ source: findOpenalexKey(options.openalexKey)?.source ?? null })

  // agy goes on into its own app once it has signed in, so a sign-in that
  // started signed out is closed as soon as agy says it is signed in.
  function watchAntigravity(session: TerminalSession, cli: AccountCli): void {
    let asking = false
    const timer = setInterval(() => {
      if (asking || !session.running) return
      asking = true
      void probeAccount(cli).then((now) => {
        if (now.signedIn && session.running) session.close('Antigravity is signed in. galley closed agy, which goes on into its own app after signing in.', true)
      }).catch(() => { /* asked again at the next tick */ }).finally(() => { asking = false })
    }, pollMs)
    timer.unref()
    session.once('done', () => clearInterval(timer))
  }

  async function connect(provider: Provider, size: { cols?: unknown; rows?: unknown }) {
    const cli = clis()[provider]
    const before = await state(provider)
    if (!before.installed) throw new HttpError(409, before.detail ?? `${cli.cli} is not installed on the machine galley runs on.`)
    if (terminals.current()) throw new HttpError(409, 'A sign-in terminal is already open; finish or close it first.')
    const session = terminals.open(provider, loginLabel(cli), {
      command: cli.command, args: cli.login, env: accountEnv(cli, TERMINAL_ENV), cwd: accountHome(),
    }, clampSize(size.cols, size.rows) ?? undefined)
    // Whatever the login did, what the CLI says now is read again.
    session.once('done', () => states.delete(provider))
    if (provider === 'antigravity' && before.signedIn !== true) watchAntigravity(session, cli)
    return session
  }

  function stream(req: IncomingMessage, res: ServerResponse, session: TerminalSession): void {
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      // A proxy that buffers responses (nginx does unless told) would hold the sign-in link back.
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders()
    let open = true
    const write = (frame: TerminalFrame): boolean => {
      if (!open) return true
      const ok = res.write(`${JSON.stringify(frame)}\n`)
      if (frame.type === 'exit' || frame.type === 'end') { open = false; res.end() }
      return ok
    }
    const detach = session.attach(write, (resume) => res.once('drain', resume))
    // Without a word now and then, a proxy closes a stream that is waiting on the person.
    const ping = setInterval(() => write({ type: 'ping' }), PING_MS)
    const done = () => { clearInterval(ping); detach() }
    if (!open) return done()
    req.once('close', done)
    res.once('finish', done)
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    const url = new URL(req.url || '/', 'http://galley')
    const parts = url.pathname.split('/').filter(Boolean)
    try {
      if (fromAnotherSite(req)) return send(403, { error: 'Accounts are changed only from galley’s own pages.' })
      if (req.method === 'GET' && parts.length === 0) {
        const accounts = Object.values(clis()).map((cli) => ({ provider: cli.provider, name: cli.name, cli: cli.cli, login: loginLabel(cli) }))
        return send(200, { accounts, terminal: terminalInfo(), openalex: openalex(), idleMinutes: TERMINAL_LIMITS.idleMinutes })
      }
      if (req.method === 'GET' && parts.length === 1 && isProvider(parts[0])) {
        return send(200, { account: await state(parts[0], url.searchParams.has('fresh')) })
      }
      if (req.method === 'GET' && parts.length === 2 && parts[0] === 'terminal') {
        const session = terminals.get(parts[1])
        if (!session) return send(404, { error: 'That terminal has closed.' })
        return stream(req, res, session)
      }
      if (req.method === 'DELETE' && parts.length === 2 && parts[0] === 'terminal') {
        terminals.get(parts[1])?.close('Closed.')
        return send(200, { terminal: terminalInfo() })
      }
      if (req.method === 'DELETE' && parts.length === 1 && parts[0] === 'openalex') {
        removeOpenalexKey(options.openalexKey)
        return send(200, { openalex: openalex() })
      }
      if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Expected JSON.' })
      const body = await readJson(req, TERMINAL_LIMITS.inputBytes + 1024)
      if (req.method === 'POST' && parts.length === 2 && isProvider(parts[0]) && parts[1] === 'connect') {
        if (terminals.current()) return send(409, { error: 'A sign-in terminal is already open; finish or close it first.', terminal: terminalInfo() })
        const session = await connect(parts[0], body)
        return send(200, { terminal: session.info })
      }
      if (req.method === 'POST' && parts.length === 3 && parts[0] === 'terminal') {
        const session = terminals.get(parts[1])
        if (!session?.running) return send(409, { error: 'That terminal has closed.' })
        if (parts[2] === 'input' && typeof body.data === 'string' && Buffer.byteLength(body.data) <= TERMINAL_LIMITS.inputBytes) {
          session.input(body.data)
          return send(200, {})
        }
        const size = clampSize(body.cols, body.rows)
        if (parts[2] === 'resize' && size) {
          session.resize(size)
          return send(200, {})
        }
        return send(400, { error: 'Send input as text, or a size in whole columns and rows.' })
      }
      if (req.method === 'PUT' && parts.length === 1 && parts[0] === 'openalex') {
        if (typeof body.key !== 'string') return send(400, { error: 'Paste the key.' })
        saveOpenalexKey(body.key.trim(), options.openalexKey)
        return send(200, { openalex: openalex() })
      }
      return send(404, { error: 'Not found.' })
    } catch (error) {
      if (error instanceof HttpError) return send(error.status, { error: error.message })
      // Never the request's own words back: a key or a code may be in them.
      return send(400, { error: error instanceof SyntaxError ? 'Expected JSON.' : (error as Error).message })
    }
  }
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > limit) throw new HttpError(413, 'Request too large.')
  }
  const value: unknown = raw ? JSON.parse(raw) : {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Expected a JSON object.')
  return value as Record<string, unknown>
}
