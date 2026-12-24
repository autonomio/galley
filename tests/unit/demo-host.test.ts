// The demo host's routes (vite.config.ts): what an upload, an answer or a link reaches on disk, and that every
// request is answered.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, validateHeaderValue, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Plugin, UserConfigFnObject } from 'vite'
import { afterAll, expect, it, vi } from 'vitest'

// Its documents, papers and engine in a folder of the test's own, set before the host reads where they are.
const root = mkdtempSync(join(tmpdir(), 'galley-host-'))
vi.stubEnv('GALLEY_DIR', join(root, 'docs'))
vi.stubEnv('GALLEY_PAPERS', join(root, 'papers'))
vi.stubEnv('GALLEY_CLI', join(root, 'cli.js'))
const host = await import('../../vite.config.js')
mkdirSync(join(root, 'docs'))
writeFileSync(join(root, 'cli.js'), '')
afterAll(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }) })

type Handle = (req: IncomingMessage, res: ServerResponse, next: () => void) => void

/** One of the host's plugins on a server of its own, each route at its path as Vite mounts it. */
async function serve(name: string): Promise<{ base: string, port: number, close: () => void }> {
  const { plugins = [] } = (host.default as UserConfigFnObject)({ command: 'build', mode: 'test' })
  const routes: [string, Handle][] = []
  const mount = (plugins as Plugin[]).find((plugin) => plugin.name === name)!.configureServer as (server: unknown) => void
  mount({ middlewares: { use: (path: string, handle: Handle) => routes.push([path, handle]) } })
  const server = createServer((req, res) => {
    const route = routes.find(([path]) => req.url!.startsWith(`${path}/`))
    if (!route) { res.statusCode = 404; res.end(); return }
    req.url = req.url!.slice(route[0].length)
    route[1](req, res, () => { res.statusCode = 404; res.end() })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as { port: number }
  return { base: `http://127.0.0.1:${port}`, port, close: () => server.close() }
}

it('names a download in any script without breaking its header', () => {
  const header = host.attachment('trees-图表 "draft".zip')
  expect(() => validateHeaderValue('Content-Disposition', header)).not.toThrow()
  expect(header).toBe(`attachment; filename="trees-__ _draft_.zip"; filename*=UTF-8''trees-%E5%9B%BE%E8%A1%A8%20%22draft%22.zip`)
})

it('gives same-named uploads names of their own, whatever their case', () => {
  const taken = new Set<string>()
  expect(['survey.csv', 'survey.csv', 'Survey.csv', 'my data.csv', '..'].map((name) => host.ownName(name, taken))).toEqual(['survey.csv', 'survey-2.csv', 'Survey-3.csv', 'my_data.csv', '_'])
})

it('closes a citation choice only with letters it offers, and only while it is open', () => {
  const choice = { options: [{ letter: 'a' }] }
  expect(['a', 'z', 'a,z', 'auto', 'none', ''].map((answer) => host.answerable(choice, answer))).toEqual([true, false, false, true, true, false])
  expect(host.answerable({ ...choice, answered: { letters: ['a'] } }, 'a')).toBe(false)
})

it('finds a project the CLI made in a folder of its own name, as the document it opens as', async () => {
  mkdirSync(join(root, 'papers', 'Orchard Simulation'), { recursive: true })
  writeFileSync(join(root, 'papers', 'Orchard Simulation', 'state.json'), '{}')
  const { base, close } = await serve('galley-papers')
  try {
    expect((await fetch(`${base}/api/galley-papers/orchard-simulation/choices`)).status).toBe(200)
  } finally { close() }
})

it('answers a change of models whose body is not JSON, or whose families are not a list', async () => {
  mkdirSync(join(root, 'papers', 'trees'), { recursive: true })
  writeFileSync(join(root, 'papers', 'trees', 'paper.json'), '{}')
  const { base, close } = await serve('galley-papers')
  try {
    for (const body of ['{not json', '{"families":"claude,gpt"}']) {
      const response = await fetch(`${base}/api/galley-papers/trees/models`, { method: 'POST', body })
      expect([response.status, await response.text()]).toEqual([400, 'choose at least two model families'])
    }
  } finally { close() }
})

it('answers a world model upload cut off, and leaves no zip of it behind', async () => {
  const { port, close } = await serve('galley-papers')
  try {
    await new Promise<void>((done) => {
      const upload = request({ host: '127.0.0.1', port, method: 'POST', path: '/api/galley-papers/_world-model?name=wm.zip', headers: { 'Content-Length': '1000' } })
      upload.on('error', () => {}).on('close', done)
      upload.write('PK', () => setTimeout(() => upload.destroy(), 50))
    })
    await expect.poll(() => readdirSync(join(root, 'papers', '.uploads')).filter((name) => name.endsWith('.zip'))).toEqual([])
  } finally { close() }
})

it('lists the files of a project whose document is not here, and opens the list beside a document that is', async () => {
  mkdirSync(join(root, 'papers', 'shipped', 'out'), { recursive: true })
  writeFileSync(join(root, 'papers', 'shipped', 'state.json'), '{}')
  writeFileSync(join(root, 'papers', 'shipped', 'out', 'paper.pdf'), '%PDF')
  const { base, close } = await serve('galley-files')
  try {
    const alone = await fetch(`${base}/papers/shipped/`, { redirect: 'manual' })
    expect([alone.status, await alone.text()]).toEqual([200, expect.stringContaining('<a href="/papers/shipped/paper.pdf">paper.pdf</a>')])
    writeFileSync(join(root, 'docs', 'shipped.md'), '# Shipped\n')
    expect((await fetch(`${base}/papers/shipped/`, { redirect: 'manual' })).headers.get('location')).toBe('/?doc=shipped&view=files')
  } finally { close() }
})
