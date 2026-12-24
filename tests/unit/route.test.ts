// Links: what a link names, and the one link for what is on screen.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRouter, landed, nextDocument, parseRoute, routeSearch } from '../../demo/route.js'
import type { Editor } from '../../src/index.js'

describe('parseRoute', () => {
  it('reads the document and the views open with it', () => {
    expect(parseRoute('?doc=trees&view=files+activity')).toEqual({ doc: 'trees', views: ['activity', 'files'] })
  })

  it('leaves out what it does not know', () => {
    expect(parseRoute('?doc=../etc&view=files,nope,files')).toEqual({ doc: null, views: ['files'] })
  })

  it('reads a bare address as no document and nothing open', () => {
    expect(parseRoute('')).toEqual({ doc: null, views: [] })
  })
})

describe('routeSearch', () => {
  it('writes one link for one screen, keeping the host its own parameters', () => {
    expect(routeSearch({ doc: 'trees', views: ['files', 'activity'] }, '?theme=light&doc=old&view=paper')).toBe('?doc=trees&view=activity+files&theme=light')
  })

  it('writes nothing for nothing', () => {
    expect(routeSearch({ doc: null, views: [] })).toBe('')
  })

  it('reads back as what it wrote', () => {
    expect(parseRoute(routeSearch({ doc: 'telco-48v', views: ['choices', 'writer'] }))).toEqual({ doc: 'telco-48v', views: ['writer', 'choices'] })
  })
})

describe('nextDocument', () => {
  it('keeps the views that follow the writer and closes the ones that belong to the document', () => {
    expect(nextDocument({ doc: 'a', views: ['activity', 'writer', 'paper', 'files'] }, 'b')).toEqual({ doc: 'b', views: ['activity', 'writer'] })
  })
})

describe('landed', () => {
  it('keeps the link as it was when its document opened', () => {
    expect(landed({ doc: 'a', views: ['writer', 'files'] }, 'a')).toEqual({ doc: 'a', views: ['writer', 'files'] })
  })

  it('opens none of a missing document\'s paper or files on the one that opened instead', () => {
    expect(landed({ doc: 'gone', views: ['writer', 'paper', 'files'] }, 'welcome')).toEqual({ doc: 'welcome', views: ['writer'] })
  })

  it('opens the views of a link that names no document on the one that opens', () => {
    expect(landed({ doc: null, views: ['files'] }, 'welcome')).toEqual({ doc: 'welcome', views: ['files'] })
  })
})

// A page to walk: its address bar, the steps its history takes, and Back or Forward to an entry.
function page(search: string) {
  const at = { pathname: '/', search, hash: '', href: 'http://localhost/' }
  const steps: string[] = []
  let popstate = () => {}
  const step = (how: string) => (_state: unknown, _title: string, url: string) => { steps.push(`${how} ${url}`); at.search = new URL(url, at.href).search }
  vi.stubGlobal('location', at)
  vi.stubGlobal('history', { state: null, pushState: step('push'), replaceState: step('replace') })
  vi.stubGlobal('window', { addEventListener: (_type: string, listener: () => void) => { popstate = listener } })
  return { at, steps, walk: (to: string) => { at.search = to; popstate() } }
}

// An editor on a document, whose opens end when the test says: the document arrives, or the editor stays where it was.
function editorOn(slug: string, documents: string[]) {
  const listeners: ((event: { slug: string }) => void)[] = []
  const notices: string[] = []
  const opens: { finish(arrives: boolean): Promise<void> }[] = []
  const editor = {
    slug,
    on: (_type: string, listener: (event: { slug: string }) => void) => { listeners.push(listener); return () => {} },
    open: (doc: string) => new Promise<void>((done) => opens.push({ async finish(arrives) {
      if (arrives) { editor.slug = doc; for (const listener of listeners) listener({ slug: doc }) }
      done()
      await new Promise((settled) => setTimeout(settled, 0))
    } })),
    notify: ({ message }: { message: string }) => { notices.push(message) },
    documents: () => documents.map((doc) => ({ slug: doc })),
    refresh: async () => true,
  }
  return { editor: editor as unknown as Editor, opens, notices, start: () => { for (const listener of listeners) listener({ slug }) } }
}

describe('createRouter', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('lets only the latest of two quick Backs settle the link, and keeps Forward', async () => {
    const { at, steps, walk } = page('?doc=c')
    const { editor, opens, notices, start } = editorOn('c', ['a', 'b', 'c'])
    createRouter().attach(editor)
    start()
    walk('?doc=b')
    walk('?doc=a')
    // b's open is overtaken by a's and ends with neither there.
    await opens[0].finish(false)
    await opens[1].finish(true)
    expect([at.search, steps, notices]).toEqual(['?doc=a', [], []])
  })

  it('names the document on screen again when the editor stays on it, and says so only of one that is gone', async () => {
    const { at, walk } = page('?doc=b&view=writer')
    const { editor, opens, notices, start } = editorOn('b', ['a', 'b'])
    const router = createRouter()
    const set: boolean[] = []
    router.view('writer', { set: (on) => { set.push(on) } })
    router.attach(editor)
    start()
    set.length = 0
    // Back, and the person keeps editing b: the unsaved-changes prompt cancelled.
    walk('?doc=a')
    await opens[0].finish(false)
    expect([at.search, notices, set]).toEqual(['?doc=b&view=writer', [], []])
    // Back to a document deleted since.
    walk('?doc=gone')
    await opens[1].finish(false)
    expect([at.search, notices]).toEqual(['?doc=b&view=writer', ['There is no document “gone” here, so the link opened “b”.']])
  })

  it('follows a link in place: a step to its document, then the views it names', async () => {
    const { at, steps } = page('?doc=a')
    const { editor, opens, start } = editorOn('a', ['a', 'b'])
    const router = createRouter()
    router.view('activity', { set: (on) => router.shown('activity', on) })
    router.attach(editor)
    start()
    router.follow('/?doc=b&view=activity')
    await opens[0].finish(true)
    expect([at.search, steps]).toEqual(['?doc=b&view=activity', ['push /?doc=b', 'replace /?doc=b&view=activity']])
  })
})
