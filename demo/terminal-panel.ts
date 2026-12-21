// A sign-in terminal inside Settings → Accounts, drawn with xterm.js as Poise
// draws its own: the CLI's login runs on the machine galley runs on
// (src/server/terminal.ts), and this panel shows exactly what it prints and
// sends back what is typed or pasted. It reads the terminal as a stream of
// JSON lines and writes to it with POSTs. Settings loads this module the first
// time it opens a terminal.
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal, type ITheme } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'

export interface TerminalEnd {
  /** The program's exit code; null when the terminal ended without one. */
  code: number | null
  message: string
  ok: boolean
}

export interface TerminalPanelOptions {
  id: string
  /** The command it runs, as the person reads it. */
  title: string
  onEnd: (end: TerminalEnd) => void
  /** The panel is gone: closed by the person, or the section was left. */
  onDispose: () => void
}

export interface TerminalPanel {
  readonly element: HTMLElement
  readonly running: boolean
  focus(): void
  /** Ends the terminal (galley hangs its program up) and removes the panel. */
  close(): void
  /** Removes the panel and leaves the terminal running, for the page to find again. */
  detach(): void
}

type Frame = { type: 'output'; data: string } | { type: 'exit'; code: number } | { type: 'end'; message: string; ok?: boolean } | { type: 'ping' }

const BASE = '/api/galley-accounts/terminal/'

// The terminal's neutrals follow the theme, so whatever colours a CLI uses
// stay readable on its background.
function themeFromTokens(from: HTMLElement): ITheme {
  const style = getComputedStyle(from)
  const token = (name: string) => style.getPropertyValue(name).trim()
  return {
    background: token('--galley-canvas'),
    foreground: token('--galley-text'),
    cursor: token('--galley-text'),
    cursorAccent: token('--galley-canvas'),
    selectionBackground: token('--galley-highlight'),
    black: token('--galley-text-muted'),
    brightBlack: token('--galley-text-muted'),
    red: token('--galley-failed'),
    brightRed: token('--galley-failed'),
    green: token('--galley-done'),
    brightGreen: token('--galley-done'),
    yellow: token('--galley-attention'),
    brightYellow: token('--galley-attention'),
    blue: token('--galley-accent'),
    brightBlue: token('--galley-accent'),
    magenta: token('--galley-tone-a'),
    brightMagenta: token('--galley-tone-a'),
    cyan: token('--galley-tone-b'),
    brightCyan: token('--galley-tone-b'),
    white: token('--galley-text-soft'),
    brightWhite: token('--galley-text-strong'),
  }
}

function decode(data: string): Uint8Array {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

const post = (path: string, body: unknown) => fetch(BASE + path, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export function openTerminal(options: TerminalPanelOptions): TerminalPanel {
  const element = document.createElement('div')
  element.className = 'gms-terminal'
  element.setAttribute('role', 'group')
  element.setAttribute('aria-label', `Terminal: ${options.title}`)
  const head = document.createElement('div')
  head.className = 'gms-terminal-head'
  const title = document.createElement('code')
  title.className = 'gms-terminal-title'
  title.textContent = options.title
  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'gms-ghost'
  closeButton.textContent = 'Close'
  head.append(title, closeButton)
  const screen = document.createElement('div')
  screen.className = 'gms-terminal-screen'
  const box = document.createElement('div')
  box.className = 'gms-terminal-fit'
  screen.append(box)
  const status = document.createElement('div')
  status.className = 'gms-terminal-status'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.textContent = 'Starting…'
  element.append(head, screen, status)

  const terminal = new Terminal({
    fontSize: 12,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 2000,
  })
  const fit = new FitAddon()
  terminal.loadAddon(fit)
  // A sign-in link opens in a tab of its own, never in this one.
  terminal.loadAddon(new WebLinksAddon((_event, uri) => { window.open(uri, '_blank', 'noopener,noreferrer') }))
  terminal.options.linkHandler = { activate: (_event, uri) => { window.open(uri, '_blank', 'noopener,noreferrer') }, allowNonHttpProtocols: false }

  const reading = new AbortController()
  let running = true
  let disposed = false
  let lost = 0
  // Each read starts with everything the terminal has shown, so a read after a dropped one starts from a clean screen.
  let shown = false

  // Keystrokes go in the order they were typed, a few at a time.
  let typed = ''
  let sending: Promise<unknown> = Promise.resolve()
  const flush = () => {
    if (!typed) return
    const data = typed
    typed = ''
    sending = sending.then(() => post(`${options.id}/input`, { data })).catch(() => { /* the stream says how the terminal ended */ })
  }
  let resizing: ReturnType<typeof setTimeout> | undefined
  const sendSize = () => {
    clearTimeout(resizing)
    resizing = setTimeout(() => { if (running) void post(`${options.id}/resize`, { cols: terminal.cols, rows: terminal.rows }).catch(() => {}) }, 100)
  }
  const refit = () => {
    if (!disposed && box.clientWidth > 0 && box.clientHeight > 0) fit.fit()
  }
  const finish = (end: TerminalEnd) => {
    if (!running) return
    running = false
    terminal.options.disableStdin = true
    terminal.options.cursorBlink = false
    status.textContent = end.message
    status.className = `gms-terminal-status${end.ok ? ' is-saved' : ' is-error'}`
    closeButton.textContent = 'Close'
    options.onEnd(end)
  }

  terminal.onData((data) => {
    if (!running) return
    const first = !typed
    typed += data
    if (first) setTimeout(flush, 15)
  })
  terminal.onResize(sendSize)

  async function read(): Promise<void> {
    try {
      const response = await fetch(BASE + options.id, { cache: 'no-store', signal: reading.signal })
      if (response.status === 404) return finish({ code: null, ok: false, message: 'That terminal has closed.' })
      if (!response.ok || !response.body) throw new Error(`${response.status}`)
      status.textContent = 'Running on the machine galley runs on. Close ends it.'
      lost = 0
      if (shown) terminal.reset()
      shown = true
      sendSize()
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let pending = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        pending += value
        const lines = pending.split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
          if (!line) continue
          const frame = JSON.parse(line) as Frame
          if (frame.type === 'output') terminal.write(decode(frame.data))
          else if (frame.type === 'exit') return finish({ code: frame.code, ok: frame.code === 0, message: `Exited with code ${frame.code}.` })
          else if (frame.type === 'end') return finish({ code: null, ok: !!frame.ok, message: frame.message })
        }
      }
      throw new Error('the stream ended')
    } catch {
      if (disposed || !running) return
      // A dropped connection leaves the terminal running on the server: read it again.
      lost += 1
      if (lost > 3) return finish({ code: null, ok: false, message: 'galley lost the connection to the terminal. Open Accounts again to find it.' })
      status.textContent = 'Connecting to the terminal again…'
      setTimeout(() => void read(), 1000 * lost)
    }
  }

  const observer = new ResizeObserver(refit)
  const dispose = () => {
    if (disposed) return
    disposed = true
    reading.abort()
    observer.disconnect()
    terminal.dispose()
    element.remove()
    options.onDispose()
  }
  const panel: TerminalPanel = {
    element,
    get running() { return running },
    focus: () => terminal.focus(),
    close: () => {
      flush()
      if (running) void sending.then(() => fetch(BASE + options.id, { method: 'DELETE', cache: 'no-store' })).catch(() => {})
      dispose()
    },
    detach: dispose,
  }
  closeButton.addEventListener('click', panel.close)

  // Opened once the element is in the document, so xterm can measure it.
  queueMicrotask(() => {
    if (disposed) return
    terminal.options.theme = themeFromTokens(element)
    terminal.options.fontFamily = getComputedStyle(element).getPropertyValue('--galley-font-mono').trim() || 'monospace'
    terminal.open(box)
    refit()
    observer.observe(box)
    terminal.focus()
    void read()
  })
  return panel
}
