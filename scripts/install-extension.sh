#!/usr/bin/env bash
# Install the packaged VSIX into the VS Code this machine (or container) is
# running, so a change can be exercised in the real editor straight away.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# By version, not "newest file in artifacts/" — that directory keeps old builds.
version="$(node -p "require('./package.json').version")"
vsix="artifacts/tsk-${version}.vsix"
if [[ ! -f "$vsix" ]]; then
    echo "$vsix not found — run \`task package\` first." >&2
    exit 1
fi

# In a container or over SSH, VS Code runs a server here (`node …/out/server-main.js`),
# and its own CLI, `bin/code-server` beside that node, installs into the server's
# extensions folder itself. Not `code` from a VS Code terminal (the remote CLI): that
# hands the install to a window and waits for it, and a window that's idle or away
# installs it whenever it's back, long after the CLI has given up. The newest server,
# if VS Code versions differ; with the folders it was started with. Its node is
# argv[0], the path it was started by.
server="$(ps -eo pid=,args= --sort=start_time | awk '$3 ~ /\/out\/server-main\.js$/ { pid = $1 } END { print pid }')"
install=()
if [[ -n "$server" ]]; then
    mapfile -d '' argv <"/proc/$server/cmdline"
    install=("$(dirname "${argv[0]}")/bin/code-server")
    for ((i = 0; i < ${#argv[@]} - 1; i++)); do
        case "${argv[i]}" in
        --server-data-dir | --extensions-dir) install+=("${argv[i]}" "${argv[i + 1]}") ;;
        esac
    done
elif command -v code >/dev/null 2>&1; then
    # A desktop VS Code: its `code` installs itself too.
    install=(code)
else
    echo "no VS Code server running here, and no \`code\` on PATH." >&2
    exit 1
fi

# --force is load-bearing: the version rarely changes between iterations, and
# without it an install of the same version is a silent no-op.
wait_for="${TSK_INSTALL_TIMEOUT:-60}"
status=0
timeout "$wait_for" "${install[@]}" --install-extension "$vsix" --force || status=$?
if ((status == 124)); then
    echo "${install[0]} didn't finish installing within ${wait_for} s." >&2
fi
if ((status != 0)); then
    exit "$status"
fi

echo "tsk ${version} installed — run the Developer: Reload Window command to load it."
