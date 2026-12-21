// Settings → Accounts, as Poise's Settings signs its agent CLIs in: one row
// per model CLI with what it is signed in as, its state and its version, and
// Connect, which opens the CLI's own sign-in in a terminal under the row, one
// terminal at a time. The CLI keeps the sign-in where it always does; galley
// only asks it, afterwards, whether it is signed in. The OpenAlex key is
// written here and never shown again.
import type { AccountState } from '../src/engine/accounts.js'
import type { OpenalexKeySource } from '../src/engine/evidence.js'
import type { Provider } from '../src/engine/model-catalog.js'
import type { TerminalPanel } from './terminal-panel.js'
import { button, element, request, savedAt, type Section, type SectionContext } from './settings-ui.js'

interface Listed { provider: Provider; name: string; cli: string; login: string }
interface Overview {
  accounts: Listed[]
  terminal: { id: string; name: string; title: string } | null
  openalex: { source: OpenalexKeySource | null }
  idleMinutes: number
}

const URL_PATH = '/api/galley-accounts'
const FAMILY: Record<Provider, string> = { claude: 'Claude', codex: 'GPT', antigravity: 'Gemini' }
const SOURCES: Record<OpenalexKeySource | 'none', string> = {
  settings: 'A key saved here is in use.',
  environment: 'The key in OPENALEX_API_KEY is in use.',
  home: 'The key in ~/.env is in use.',
  canary: 'The key in Canary’s settings is in use.',
  none: 'No key: one search a claim, about 100 searches a day.',
}

export const ACCOUNTS: Section = {
  key: 'accounts',
  name: 'Accounts',
  what: 'The accounts galley writes with: the three model CLIs, and the key for literature search.',
  rows: [
    { key: 'claude', label: 'Anthropic', text: 'Claude Code sign in connect reconnect login account' },
    { key: 'codex', label: 'OpenAI', text: 'Codex ChatGPT GPT sign in connect reconnect login account' },
    { key: 'antigravity', label: 'Google', text: 'Antigravity agy Gemini sign in connect reconnect login account' },
    { key: 'openalex', label: 'OpenAlex', text: 'API key literature search Canary' },
  ],
  mount,
}

function describe(state: AccountState | undefined): { line: string; tone: string } {
  if (!state) return { line: 'Checking…', tone: '' }
  if (!state.installed) return { line: 'Not installed', tone: 'is-error' }
  if (state.signedIn) return { line: state.identity ? `Signed in as ${state.identity}` : 'Signed in', tone: 'is-saved' }
  if (state.signedIn === false) return { line: 'Not signed in', tone: 'is-error' }
  return { line: 'Could not tell whether it is signed in', tone: 'is-error' }
}

function mount(ctx: SectionContext): void {
  const { body } = ctx
  let overview: Overview
  const states = new Map<Provider, AccountState>()
  let terminal: TerminalPanel | null = null
  let openFor: Provider | null = null
  let opening = false
  const busy = () => opening || !!terminal?.running
  ctx.signal.addEventListener('abort', () => terminal?.detach())

  async function check(provider: Provider, fresh = false): Promise<void> {
    states.delete(provider)
    paint(provider)
    try {
      const { response, data } = await request<{ account: AccountState }>(`${URL_PATH}/${provider}${fresh ? '?fresh' : ''}`, 'GET', undefined, ctx.signal)
      if (!response.ok) throw new Error(data.error ?? 'The account could not be checked.')
      states.set(provider, data.account)
    } catch (error) {
      if (ctx.signal.aborted) return
      ctx.notice(provider, `Could not check: ${(error as Error).message}`, 'is-error')
    }
    paint(provider)
  }

  function paint(provider: Provider): void {
    const row = body.querySelector<HTMLElement>(`[data-setting="${provider}"]`)
    if (!row) return
    const listed = overview.accounts.find((account) => account.provider === provider)!
    const state = states.get(provider)
    const { line, tone } = describe(state)
    const head = row.querySelector<HTMLElement>('.gms-account')!
    const said = element('span', `gms-state ${tone}`, line)
    const meta = [state?.version ? `${listed.cli} ${state.version}` : listed.cli, state?.detail].filter(Boolean).join(' · ')
    const connect = button(state?.signedIn ? 'Reconnect' : 'Connect', () => void connectTo(provider), 'gms-ghost')
    connect.setAttribute('aria-label', `${state?.signedIn ? 'Reconnect' : 'Connect'} ${listed.name}`)
    connect.title = `Opens a sign-in terminal: ${listed.login}`
    connect.disabled = busy() || !state || !state.installed
    head.replaceChildren(element('span', 'gms-account-state', ''), connect)
    head.firstElementChild!.append(said, element('span', 'gms-note', meta))
  }
  const paintAll = () => overview.accounts.forEach((account) => paint(account.provider))

  async function attach(info: NonNullable<Overview['terminal']>, provider: Provider): Promise<void> {
    const slot = body.querySelector<HTMLElement>(`[data-setting="${provider}"] .gms-term`)
    if (!slot) return
    const { openTerminal } = await import('./terminal-panel.js')
    if (ctx.signal.aborted) return
    const panel = openTerminal({
      id: info.id, title: info.title,
      // Whatever the login did, the row says what the CLI says now.
      onEnd: () => { paintAll(); void check(provider, true) },
      onDispose: () => { if (terminal === panel) { terminal = null; openFor = null } ; paintAll() },
    })
    terminal = panel
    openFor = provider
    slot.append(panel.element)
    panel.element.scrollIntoView({ block: 'nearest' })
    paintAll()
  }

  async function connectTo(provider: Provider): Promise<void> {
    if (busy()) {
      ctx.notice(provider, 'A sign-in terminal is already open; finish or close it first.', 'is-error')
      terminal?.focus()
      return
    }
    terminal?.detach()
    opening = true
    paintAll()
    ctx.notice(provider, '')
    try {
      const { response, data } = await request<{ terminal: NonNullable<Overview['terminal']> }>(`${URL_PATH}/${provider}/connect`, 'POST', { cols: 80, rows: 24 }, ctx.signal)
      if (!response.ok) throw new Error(data.error ?? 'The sign-in could not start.')
      await attach(data.terminal, provider)
    } catch (error) {
      if (!ctx.signal.aborted) ctx.notice(provider, `Could not open the terminal: ${(error as Error).message}`, 'is-error')
    } finally {
      opening = false
      if (!ctx.signal.aborted) paintAll()
    }
  }

  function openalexRow(group: HTMLElement): void {
    const { control } = ctx.row(group, 'openalex', 'OpenAlex',
      'Canary and galley search OpenAlex for a paper’s literature. With a key, each claim gets two searches and the day ten times the budget. A free key comes from openalex.org; once saved here it is never shown again.')
    const form = element('form', 'gms-line')
    const input = element('input', 'gms-input')
    input.type = 'password'
    input.autocomplete = 'off'
    input.id = 'gms-openalex'
    input.setAttribute('aria-label', 'OpenAlex API key')
    const source = overview.openalex.source
    input.placeholder = source === 'settings' ? 'Saved; paste a key to replace it' : 'Paste a key'
    const save = element('button', 'gms-ghost', 'Save key')
    save.type = 'submit'
    form.append(input, save)
    control.append(form)
    if (source === 'settings') {
      control.append(button('Remove the saved key', async () => {
        const { response, data } = await request<{ openalex: Overview['openalex'] }>(`${URL_PATH}/openalex`, 'DELETE', undefined, ctx.signal)
        if (!response.ok) { ctx.notice('openalex', `Not removed: ${data.error ?? response.statusText}`, 'is-error'); return }
        overview.openalex = data.openalex
        render()
        ctx.notice('openalex', `Removed ${savedAt()}. ${SOURCES[data.openalex.source ?? 'none']}`, 'is-saved')
      }, 'gms-link'))
    }
    ctx.notice('openalex', SOURCES[source ?? 'none'], source ? '' : 'is-error')
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      const key = input.value.trim()
      if (!key) { ctx.notice('openalex', 'Paste the key first.', 'is-error'); return }
      save.disabled = true
      ctx.notice('openalex', 'Saving…')
      try {
        const { response, data } = await request<{ openalex: Overview['openalex'] }>(`${URL_PATH}/openalex`, 'PUT', { key }, ctx.signal)
        if (!response.ok) throw new Error(data.error ?? 'The key could not be saved.')
        overview.openalex = data.openalex
        render()
        ctx.notice('openalex', `Saved ${savedAt()} · the next search uses it`, 'is-saved')
      } catch (error) {
        if (!ctx.signal.aborted) ctx.notice('openalex', `Not saved: ${(error as Error).message}`, 'is-error')
      } finally {
        input.value = ''
        save.disabled = false
      }
    })
  }

  function render(): void {
    // A running terminal is moved, not ended, when the rows are drawn again.
    const kept = terminal?.element
    body.replaceChildren()
    const models = ctx.group('Model accounts')
    for (const account of overview.accounts) {
      const { control } = ctx.row(models, account.provider, account.name,
        `${account.cli} answers for every role a ${FAMILY[account.provider]} model has. Connect runs its own sign-in, ${account.login}, on the machine galley runs on, in a terminal under this row.`, true)
      control.append(element('div', 'gms-account'), element('div', 'gms-term'))
      paint(account.provider)
    }
    if (kept && openFor) body.querySelector(`[data-setting="${openFor}"] .gms-term`)?.append(kept)
    openalexRow(ctx.group('Literature search'))
    body.append(element('p', 'gms-foot', `Each CLI keeps its own sign-in in the home of the machine galley runs on, and galley never reads it. Everyone who uses this galley writes with these accounts. A sign-in terminal closes after ${overview.idleMinutes} idle minutes.`))
    ctx.filter()
  }

  async function open(): Promise<void> {
    body.replaceChildren(element('p', 'gms-note', 'Loading…'))
    try {
      const { response, data } = await request<Overview>(URL_PATH, 'GET', undefined, ctx.signal)
      if (!response.ok) throw new Error(data.error ?? 'The accounts could not be read.')
      overview = data
      render()
      for (const account of overview.accounts) void check(account.provider)
      // A sign-in still running, from before a reload or from another tab, is shown again where it belongs.
      if (overview.terminal && overview.accounts.some((a) => a.provider === overview.terminal!.name)) await attach(overview.terminal, overview.terminal.name as Provider)
    } catch (error) {
      if (ctx.signal.aborted) return
      body.replaceChildren(element('p', 'gms-status is-error', (error as Error).message), button('Retry', () => void open()))
    }
  }
  void open()
}
