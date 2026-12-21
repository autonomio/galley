// One program on a pseudo-terminal, as Poise runs its sign-in terminals
// (autonomio/poise, server/terminal): a small Python helper owns the
// terminal, so the server needs no native module, and the browser draws what
// it shows with xterm.js. The helper is held here as text rather than as a .py
// file beside the module, so it travels with whatever bundles the server.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { constants } from 'node:os'
import type { Writable } from 'node:stream'

export const PTY_HELPER = String.raw`# galley's pseudo-terminal helper, from Poise's: runs one program on a new
# pseudo-terminal and relays it over plain pipes to galley's Node server,
# which therefore needs no native module. Standard library only.
#
#   python3 -I -c <this program> <cols> <rows> <program> [argument ...]
#
#   fd 0  input: bytes for the terminal, written to it unchanged
#   fd 1  output: everything the terminal shows, unchanged
#   fd 2  the helper's own diagnostics, one line each
#   fd 3  control: ASCII lines, each "resize <cols> <rows>"
#
# The program starts at <cols> x <rows> in a new session whose controlling
# terminal is the new one, so the terminal's own keys (Ctrl-C, Ctrl-Z) reach
# it. When it exits, the helper relays the rest of its output and exits with
# its status: its exit code, or 128 + the number of the signal that ended it.
# When fd 0 closes, or the helper gets SIGTERM or SIGHUP, it hangs up the
# program's process group (SIGHUP, then SIGKILL a second later) and exits.
# A program that cannot start says why on the terminal and exits 127.

import errno
import fcntl
import os
import select
import signal
import struct
import sys
import termios
import time

CONTROL = 3
CHUNK = 65536
MAX_PENDING = 1 << 20
HANGUP_GRACE = 1.0
DRAIN = 0.5


class HangUp(Exception):
    pass


def say(message):
    os.write(2, ("galley-pty: " + message + "\n").encode("utf-8", "replace"))


def dimension(value):
    number = int(value)
    if not 1 <= number <= 1000:
        raise ValueError(value)
    return number


def set_size(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def write_all(fd, data):
    view = memoryview(data)
    while view:
        try:
            view = view[os.write(fd, view):]
        except BlockingIOError:
            select.select([], [fd], [])


def exit_code(status):
    if os.WIFSIGNALED(status):
        return 128 + os.WTERMSIG(status)
    return os.WEXITSTATUS(status)


def start(argv, cols, rows):
    # The forked child: fds 0 to 2 are already the new terminal.
    try:
        set_size(0, cols, rows)
        os.close(CONTROL)
        # Python ignores these two; the program starts with the defaults.
        signal.signal(signal.SIGPIPE, signal.SIG_DFL)
        signal.signal(signal.SIGXFSZ, signal.SIG_DFL)
        os.execvp(argv[0], argv)
    except Exception as error:
        say("cannot run %s: %s" % (argv[0], getattr(error, "strerror", None) or error))
    os._exit(127)


def signal_group(pgid, number):
    try:
        os.killpg(pgid, number)
    except (ProcessLookupError, PermissionError):
        # Nothing of the group is left that the helper may signal (macOS
        # answers EPERM for a group of zombies). Closing the terminal when
        # the helper exits hangs up anything still attached to it.
        pass


def wait(pid, seconds):
    deadline = time.monotonic() + seconds
    while True:
        done, status = os.waitpid(pid, os.WNOHANG)
        if done:
            return status
        if time.monotonic() >= deadline:
            return None
        time.sleep(0.02)


def hang_up(pid):
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    signal_group(pid, signal.SIGHUP)
    status = wait(pid, HANGUP_GRACE)
    signal_group(pid, signal.SIGKILL)
    if status is None:
        status = os.waitpid(pid, 0)[1]
    return exit_code(status)


def raise_hang_up(number, frame):
    raise HangUp()


def control(master, line):
    words = line.split()
    if len(words) != 3 or words[0] != b"resize":
        raise ValueError("unknown control line %r" % line)
    set_size(master, dimension(words[1]), dimension(words[2]))


def relay(pid, master):
    pending = bytearray()
    commands = b""
    reading_control = True
    status = None
    drain_until = 0.0
    while True:
        if status is None:
            done, raw = os.waitpid(pid, os.WNOHANG)
            if done:
                status = raw
                drain_until = time.monotonic() + DRAIN
        readers = [master]
        if len(pending) < MAX_PENDING:
            readers.append(0)
        if reading_control:
            readers.append(CONTROL)
        writers = [master] if pending else []
        ready, writable, _ = select.select(readers, writers, [], 0.25 if status is None else 0.05)
        if master in writable:
            try:
                del pending[:os.write(master, pending)]
            except BlockingIOError:
                pass
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                pending.clear()  # nothing reads the terminal any more
        if master in ready:
            try:
                data = os.read(master, CHUNK)
            except BlockingIOError:
                data = None
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                data = b""
            if data == b"":
                # Every process has let go of the terminal: the program has
                # exited, or is about to.
                if status is None:
                    status = wait(pid, DRAIN)
                return exit_code(status) if status is not None else hang_up(pid)
            if data:
                write_all(1, data)
        elif status is not None and (not ready or time.monotonic() >= drain_until):
            return exit_code(status)
        if 0 in ready:
            data = os.read(0, CHUNK)
            if not data:
                raise HangUp()
            pending += data
        if CONTROL in ready:
            data = os.read(CONTROL, 4096)
            if not data:
                reading_control = False
            commands += data
            while b"\n" in commands:
                line, _, commands = commands.partition(b"\n")
                control(master, line)


def main():
    if len(sys.argv) < 4:
        say("usage: python3 -I -c <helper> <cols> <rows> <program> [argument ...]")
        return 2
    try:
        cols, rows = dimension(sys.argv[1]), dimension(sys.argv[2])
    except ValueError:
        say("cols and rows must be whole numbers from 1 to 1000")
        return 2
    try:
        os.fstat(CONTROL)
    except OSError:
        say("fd 3 must be open for control lines")
        return 2
    pid, master = os.forkpty()
    if pid == 0:
        start(sys.argv[3:], cols, rows)
    signal.signal(signal.SIGTERM, raise_hang_up)
    signal.signal(signal.SIGHUP, raise_hang_up)
    for fd in (0, 1, CONTROL):
        os.set_blocking(fd, True)
    os.set_blocking(master, False)
    try:
        return relay(pid, master)
    except (HangUp, BrokenPipeError):
        return hang_up(pid)
    except ValueError as error:
        say(str(error))
        hang_up(pid)
        return 2


sys.exit(main())
`

export interface TerminalCommand {
  command: string
  args: readonly string[]
  env: NodeJS.ProcessEnv
  cwd: string
}

export interface TerminalSize {
  cols: number
  rows: number
}

export const TERMINAL_LIMITS = {
  idleMinutes: 15,
  /** What a stream that attaches late is sent first, so a reload draws the screen again. */
  scrollbackBytes: 256 * 1024,
  inputBytes: 64 * 1024,
  cols: { min: 2, max: 500 },
  rows: { min: 2, max: 200 },
} as const

/** The helper hangs its program up within a second; past this its own
 *  process group is killed, which closes the terminal under the program. */
const HELPER_GRACE_MS = 3_000

/** What a terminal session needs of its process; tests substitute it. */
export interface TerminalProcess extends EventEmitter<TerminalProcessEvents> {
  write(data: Buffer): boolean
  resize(size: TerminalSize): void
  pause(): void
  resume(): void
  close(): void
}

export interface TerminalProcessEvents {
  output: [Buffer]
  /** The terminal could not start; `exit` follows. */
  error: [Error]
  /** Exactly once: the program's exit code, or 128 + its signal. */
  exit: [number]
}

export class PtyProcess extends EventEmitter<TerminalProcessEvents> implements TerminalProcess {
  private readonly child: ChildProcess
  private readonly control: Writable
  private exited = false
  private stopping: NodeJS.Timeout | null = null

  constructor(command: TerminalCommand, size: TerminalSize) {
    super()
    this.child = spawn('python3', ['-I', '-c', PTY_HELPER, String(size.cols), String(size.rows), command.command, ...command.args], {
      cwd: command.cwd,
      env: command.env,
      // The helper leads its own process group, so a stuck one dies with it.
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    })
    const child = this.child
    this.control = child.stdio[3] as Writable
    child.stdout!.on('data', (chunk: Buffer) => this.emit('output', chunk))
    let diagnostics = ''
    child.stderr!.on('data', (chunk: Buffer) => {
      diagnostics += chunk.toString('utf8')
      const lines = diagnostics.split('\n')
      diagnostics = lines.pop() ?? ''
      for (const line of lines) if (line.trim()) console.error(`[galley terminal] ${line}`)
    })
    // A write racing the helper's exit fails; the exit that follows is what
    // ends the terminal, so these only make sure it is being ended.
    child.stdin!.on('error', () => this.close())
    this.control.on('error', () => this.close())
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (child.pid !== undefined) {
        console.error('[galley terminal] the helper process failed:', error)
        return
      }
      this.emit('error', new Error(error.code === 'ENOENT'
        ? 'The terminal needs python3 on the machine galley runs on, and there is none.'
        : `The terminal could not start python3: ${error.message}`))
    })
    child.once('close', (code, signal) => {
      if (this.stopping) clearTimeout(this.stopping)
      this.exited = true
      if (child.pid === undefined) this.emit('exit', 127)
      else this.emit('exit', code ?? 128 + (signal ? constants.signals[signal] : 0))
    })
    if (child.pid !== undefined) running.add(child.pid)
    child.once('close', () => { if (child.pid !== undefined) running.delete(child.pid) })
  }

  write(data: Buffer): boolean {
    if (this.exited || !this.child.stdin!.writable) return true
    return this.child.stdin!.write(data)
  }

  resize(size: TerminalSize): void {
    if (this.exited || !this.control.writable) return
    this.control.write(`resize ${size.cols} ${size.rows}\n`)
  }

  pause(): void { this.child.stdout!.pause() }

  resume(): void { this.child.stdout!.resume() }

  /** Hang the program up. The helper kills its process group and exits; a
   *  helper that has not exited after HELPER_GRACE_MS is killed with its own. */
  close(): void {
    if (this.exited || this.stopping) return
    const pid = this.child.pid
    if (pid === undefined) return
    // Nobody reads the rest of the output now; let it drain so `close` comes.
    this.child.stdout!.resume()
    this.child.stdin!.end()
    this.child.kill('SIGTERM')
    this.stopping = setTimeout(() => {
      try { process.kill(-pid, 'SIGKILL') } catch { /* the group has already gone */ }
    }, HELPER_GRACE_MS)
    this.stopping.unref()
  }
}

// When the server stops, so do its terminals: nothing is left signing in that nobody can see.
const running = new Set<number>()
process.once('exit', () => {
  for (const pid of running) { try { process.kill(-pid, 'SIGKILL') } catch { /* already gone */ } }
})

/** What the browser reads from a terminal, one JSON line each. Output is base64, as the terminal wrote it. */
export type TerminalFrame =
  | { type: 'output'; data: string }
  | { type: 'exit'; code: number }
  | { type: 'end'; message: string; ok?: boolean }
  | { type: 'ping' }

export interface TerminalInfo { id: string; name: string; title: string }

/** A stream reading a terminal: one at a time, so a second tab takes it over. */
type Reader = (frame: TerminalFrame) => boolean

/** One program on a terminal, kept while it runs so a page that reloads finds it again. */
export class TerminalSession extends EventEmitter<{ done: [TerminalFrame] }> {
  readonly id = randomUUID()
  private scrollback: Buffer[] = []
  private kept = 0
  private reader: { read: Reader; drain: (resume: () => void) => void } | null = null
  private idle: NodeJS.Timeout | undefined
  final: TerminalFrame | null = null

  constructor(readonly name: string, readonly title: string, private readonly program: TerminalProcess, private readonly idleMs: number) {
    super()
    const show = (chunk: Buffer) => {
      this.keep(chunk)
      this.touch()
      const reader = this.reader
      if (reader && !reader.read({ type: 'output', data: chunk.toString('base64') })) {
        // The page reads more slowly than the program writes: wait for it.
        program.pause()
        reader.drain(() => program.resume())
      }
    }
    program.on('output', show)
    program.on('error', (error) => show(Buffer.from(`\r\n${error.message}\r\n`)))
    program.once('exit', (code) => this.finish({ type: 'exit', code }))
    this.touch()
  }

  get info(): TerminalInfo { return { id: this.id, name: this.name, title: this.title } }
  get running(): boolean { return !this.final }

  private keep(chunk: Buffer): void {
    this.scrollback.push(chunk)
    this.kept += chunk.length
    while (this.kept > TERMINAL_LIMITS.scrollbackBytes && this.scrollback.length > 1) this.kept -= this.scrollback.shift()!.length
  }

  private touch(): void {
    clearTimeout(this.idle)
    if (this.final) return
    this.idle = setTimeout(() => this.close(`Closed after ${TERMINAL_LIMITS.idleMinutes} idle minutes.`), this.idleMs)
    this.idle.unref()
  }

  private finish(frame: TerminalFrame): void {
    if (this.final) return
    this.final = frame
    clearTimeout(this.idle)
    this.reader?.read(frame)
    this.reader = null
    this.emit('done', frame)
  }

  /** Reads the terminal from here on: what it showed so far first, then as it comes. */
  attach(read: Reader, drain: (resume: () => void) => void): () => void {
    this.reader?.read({ type: 'end', message: 'The terminal was opened in another tab.' })
    const reader = { read, drain }
    this.reader = reader
    if (this.scrollback.length) read({ type: 'output', data: Buffer.concat(this.scrollback).toString('base64') })
    if (this.final) read(this.final)
    return () => { if (this.reader === reader) this.reader = null }
  }

  input(data: string): void {
    if (this.final) return
    this.touch()
    this.program.write(Buffer.from(data, 'utf8'))
  }

  resize(size: TerminalSize): void {
    if (!this.final) this.program.resize(size)
  }

  /** Hangs the program up; the terminal ends with why, and whether that is how it was meant to end. */
  close(message = 'Closed.', ok = false): void {
    if (this.final) return
    this.program.close()
    this.finish({ type: 'end', message, ...(ok ? { ok } : {}) })
  }
}

export interface TerminalHostOptions {
  idleMs?: number
  /** How a program starts on a terminal; tests substitute it. */
  start?: (command: TerminalCommand, size: TerminalSize) => TerminalProcess
}

/** The sign-in terminals of one galley: one runs at a time, as in Poise's Settings. */
export class TerminalHost {
  private readonly sessions = new Map<string, TerminalSession>()
  private readonly idleMs: number
  private readonly start: (command: TerminalCommand, size: TerminalSize) => TerminalProcess

  constructor(options: TerminalHostOptions = {}) {
    this.idleMs = options.idleMs ?? TERMINAL_LIMITS.idleMinutes * 60_000
    this.start = options.start ?? ((command, size) => new PtyProcess(command, size))
  }

  /** The terminal that is running, if one is. */
  current(): TerminalSession | null {
    return [...this.sessions.values()].find((session) => session.running) ?? null
  }

  get(id: string): TerminalSession | null { return this.sessions.get(id) ?? null }

  open(name: string, title: string, command: TerminalCommand, size: TerminalSize = { cols: 80, rows: 24 }): TerminalSession {
    if (this.current()) throw new Error('A sign-in terminal is already open; finish or close it first.')
    const session = new TerminalSession(name, title, this.start(command, size), this.idleMs)
    this.sessions.set(session.id, session)
    // Kept a minute after it ends, so the page that opened it can still read how it ended.
    session.once('done', () => setTimeout(() => this.sessions.delete(session.id), 60_000).unref())
    return session
  }

  closeAll(message: string): void {
    for (const session of this.sessions.values()) session.close(message)
  }
}

export const clampSize = (cols: unknown, rows: unknown): TerminalSize | null => {
  if (!Number.isInteger(cols) || !Number.isInteger(rows)) return null
  const { cols: c, rows: r } = TERMINAL_LIMITS
  return { cols: Math.min(Math.max(cols as number, c.min), c.max), rows: Math.min(Math.max(rows as number, r.min), r.max) }
}
