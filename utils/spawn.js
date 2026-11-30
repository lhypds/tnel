// Run a command the same way on Windows as on macOS and Linux.
//
// On Windows pm2 and pnpm are .cmd files, which only cmd.exe can run. Node
// warns (DEP0190) when arguments are passed alongside `shell: true`, since it
// only joins them; so on Windows the command line is built here, quoted, and
// handed to the shell as one string.
'use strict';

const { spawnSync } = require('node:child_process');

const WINDOWS = process.platform === 'win32';

/** One argument for cmd.exe: quoted when it has spaces or characters cmd treats specially. */
function quote(arg) {
    const text = String(arg);
    return /[\s"&|<>^()%!]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** spawnSync(command, args, options), minus the warning and the quoting on Windows. */
function run(command, args = [], options = {}) {
    if (!WINDOWS) return spawnSync(command, args, options);
    return spawnSync([command, ...args.map(quote)].join(' '), { ...options, shell: true });
}

module.exports = { run };
