// Everything on screen has a link of its own. ?doc=<name> is the document, and
// view= the views open with it, joined by '+': activity, writer, paper, files,
// choices, proposals. Opening another document is a step that Back and Forward
// walk through; opening or closing a view changes the link in place. The
// host's own parameters (store, theme, comments) stay in the link as they were.
import type { Editor } from '../src/index.js'

export const VIEWS = ['activity', 'writer', 'paper', 'files', 'choices', 'proposals'] as const
export type ViewName = (typeof VIEWS)[number]

export interface Route {
  doc: string | null
  views: ViewName[]
}

const NAME = /^[a-z0-9][a-z0-9-]*$/i
// Views that stay open from one document to the next; the others belong to the document they were opened on.
const FOLLOW: readonly ViewName[] = ['activity', 'writer']

const isView = (value: string): value is ViewName => (VIEWS as readonly string[]).includes(value)
// Each view once, always in the same order, so one screen has one link.
const tidy = (views: readonly string[]): ViewName[] => VIEWS.filter((view) => views.includes(view))

/** What a link names: its document and the views open with it. Anything it does not know is left out. */
export function parseRoute(search: string): Route {
  const params = new URLSearchParams(search)
  const doc = params.get('doc')
  return { doc: doc && NAME.test(doc) ? doc : null, views: tidy((params.get('view') ?? '').split(/[\s,]+/).filter(isView)) }
}

/** The query for a route, the link's other parameters kept as they were. */
export function routeSearch(route: Route, search = ''): string {
  const params = new URLSearchParams()
  if (route.doc) params.set('doc', route.doc)
  const views = tidy(route.views)
  if (views.length) params.set('view', views.join(' '))
  for (const [key, value] of new URLSearchParams(search)) if (key !== 'doc' && key !== 'view') params.append(key, value)
  const query = params.toString()
  return query ? `?${query}` : ''
}

/** Where another document leads: the views that follow the writer stay open, the rest close. */
export function nextDocument(route: Route, doc: string): Route {
  return { doc, views: route.views.filter((view) => FOLLOW.includes(view)) }
}

/** What a link says once a document is open for it: as it was, or, when another document opened instead, only the views that follow the writer, since the rest named the missing document's paper and files. A link that names no document names its views for the one that opens. */
export function landed(route: Route, opened: string): Route {
  return !route.doc || route.doc === opened ? { doc: opened, views: route.views } : nextDocument(route, opened)
}

export interface LinkedView {
  /** Open or close it, because the link says so. */
  set(on: boolean, editor: Editor): void
}

export interface Router {
  /** What the link says now. */
  route(): Route
  /** A view the link opens and closes. */
  view(name: ViewName, view: LinkedView): void
  /** A view opened or closed by hand: the link follows, in place. */
  shown(name: ViewName, on: boolean): void
  /** One of this page's links followed in place: its document opens as one chosen by hand does, and the views it names open with it. */
  follow(href: string): void
  /** From here on the link follows the editor, and the editor the link. */
  attach(editor: Editor): void
}

export function createRouter(): Router {
  const views = new Map<ViewName, LinkedView>()
  let route = parseRoute(location.search)
  let editor: Editor | null = null
  let started = false
  // A document opening because the link asked for it (the first one, Back, Forward) adds no step.
  let asked: string | null = null
  // Back and Forward, counted: only the latest one settles the link, so one that a quicker one overtook changes nothing.
  let walks = 0

  function write(next: Route, push: boolean): void {
    route = { doc: next.doc, views: tidy(next.views) }
    const now = `${location.pathname}${location.search}${location.hash}`
    const url = `${location.pathname}${routeSearch(route, location.search)}${location.hash}`
    if (url !== now) history[push ? 'pushState' : 'replaceState'](history.state, '', url)
  }

  function apply(): void {
    if (!editor) return
    for (const [name, view] of views) view.set(route.views.includes(name), editor)
  }

  function notHere(doc: string, slug: string): void {
    editor?.notify({ source: 'link', level: 'attention', message: `There is no document “${doc}” here, so the link opened “${slug}”.` })
  }

  // The link names the document on screen, and the views it names open once their document is there.
  function arrived(slug: string): void {
    write(landed(route, slug), false)
    apply()
  }

  function opened(slug: string): void {
    if (!editor) return
    if (!started) {
      started = true
      if (route.doc && route.doc !== slug) notHere(route.doc, slug)
      arrived(slug)
      return
    }
    if (asked === slug || route.doc === slug) { asked = null; return }
    // Another document, chosen by hand: a step of its own.
    const next = nextDocument(route, slug)
    const closing = route.views.filter((view) => !next.views.includes(view))
    write(next, true)
    for (const name of closing) views.get(name)?.set(false, editor)
  }

  // Back or Forward: the document its link names opens, and then the link says what is on screen.
  function walked(ed: Editor): void {
    const before = route
    route = parseRoute(location.search)
    const walk = ++walks
    const doc = route.doc
    // Nothing to open, unless a Back or Forward before this one is still opening another document.
    if (!doc || (doc === ed.slug && !asked)) { apply(); return }
    asked = doc
    void ed.open(doc).then(async () => {
      if (walk !== walks) return
      asked = null
      const slug = ed.slug
      if (!slug) return
      if (slug === doc) { arrived(slug); return }
      // open() says nothing when the editor stays where it was: the document is gone, or the person chose to keep
      // editing this one. The link names what is on screen again, as it was, and only a document that is gone is news.
      if (before.doc === slug) write(before, false)
      else arrived(slug)
      if (await ed.refresh() && walk === walks && !ed.documents().some((d) => d.slug === doc)) notHere(doc, slug)
    })
  }

  return {
    route: () => route,
    view(name, view) { views.set(name, view) },
    shown(name, on) {
      if (route.views.includes(name) === on) return
      write({ doc: route.doc, views: on ? [...route.views, name] : route.views.filter((view) => view !== name) }, false)
    },
    follow(href) {
      const ed = editor
      if (!ed) return
      const link = parseRoute(new URL(href, location.href).search)
      const show = () => { for (const name of link.views) views.get(name)?.set(true, ed) }
      if (!link.doc || link.doc === ed.slug) show()
      else void ed.open(link.doc).then(() => { if (ed.slug === link.doc) show() })
    },
    attach(ed) {
      editor = ed
      ed.on('open', ({ slug }) => opened(slug))
      window.addEventListener('popstate', () => walked(ed))
    },
  }
}
