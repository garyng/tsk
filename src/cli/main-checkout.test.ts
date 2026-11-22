import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveFile } from './main';
import { inMainCheckout } from './main-checkout';

/** Real repositories, worktrees and submodules, made by git with no config from outside the test. */
let tmp: string;
let main: string;
let gitEnv: Record<string, string>;
const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], {
        cwd,
        env: gitEnv,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });

beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tsk-worktree-')));
    gitEnv = {
        PATH: process.env.PATH ?? '',
        HOME: tmp,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CEILING_DIRECTORIES: tmp,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.com',
    };
    const sub = path.join(tmp, 'sub-origin');
    fs.mkdirSync(sub);
    git(sub, 'init', '-q');
    fs.writeFileSync(path.join(sub, 'claude.tsk'), '- [ ] the submodule’s own\n');
    git(sub, 'add', '.');
    git(sub, 'commit', '-q', '-m', 'sub');

    main = path.join(tmp, 'main');
    fs.mkdirSync(path.join(main, 'apps'), { recursive: true });
    git(main, 'init', '-q');
    fs.writeFileSync(path.join(main, 'claude.tsk'), '- [ ] the real one\n');
    fs.writeFileSync(path.join(main, 'apps', 'a.txt'), '');
    git(main, 'submodule', '-q', 'add', sub, 'infra');
    git(main, 'add', '.');
    git(main, 'commit', '-q', '-m', 'start');
});

afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
});

describe('inMainCheckout', () => {
    it('maps a folder in a linked worktree to the same folder in the main checkout', () => {
        git(main, 'worktree', 'add', '-q', path.join(tmp, 'wt'));
        fs.mkdirSync(path.join(tmp, 'wt', 'apps', 'new'));
        expect(inMainCheckout(path.join(tmp, 'wt'))).toBe(main);
        expect(inMainCheckout(path.join(tmp, 'wt', 'apps', 'new'))).toBe(
            path.join(main, 'apps', 'new'),
        );
    });

    it('maps a worktree kept inside the main checkout, as Claude Code keeps them', () => {
        const wt = path.join(main, '.claude', 'worktrees', 'side');
        git(main, 'worktree', 'add', '-q', wt);
        expect(inMainCheckout(path.join(wt, 'apps'))).toBe(path.join(main, 'apps'));
    });

    it('leaves the main checkout, a submodule in it and a folder outside git as they are', () => {
        expect(inMainCheckout(path.join(main, 'apps'))).toBe(path.join(main, 'apps'));
        expect(fs.statSync(path.join(main, 'infra', '.git')).isFile()).toBe(true);
        expect(inMainCheckout(path.join(main, 'infra'))).toBe(path.join(main, 'infra'));
        expect(inMainCheckout(tmp)).toBe(tmp);
    });

    it('maps a submodule inside a worktree to the main checkout’s', () => {
        const wt = path.join(tmp, 'wt');
        git(main, 'worktree', 'add', '-q', wt);
        git(wt, 'submodule', '-q', 'update', '--init');
        expect(fs.statSync(path.join(wt, 'infra', '.git')).isFile()).toBe(true);
        expect(inMainCheckout(path.join(wt, 'infra'))).toBe(path.join(main, 'infra'));
    });

    it('leaves the worktree of a bare repository, which has no main checkout', () => {
        const bare = path.join(tmp, 'bare.git');
        git(tmp, 'clone', '-q', '--bare', main, bare);
        git(bare, 'worktree', 'add', '-q', path.join(tmp, 'bwt'));
        expect(inMainCheckout(path.join(tmp, 'bwt'))).toBe(path.join(tmp, 'bwt'));
    });
});

describe('resolveFile in a worktree', () => {
    it("finds the main checkout's claude.tsk, and --file and TSK_FILE still win", () => {
        const wt = path.join(main, '.claude', 'worktrees', 'side');
        git(main, 'worktree', 'add', '-q', wt);
        expect(fs.existsSync(path.join(wt, 'claude.tsk'))).toBe(true);
        const here = path.join(wt, 'apps');
        expect(resolveFile(undefined, {}, here)).toBe(path.join(main, 'claude.tsk'));
        expect(resolveFile('claude.tsk', {}, wt)).toBe(path.join(wt, 'claude.tsk'));
        expect(resolveFile(undefined, { TSK_FILE: path.join(wt, 'claude.tsk') }, here)).toBe(
            path.join(wt, 'claude.tsk'),
        );
    });
});
