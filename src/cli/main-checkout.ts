import fs from 'node:fs';
import path from 'node:path';

/**
 * `dir` as the main checkout has it when `dir` is inside a linked worktree
 * (`git worktree add`), else `dir` itself. A worktree's own `claude.tsk` is a
 * snapshot from where its branch began, which no other session or TUI sees, so
 * the file lookup starts from the main checkout instead.
 *
 * Read from git's layout (gitrepository-layout(5)) rather than by running git,
 * which would cost a process on every call and stop at a submodule: a linked
 * worktree's `.git` is a file naming its gitdir, and only a linked worktree's
 * gitdir has a `commondir` file. A submodule's `.git` is a file too, but its
 * gitdir has none, so the walk goes on past it; a submodule inside a worktree
 * still finds the worktree above it.
 */
export function inMainCheckout(dir: string): string {
    const start = path.resolve(dir);
    for (let root = start; ; root = path.dirname(root)) {
        const main = mainCheckoutOf(root);
        if (main) return path.join(main, path.relative(root, start));
        if (path.dirname(root) === root) return start;
    }
}

/** The main checkout, when `root` is the top folder of one of its linked worktrees. */
function mainCheckoutOf(root: string): string | undefined {
    const dotGit = readIfThere(path.join(root, '.git'));
    const named = dotGit && /^gitdir:(.+)$/m.exec(dotGit)?.[1]?.trim();
    if (!named) return undefined;
    const gitDir = path.resolve(root, named);
    const common = readIfThere(path.join(gitDir, 'commondir'))?.trim();
    if (!common) return undefined;
    const commonDir = path.resolve(gitDir, common);
    // A bare repository's worktrees have no main checkout to go to.
    if (path.basename(commonDir) !== '.git' || !fs.existsSync(commonDir)) return undefined;
    return path.dirname(commonDir);
}

/** A file's text, or undefined where there's none: missing, or a folder (a repository's own `.git`). */
function readIfThere(file: string): string | undefined {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') return undefined;
        throw e;
    }
}
