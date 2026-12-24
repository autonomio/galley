// Canary in tests: a local server on a free port that answers galley's calls with the recorded review (README.md),
// and CANARY_RUNS_PORT, the port galley finds Canary's service on, pointed at it.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FIXTURE = dirname(fileURLToPath(import.meta.url))

export interface Recording {
  key: string
  question: string
  target_papers: number
  canary: { version: string; commit: string; engine_sources_matching: string }
  recorded_at: string
  /** The subject of each decision the recording added to the run. */
  decisions: string[]
  /** Each route, with {key} for the run's key, and the file its response is in. */
  routes: Record<string, string>
}

/** What the fixture recorded: its run, the Canary it ran on and where each route's response is. */
export const recording = (dir = FIXTURE): Recording => JSON.parse(readFileSync(join(dir, 'recording.json'), 'utf8'))

/** A route's recorded response: parsed JSON, or the text of the HTML report. */
export function recorded(route: string, dir = FIXTURE): any {
  const file = recording(dir).routes[route]
  if (!file) throw new Error(`The fixture holds no response for ${route}`)
  const text = readFileSync(join(dir, file), 'utf8')
  return file.endsWith('.json') ? JSON.parse(text) : text
}

export interface Replay {
  port: number
  key: string
  /** Every request galley made, in order, with its parsed body. */
  requests: { method: string; path: string; body: unknown }[]
  /** Stops the server and gives CANARY_RUNS_PORT back its value. */
  close: () => Promise<void>
}

/**
 * Serves the recording in place of Canary's service and points galley at it until closed. A review submitted to it is
 * the recorded one, and a decision sent to it is accepted, but neither changes what it answers: a test checks what
 * galley sent in `requests`. Anything the recording does not hold is a 404, as Canary answers one; so are the routes
 * `without` names, as an older Canary that lacks them answers.
 */
export async function replayCanary(dir = FIXTURE, { without = [] }: { without?: string[] } = {}): Promise<Replay> {
  const { key, routes } = recording(dir)
  const run = `/api/runs/${encodeURIComponent(key)}`
  const files = new Map(Object.entries(routes).filter(([route]) => !without.includes(route)).map(([route, file]) => [route.replace('{key}', encodeURIComponent(key)), file]))
  const requests: Replay['requests'] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const path = new URL(req.url ?? '/', 'http://replay').pathname
      const text = Buffer.concat(chunks).toString('utf8')
      let body: unknown = text || null
      try { body = text ? JSON.parse(text) : null } catch { /* kept as text */ }
      requests.push({ method: req.method ?? 'GET', path, body })
      const send = (status: number, data: string, type = 'application/json') => {
        res.writeHead(status, { 'Content-Type': type })
        res.end(data)
      }
      const file = req.method === 'GET' ? files.get(path) : undefined
      if (file) send(200, readFileSync(join(dir, file), 'utf8'), file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/json')
      else if (req.method === 'POST' && path === '/api/runs') send(201, JSON.stringify({ key, bundle: '' }))
      else if (req.method === 'POST' && path === `${run}/review-decisions`) send(200, JSON.stringify({ last_entry: `replay-${requests.length}` }))
      else send(404, JSON.stringify({ error: 'not found' }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const before = process.env.CANARY_RUNS_PORT
  process.env.CANARY_RUNS_PORT = String(port)
  return {
    port, key, requests,
    close: () => new Promise<void>((resolve) => {
      if (before === undefined) delete process.env.CANARY_RUNS_PORT
      else process.env.CANARY_RUNS_PORT = before
      // fetch keeps its connections open; closing them lets the server stop at once.
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
