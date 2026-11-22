import { type Click, clickedTaskId } from '../lib/clicked-task';
import { tmuxSocket } from '../lib/tui-channel';
import { runTmux, type Tmux } from './select-clicked';

export interface CopyClickIn extends Click {
    /** The tmux client the click came from: its terminal gets the clipboard. */
    readonly client: string;
}

export interface CopyClickedIo {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly out: (text: string) => void;
    readonly err: (text: string) => void;
    readonly tmux?: Tmux;
}

/**
 * `tsk copy-clicked`, which a tmux binding runs on an Alt+Click (README): the
 * `tsk:<id>` under the mouse, whole, into a tmux buffer and, through
 * `set-buffer -w`, the clicking client's terminal's clipboard (OSC 52). A
 * double-click can't: in a pane that takes the mouse (Claude's), the program
 * picks the word, and it ends at the `:`. With no task there, nothing happens.
 */
export async function copyClicked(click: CopyClickIn, io: CopyClickedIo): Promise<number> {
    const id = clickedTaskId(click);
    if (!id) return 0;
    const socket = tmuxSocket(io.env);
    if (!socket) {
        io.err('tsk: copy-clicked: TMUX is unset');
        return 1;
    }
    const tmux = io.tmux ?? runTmux;
    const ref = `tsk:${id}`;
    await tmux(socket, ['set-buffer', '-w', '-t', click.client, '--', ref]);
    await tmux(socket, ['display-message', '-l', '-c', click.client, `copied ${ref}`]);
    io.out(`copied ${ref}`);
    return 0;
}
