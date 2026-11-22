import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * `scripts/install-extension.sh` against stand-ins. A "server" is a node
 * process started as `<its folder>/node <its folder>/out/server-main.js …`, as
 * VS Code starts its server, with a `bin/code-server` beside it that records
 * how it was called. The script finds servers through `ps`, and the `ps` first
 * on its PATH is the test's, listing only the test's servers: the real VS Code
 * server this may run beside is never seen, so nothing here can install into it.
 */

const SCRIPT = join(__dirname, '..', 'scripts', 'install-extension.sh');
const VSIX = 'artifacts/tsk-9.9.9.vsix';

/** The base image's `/usr/local/bin/code`, with no real `code` further down PATH. */
const SHIM = '#!/bin/sh\necho "code or code-insiders is not installed" >&2\nexit 127\n';
const record = (name: string) => `#!/bin/sh\nprintf '%s %s\\n' ${name} "$*" >> "$CALLS"\n`;

let tmp: string;
let servers: ChildProcess[];
/** What the test's `ps` prints, a line per server, oldest first. */
let listed: string[];

beforeEach(() => {
    tmp = mkdtempSync('/tmp/tsk-install-');
    servers = [];
    listed = [];
    mkdirSync(join(tmp, 'app', 'scripts'), { recursive: true });
    mkdirSync(join(tmp, 'app', 'artifacts'));
    copyFileSync(SCRIPT, join(tmp, 'app', 'scripts', 'install-extension.sh'));
    writeFileSync(join(tmp, 'app', 'package.json'), JSON.stringify({ version: '9.9.9' }));
    writeFileSync(join(tmp, 'app', VSIX), '');
    executable(join(tmp, 'tools', 'code'), SHIM);
    executable(join(tmp, 'tools', 'ps'), `#!/bin/sh\ncat ${join(tmp, 'ps')}\n`);
    writeFileSync(join(tmp, 'ps'), '');
});

afterEach(async () => {
    for (const server of servers) {
        if (server.exitCode !== null || server.signalCode !== null) continue;
        const exited = new Promise((done) => server.once('exit', done));
        server.kill();
        await exited;
    }
    rmSync(tmp, { recursive: true, force: true });
});

function executable(path: string, body: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
    chmodSync(path, 0o755);
}

async function until(check: () => boolean, what: string): Promise<void> {
    const deadline = Date.now() + 5000;
    while (!check()) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
        await new Promise((tick) => setTimeout(tick, 20));
    }
}

/** A stand-in server named `name`, started with `args`, its `bin/code-server` being `cli`. */
async function server(name: string, args: string[], cli = record(name)): Promise<void> {
    const root = join(tmp, name);
    mkdirSync(join(root, 'out'), { recursive: true });
    symlinkSync(process.execPath, join(root, 'node'));
    writeFileSync(join(root, 'out', 'server-main.js'), 'setInterval(() => {}, 1 << 30);\n');
    executable(join(root, 'bin', 'code-server'), cli);
    const argv = [join(root, 'out', 'server-main.js'), ...args];
    const started = spawn(join(root, 'node'), argv, { stdio: 'ignore' });
    servers.push(started);
    await until(() => existsSync(`/proc/${started.pid}/cmdline`), `${name} to start`);
    listed.push(`${started.pid} ${[join(root, 'node'), ...argv].join(' ')}`);
    writeFileSync(join(tmp, 'ps'), `${listed.join('\n')}\n`);
}

/** A PATH of the test's tools, then `more`, then node and the system's. */
const path = (...more: string[]) =>
    [join(tmp, 'tools'), ...more, dirname(process.execPath), '/usr/bin', '/bin'].join(':');

function install(env: Record<string, string> = {}) {
    return spawnSync('bash', [join(tmp, 'app', 'scripts', 'install-extension.sh')], {
        encoding: 'utf8',
        timeout: 20_000,
        env: { PATH: path(), CALLS: join(tmp, 'calls'), ...env },
    });
}

function calls(): string[] {
    const file = join(tmp, 'calls');
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
}

describe.skipIf(process.platform !== 'linux')('install-extension.sh', () => {
    it("installs with the server's own CLI and the folders the server was started with", async () => {
        await server('srv', [
            '--log',
            'debug',
            '--server-data-dir',
            '/data/dir',
            '--extensions-dir',
            '/ext/dir',
            '--port',
            '0',
        ]);
        // A VS Code terminal's socket is no longer asked.
        const run = install({ VSCODE_IPC_HOOK_CLI: join(tmp, 'vscode-ipc-x.sock') });
        expect(run.stderr).toBe('');
        expect(run.status).toBe(0);
        expect(run.stdout).toContain('tsk 9.9.9 installed');
        expect(calls()).toEqual([
            `srv --server-data-dir /data/dir --extensions-dir /ext/dir --install-extension ${VSIX} --force`,
        ]);
    });

    it('takes the newest server when two are running', async () => {
        await server('old', ['--server-data-dir', '/old']);
        await server('new', ['--server-data-dir', '/new']);
        const run = install();
        expect(run.status, run.stderr).toBe(0);
        expect(calls()).toEqual([`new --server-data-dir /new --install-extension ${VSIX} --force`]);
    });

    it('uses the code on PATH when no server is running, as with a desktop VS Code', () => {
        executable(join(tmp, 'desktop', 'code'), record('path'));
        rmSync(join(tmp, 'tools', 'code'));
        const run = install({ PATH: path(join(tmp, 'desktop')) });
        expect(run.status, run.stderr).toBe(0);
        expect(calls()).toEqual([`path --install-extension ${VSIX} --force`]);
    });

    it('says so, and runs nothing, with no server and no code', () => {
        rmSync(join(tmp, 'tools', 'code'));
        const run = install();
        expect(run.status).toBe(1);
        expect(run.stderr).toMatch(/no VS Code server running here, and no `code` on PATH/);
        expect(calls()).toEqual([]);
    });

    it('gives up on an install that never finishes, leaving nothing of it running', async () => {
        const pidFile = join(tmp, 'cli.pid');
        // The real code-server is a sh script running node as its child.
        await server('stuck', [], `#!/bin/sh\nsleep 30 &\necho $! > ${pidFile}\nwait\n`);
        const run = install({ TSK_INSTALL_TIMEOUT: '1' });
        expect(run.status).toBe(124);
        expect(run.stderr).toContain("bin/code-server didn't finish installing within 1 s");
        const child = readFileSync(pidFile, 'utf8').trim();
        const alive = () => {
            const stat = spawnSync('ps', ['-o', 'stat=', '-p', child], { encoding: 'utf8' });
            return stat.status === 0 && !stat.stdout.trim().startsWith('Z');
        };
        await until(() => !alive(), 'the CLI’s child to exit');
    });
});
