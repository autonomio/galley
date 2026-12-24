// Settings → Papers and This install over HTTP. Papers is what a new paper
// starts with: saved for the whole galley, it reaches the wizard through the
// engine's context, and each paper can still change any of it. This install is
// what galley runs on, read and never changed: the build, the seal for
// model-written code, and the tools a paper's run calls.
import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { arch, platform } from 'node:os'
import { join } from 'node:path'
import { canaryPython, installedCanary } from '../engine/evidence.js'
import { seal } from '../engine/sandbox.js'
import { PAPER_CHOICES, PAPER_DEFAULTS, paperDefaultsRevision, readPaperDefaults, savePaperDefaults, type PaperDefaults } from '../engine/settings.js'
import { fromAnotherSite } from './same-site.js'

export interface SettingsHandlerOptions {
  /** .galley-settings.json in the documents folder. */
  settings: string
  documents: string
  papers: string
  /** The engine the paper routes start; when it was built is when this galley was. */
  engine: string
  /** Where galley runs from, for the commit when it runs from a checkout. */
  root: string
}

export interface InstallTool { name: string; version: string | null; detail: string }

const VERSION = /\b\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?\b/

function version(command: string, args: string[], cwd?: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 10_000, maxBuffer: 64 * 1024, cwd }, (error, stdout, stderr) => {
      if (error) return resolve(null)
      resolve(String(stdout || stderr).trim())
    })
  })
}

async function install(options: SettingsHandlerOptions) {
  const tool = async (name: string, command: string, detail: string, args = ['--version']): Promise<InstallTool> => {
    const said = await version(command, args)
    return { name, version: said ? VERSION.exec(said)?.[0] ?? said.split('\n')[0].slice(0, 80) : null, detail }
  }
  const canary = installedCanary()
  const tools = await Promise.all([
    tool('pandoc', 'pandoc', 'Typesets the paper.'),
    tool('Typst', 'typst', 'Lays out its PDF.'),
    tool('Python', 'python3', 'Runs software evaluations and the sign-in terminal.'),
    tool('uv', 'uv', 'Makes Canary’s and the analyses’ Python environments.'),
    tool('git', 'git', 'Fetches Canary and the software a paper evaluates.'),
  ])
  tools.push({
    name: 'Canary',
    version: canary ? canary.slice(0, 12) : null,
    detail: canary ? 'The literature review (targeted), at the commit of its main installed.' : existsSync(canaryPython()) ? 'Installed from somewhere other than its main; brought to its main when a review starts.' : 'Installed from its main when a review first needs it.',
  })
  const built = existsSync(options.engine) ? statSync(options.engine).mtime.toISOString() : null
  const commit = existsSync(join(options.root, '.git')) ? (await version('git', ['rev-parse', '--short=12', 'HEAD'], options.root)) : null
  return {
    galley: { built, commit },
    node: process.version,
    platform: `${platform()} ${arch()}`,
    seal: seal(),
    documents: options.documents,
    papers: options.papers,
    tools,
  }
}

export function settingsHandler(options: SettingsHandlerOptions) {
  const read = () => readPaperDefaults(options.settings)
  const payload = (papers: PaperDefaults) => ({ revision: paperDefaultsRevision(papers), papers, builtins: PAPER_DEFAULTS, choices: PAPER_CHOICES })
  let installed: { at: number; answer: ReturnType<typeof install> } | null = null

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    const route = req.url?.split('?')[0] || '/'
    if (fromAnotherSite(req)) return send(403, { error: 'Settings are changed only from galley’s own pages.' })
    try {
      if (req.method === 'GET' && route === '/') return send(200, payload(read()))
      if (req.method === 'GET' && route === '/install') {
        // Asked once a minute at most: each answer runs every tool once.
        if (!installed || Date.now() - installed.at > 60_000) installed = { at: Date.now(), answer: install(options) }
        return send(200, await installed.answer)
      }
      if (req.method !== 'PUT' || route !== '/') return send(404, { error: 'Not found.' })
      if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Expected JSON.' })
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 16_384) return send(413, { error: 'Request too large.' })
      }
      const body = JSON.parse(raw) as { revision?: unknown; papers?: unknown }
      const current = read()
      if (body.revision !== paperDefaultsRevision(current)) return send(409, { error: 'The paper defaults changed in another tab.', current: payload(current) })
      if (!body.papers || typeof body.papers !== 'object' || Array.isArray(body.papers)) return send(400, { error: 'Send the defaults to change.' })
      return send(200, payload(savePaperDefaults(body.papers as Partial<PaperDefaults>, options.settings)))
    } catch (error) {
      return send(400, { error: error instanceof SyntaxError ? 'Expected JSON.' : (error as Error).message })
    }
  }
}
