// Settings → This install: what this galley runs on, read and never changed
// here. The build says whether a merge has reached it; the seal, whether code
// a model writes can run; the tools, what a paper's run will call.
import type { InstallTool } from '../src/server/settings.js'
import { button, element, request, type Section, type SectionContext } from './settings-ui.js'

interface Install {
  galley: { built: string | null; commit: string | null }
  node: string
  platform: string
  seal: 'bwrap' | 'sandbox-exec' | null
  documents: string
  papers: string
  tools: InstallTool[]
}

const SEALS = {
  bwrap: 'Sealed with bubblewrap: no network, and it writes only to its own folder.',
  'sandbox-exec': 'Sealed with sandbox-exec: no network, and it writes only to its own folder.',
  none: 'Neither sandbox-exec nor a bubblewrap that can start is here, so galley runs no model-written code: the analyses and simulations that would run it say so and the paper goes on without them.',
}

export const INSTALL: Section = {
  key: 'install',
  name: 'This install',
  what: 'What this galley runs on: its build, how it seals off code a model writes, and the tools a paper’s run calls.',
  rows: [
    { key: 'build', label: 'Build', text: 'version commit built engine merge' },
    { key: 'runtime', label: 'Runs on', text: 'node platform machine' },
    { key: 'folders', label: 'Folders', text: 'documents papers data where kept' },
    { key: 'seal', label: 'Sandbox', text: 'seal bubblewrap sandbox-exec model-written code analysis' },
    { key: 'tools', label: 'Tools', text: 'pandoc typst python uv git canary versions' },
  ],
  mount,
}

function mount(ctx: SectionContext): void {
  const { body } = ctx
  const note = (text: string, mono = false) => element('span', mono ? 'gms-code' : 'gms-note', text)

  function render(install: Install): void {
    body.replaceChildren()
    const galley = ctx.group('Galley')
    const built = install.galley.built ? new Date(install.galley.built).toLocaleString() : 'not built: npm run build'
    ctx.row(galley, 'build', 'Build', 'When this galley’s engine was built, which a merge to main rebuilds within minutes in production.').control
      .append(note(`Engine built ${built}`), ...(install.galley.commit ? [note(`commit ${install.galley.commit}`, true)] : []))
    ctx.row(galley, 'runtime', 'Runs on', 'The machine the paper engine and the model CLIs run on.').control.append(note(`${install.platform} · Node ${install.node}`))
    const folders = ctx.row(galley, 'folders', 'Folders', 'Where documents and papers are kept, on the machine galley runs on.').control
    folders.append(note(`Documents: ${install.documents}`, true), note(`Papers: ${install.papers}`, true))

    const sealRow = ctx.row(ctx.group('Model-written code'), 'seal', 'Sandbox', 'How the analyses and simulations a model writes are run.')
    sealRow.control.append(note(SEALS[install.seal ?? 'none']))
    if (!install.seal) sealRow.status.className = 'gms-status is-error'

    const tools = ctx.group('Tools')
    for (const tool of install.tools) {
      const { control } = ctx.row(tools, `tool-${tool.name.toLowerCase()}`, tool.name, tool.detail)
      control.append(tool.version ? note(tool.version, true) : note(tool.name === 'Canary' ? 'Not installed yet' : 'Not found'))
    }
    ctx.index([...INSTALL.rows, ...install.tools.map((tool) => ({ key: `tool-${tool.name.toLowerCase()}`, label: tool.name, text: tool.detail }))])
    ctx.filter()
  }

  async function open(): Promise<void> {
    body.replaceChildren(element('p', 'gms-note', 'Reading what this galley runs on…'))
    try {
      const { response, data } = await request<Install>('/api/galley-settings/install', 'GET', undefined, ctx.signal)
      if (!response.ok) throw new Error(data.error ?? 'What this galley runs on could not be read.')
      render(data)
    } catch (error) {
      if (ctx.signal.aborted) return
      body.replaceChildren(element('p', 'gms-status is-error', (error as Error).message), button('Retry', () => void open()))
    }
  }
  void open()
}
