// The paper button: it asks whether the document on screen has a project, and opens that document's window, with
// that document's seed, even when another document opens while it asks.
import { afterEach, expect, it, vi } from 'vitest'
import { writePaperAction } from '../../demo/paper.js'
import { openPaperWizard } from '../../demo/wizard.js'

vi.mock('../../demo/wizard.js', () => {
  const window = () => ({ dataset: {}, addEventListener: () => {}, close: () => {} })
  return { openPaperStatus: vi.fn(window), openPaperWizard: vi.fn(window) }
})

afterEach(() => { vi.unstubAllGlobals() })

it('opens the window of the document on screen, with its own seed, never one a document since left asked for', async () => {
  const answers: ((response: Response) => void)[] = []
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((answer) => answers.push(answer))))
  const seeds: Record<string, string> = { a: 'Orchard A '.repeat(30).trim(), b: 'Orchard B '.repeat(30).trim() }
  const editor = { slug: 'a', text: () => seeds[editor.slug], notify: vi.fn(), open: vi.fn() }
  const action = writePaperAction()
  void action.run(editor as never, null as never)
  // b opens while a's lookup is out, and the button is pressed on b: b asks for itself.
  editor.slug = 'b'
  const started = action.run(editor as never, null as never)
  expect(answers).toHaveLength(2)
  for (const answer of answers) answer(new Response(null, { status: 404 }))
  await started
  await new Promise((settled) => setTimeout(settled, 0))
  expect(vi.mocked(openPaperWizard).mock.calls.map(([options]) => [options.slug, options.text])).toEqual([['b', seeds.b]])
})
