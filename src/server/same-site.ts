// Settings change what galley signs in with and how it writes, so only
// galley's own pages may change them. A browser says which site a request
// comes from: Sec-Fetch-Site, and the Origin of anything but a plain read.
// A request without either did not come from a browser page (a test, curl,
// the engine) and is taken as it is.
import type { IncomingMessage } from 'node:http'

export function fromAnotherSite(req: IncomingMessage): boolean {
  if (req.headers['sec-fetch-site'] === 'cross-site') return true
  const origin = req.headers.origin
  if (!origin) return false
  if (origin === 'null') return true
  try { return new URL(origin).host !== req.headers.host } catch { return true }
}
