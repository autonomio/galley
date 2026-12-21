// How galley runs code a model wrote: sealed off from the network, able to
// write only to its own folder, the same on macOS and on Linux. macOS seals it
// with sandbox-exec, Linux with bubblewrap. A machine with neither, or one
// whose bubblewrap cannot start, runs no model-written code at all: the
// behaviors that would run it say so and carry on.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { platform, tmpdir } from 'node:os'
import { join } from 'node:path'

export type Seal = 'sandbox-exec' | 'bwrap'

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec'
export const BWRAP = '/usr/bin/bwrap'

let found: Seal | null | undefined

/** The seal this machine has and can start, found once. */
export function seal(): Seal | null {
  if (found !== undefined) return found
  found = null
  if (platform() === 'darwin' && existsSync(SANDBOX_EXEC)) found = 'sandbox-exec'
  else if (platform() === 'linux' && existsSync(BWRAP)) {
    // bubblewrap needs user namespaces and a /proc of its own. A host that
    // withholds the first (Ubuntu's kernel.apparmor_restrict_unprivileged_userns,
    // a container's default seccomp) or masks parts of the second (a container's
    // default system paths) lets it start and then refuses a mount, so it is
    // tried once, whole, with the flags an analysis gets, before anything
    // depends on it.
    const dir = mkdtempSync(join(tmpdir(), 'galley-seal-'))
    const [command, ...args] = analysisSeal('bwrap', dir)
    try {
      execFileSync(command, [...args, 'true'], { stdio: 'ignore', timeout: 15_000 })
      found = 'bwrap'
    } catch { /* this host cannot seal code off */ } finally { rmSync(dir, { recursive: true, force: true }) }
  }
  return found
}

/**
 * The command an analysis runs under: it may read what it needs (its Python
 * and the data it is given), write only to dir and a temporary folder of its
 * own, and reach no network.
 */
export function analysisSeal(kind: Seal, dir: string): string[] {
  if (kind === 'sandbox-exec') {
    return [SANDBOX_EXEC, '-p', `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "${dir}") (subpath "/private/var/folders") (subpath "/private/tmp") (literal "/dev/null"))`]
  }
  // Everything stays readable, as on macOS, since the data it is given can be
  // anywhere, /tmp included; only dir is bound back writable, and its
  // temporary files go there too. --unshare-all leaves no network but a
  // loopback, and no process outside the run to signal.
  return [BWRAP, '--unshare-all', '--die-with-parent', '--new-session', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc',
    '--bind', dir, dir, '--chdir', dir, '--setenv', 'TMPDIR', dir, '--']
}
