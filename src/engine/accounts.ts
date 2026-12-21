// The model accounts galley writes with, read the way Poise and Milfoil read
// them: each CLI's own status command says whether it is signed in, and its
// own login signs it in. galley never reads a CLI's credentials; they stay
// wherever that CLI keeps them, in the home of the machine galley runs on.
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Provider } from './model-catalog.js'
import { cliEnv, codexBin } from './models.js'
import type { Family } from './types.js'

export interface AccountCli {
  provider: Provider
  family: Family
  /** Who the account is with, and the CLI that holds it. */
  name: string
  cli: string
  command: string
  /** The CLI's own login, run in a sign-in terminal. */
  login: readonly string[]
  /** Its own status command, answered without signing anything in. */
  status: readonly string[]
  statusTimeoutMs: number
}

export interface SignIn {
  /** null when the CLI's answer says neither. */
  signedIn: boolean | null
  /** The account name the status command prints, and nothing more. */
  identity: string | null
  detail: string | null
}

export interface AccountState extends SignIn {
  provider: Provider
  name: string
  cli: string
  /** The login as the person reads it. */
  login: string
  installed: boolean
  version: string | null
}

// GALLEY_ACCOUNT_BIN and GALLEY_ACCOUNT_HOME stand a test's CLIs, and the home
// they keep their sign-ins in, in for the real ones; nothing else sets them.
const bin = (name: string) => process.env.GALLEY_ACCOUNT_BIN ? join(process.env.GALLEY_ACCOUNT_BIN, name) : name

/** The home the CLIs keep their sign-ins in: galley's own. */
export const accountHome = (): string => process.env.GALLEY_ACCOUNT_HOME || homedir()

export function accountClis(): Record<Provider, AccountCli> {
  return {
    claude: { provider: 'claude', family: 'claude', name: 'Anthropic', cli: 'Claude Code', command: bin('claude'), login: ['auth', 'login', '--claudeai'], status: ['auth', 'status', '--json'], statusTimeoutMs: 10_000 },
    codex: { provider: 'codex', family: 'gpt', name: 'OpenAI', cli: 'Codex', command: process.env.GALLEY_ACCOUNT_BIN ? bin('codex') : codexBin(), login: ['login', '--device-auth'], status: ['login', 'status'], statusTimeoutMs: 10_000 },
    // agy has no login subcommand: started signed out, it opens its sign-in
    // screen. It has no status command either, so its catalog stands in: it
    // lists models only to an account that is signed in.
    antigravity: { provider: 'antigravity', family: 'gemini', name: 'Google', cli: 'Antigravity', command: bin('agy'), login: [], status: ['models'], statusTimeoutMs: 30_000 },
  }
}

/** The environment a CLI's login and status run in: the one its model calls run in (models.ts). */
export function accountEnv(cli: AccountCli, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...cliEnv(cli.family), ...extra }
  if (process.env.GALLEY_ACCOUNT_HOME) env.HOME = process.env.GALLEY_ACCOUNT_HOME
  return env
}

export const loginLabel = (cli: AccountCli): string => [cli.provider === 'codex' ? 'codex' : cli.command.split('/').pop()!, ...cli.login].join(' ')

const VERSION = /\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g
const CONTROL = /[\u0000-\u001f\u007f]/

export const versionOf = (output: string): string | null => VERSION.exec(output.replace(ANSI, ''))?.[0] ?? null

/** One line of a CLI's own words, short and printable. */
export function firstLine(value: string): string {
  const first = value.replace(ANSI, '').split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? ''
  const printable = [...first].filter((char) => !CONTROL.test(char)).join('')
  return printable.length > 200 ? `${printable.slice(0, 199)}…` : printable
}

/** `claude auth status --json`, which answers on stdout signed in or not, exiting 1 when not. */
export function parseClaudeStatus(stdout: string): SignIn | null {
  let value: unknown
  try { value = JSON.parse(stdout) } catch { return null }
  if (!value || typeof value !== 'object' || typeof (value as { loggedIn?: unknown }).loggedIn !== 'boolean') return null
  const status = value as { loggedIn: boolean; authMethod?: unknown; email?: unknown; subscriptionType?: unknown }
  if (!status.loggedIn) return { signedIn: false, identity: null, detail: null }
  const email = typeof status.email === 'string' && status.email.length <= 254 && !CONTROL.test(status.email) ? status.email : null
  const plan = typeof status.subscriptionType === 'string' && /^[a-z0-9_-]{1,40}$/i.test(status.subscriptionType) ? status.subscriptionType : null
  const detail = status.authMethod === 'claude.ai'
    ? plan ? `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)} subscription` : 'Claude subscription'
    : typeof status.authMethod === 'string' && /^[a-z0-9._-]{1,40}$/i.test(status.authMethod) ? `Signed in with ${status.authMethod}` : null
  return { signedIn: true, identity: email, detail }
}

/** `codex login status`, which answers on stderr and names no account; a key it shows masked is never repeated. */
export function parseCodexStatus(output: string): SignIn | null {
  if (/^Logged in using ChatGPT\b/m.test(output)) return { signedIn: true, identity: null, detail: 'Signed in with ChatGPT' }
  if (/^Logged in using an API key\b/m.test(output)) return { signedIn: true, identity: null, detail: 'Signed in with an OpenAI API key' }
  if (/^Not logged in\b/m.test(output)) return { signedIn: false, identity: null, detail: null }
  return null
}

/** `agy models`: the catalog of a signed-in account, or a request to sign in. */
export function parseAgyModels(output: string): SignIn | null {
  const models = output.split('\n').filter((line) => /^gemini-[a-z0-9.-]+\t/.test(line)).length
  if (models) return { signedIn: true, identity: null, detail: `${models} model${models === 1 ? '' : 's'} listed` }
  if (/\bsign in\b|not signed in|unauthenticated/i.test(output)) return { signedIn: false, identity: null, detail: null }
  return null
}

const PARSE: Record<Provider, (stdout: string, stderr: string) => SignIn | null> = {
  claude: (stdout) => parseClaudeStatus(stdout),
  codex: (stdout, stderr) => parseCodexStatus(`${stderr}\n${stdout}`),
  antigravity: (stdout, stderr) => parseAgyModels(`${stdout}\n${stderr}`),
}

interface Ran { stdout: string; stderr: string; code: number | string | null; killed: boolean }

function run(cli: AccountCli, args: readonly string[], timeout: number): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(cli.command, args, { env: accountEnv(cli), cwd: accountHome(), timeout, maxBuffer: 256 * 1024, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      const failed = error as (NodeJS.ErrnoException & { killed?: boolean }) | null
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code: failed ? (failed.code ?? null) : 0, killed: !!failed?.killed })
    })
  })
}

/** One CLI: whether it is installed, its version, and whether it is signed in. */
export async function probeAccount(cli: AccountCli): Promise<AccountState> {
  const known = { provider: cli.provider, name: cli.name, cli: cli.cli, login: loginLabel(cli) }
  const version = await run(cli, ['--version'], 10_000)
  if (version.code === 'ENOENT') {
    return { ...known, installed: false, version: null, signedIn: null, identity: null, detail: `${cli.cli} is not installed on the machine galley runs on.` }
  }
  const status = await run(cli, cli.status, cli.statusTimeoutMs)
  const read = PARSE[cli.provider](status.stdout, status.stderr)
  const command = `${loginLabel({ ...cli, login: cli.status })}`
  const unread = status.killed ? `\`${command}\` did not answer within ${cli.statusTimeoutMs / 1000} seconds.`
    : firstLine(status.stderr || status.stdout) ? `\`${command}\`: ${firstLine(status.stderr || status.stdout)}` : `\`${command}\` gave no answer galley can read.`
  return { ...known, installed: true, version: versionOf(version.stdout || version.stderr), ...(read ?? { signedIn: null, identity: null, detail: unread }) }
}

export const probeAccounts = (): Promise<AccountState[]> => Promise.all(Object.values(accountClis()).map(probeAccount))
