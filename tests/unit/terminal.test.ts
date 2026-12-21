// The sign-in terminal: a program on a pseudo-terminal through the Python
// helper, read by one page at a time, and ended by its exit, by Close or by
// sitting idle.
import { describe, expect, it } from 'vitest'
import { PtyProcess, TerminalHost, type TerminalFrame } from '../../src/server/terminal.js'

const sh = (script: string) => ({ command: '/bin/sh', args: ['-c', script], env: { PATH: process.env.PATH }, cwd: process.cwd() })

function frames(host: TerminalHost, script: string, idleMs?: number) {
  const session = (idleMs ? new TerminalHost({ idleMs }) : host).open('test', 'sh', sh(script))
  const seen: TerminalFrame[] = []
  const ended = new Promise<TerminalFrame>((done) => session.once('done', done))
  session.attach((frame) => { seen.push(frame); return true }, () => {})
  const text = () => seen.filter((f) => f.type === 'output').map((f) => Buffer.from((f as { data: string }).data, 'base64').toString()).join('')
  return { session, seen, ended, text }
}

describe('a sign-in terminal', () => {
  it('relays a program on a real terminal: its output, what is typed, its size and its exit', async () => {
    const host = new TerminalHost()
    const { session, ended, text } = frames(host, 'stty size; printf "ready> "; read line; echo "got:$line"; exit 3')
    while (!text().includes('ready>')) await new Promise((r) => setTimeout(r, 20))
    expect(text()).toContain('24 80')
    expect(() => host.open('other', 'sh', sh('true'))).toThrow(/already open/)
    session.input('hello\r')
    expect(await ended).toEqual({ type: 'exit', code: 3 })
    expect(text()).toContain('got:hello')
    // Read again, as a reloaded page would: everything shown, then how it ended.
    const again: TerminalFrame[] = []
    session.attach((frame) => { again.push(frame); return true }, () => {})
    expect(again.at(-1)).toEqual({ type: 'exit', code: 3 })
    expect(Buffer.from((again[0] as { data: string }).data, 'base64').toString()).toContain('got:hello')
    expect(host.current()).toBeNull()
  })

  it('hangs a program up on Close, and one left idle', async () => {
    const closed = frames(new TerminalHost(), 'sleep 30')
    closed.session.close('Closed.')
    expect(await closed.ended).toEqual({ type: 'end', message: 'Closed.' })
    const idle = frames(new TerminalHost(), 'sleep 30', 150)
    expect(await idle.ended).toMatchObject({ type: 'end', message: 'Closed after 15 idle minutes.' })
  })

  it('says why when the program cannot start', async () => {
    const program = new PtyProcess({ command: '/no/such/program', args: [], env: { PATH: process.env.PATH }, cwd: process.cwd() }, { cols: 80, rows: 24 })
    let shown = ''
    program.on('output', (chunk) => { shown += chunk.toString() })
    expect(await new Promise((done) => program.once('exit', done))).toBe(127)
    expect(shown).toContain('cannot run /no/such/program')
  })
})
