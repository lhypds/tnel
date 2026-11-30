// tnel start / tnel stop — the server or the agent in the background, under PM2.
//
// Written in Node rather than as a shell script so that it is the same command
// on Windows, macOS and Linux; start.sh and stop.sh are one-line wrappers
// around it, kept for the deploy scripts that call them by name.
'use strict';

const { spawnSync } = require('node:child_process');

const config = require('../utils/config.js');

// On Windows pm2 is pm2.cmd, which only a shell can run.
const SHELL = process.platform === 'win32';

/** Arguments are joined into one line for the Windows shell, so quote what has spaces. */
function quote(arg) {
    return SHELL && /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

function pm2(args, quiet) {
    const result = spawnSync('pm2', args.map(quote), {
        cwd: config.ROOT,
        shell: SHELL,
        stdio: quiet ? 'ignore' : 'inherit',
    });
    return result.error ? 127 : result.status;
}

function hasPm2() {
    return pm2(['--version'], true) === 0;
}

/** `tnel start` is the server and `tnel start agent` the agent; anything else is a mistake. */
function target(args, command) {
    const which = args[0] || 'server';
    if (args.length > 1 || !['server', 'agent'].includes(which)) {
        console.error(`usage: tnel ${command} [agent]`);
        return null;
    }
    const base = String(config.get('pm2_name', 'tnel'));
    return { which, name: which === 'agent' ? `${base}-agent` : base };
}

function start(args) {
    const wanted = target(args, 'start');
    if (!wanted) return 2;
    if (!hasPm2()) {
        console.error('pm2 not found — npm install -g pm2');
        return 1;
    }

    if (pm2(['describe', wanted.name], true) === 0) {
        console.log('Restarting...');
        // PM2 restart keeps the entry it cached when the process was created.
        // Recreate it so changes in ecosystem.config.cjs and .env take effect.
        pm2(['delete', wanted.name], true);
    } else {
        console.log('Starting...');
    }
    const status = pm2(['start', 'ecosystem.config.cjs', '--only', wanted.name, '--update-env']);
    if (status !== 0) return status || 1;

    if (wanted.which === 'agent') {
        console.log(`tnel agent connecting to ${config.get('server', '(no server configured)')}`);
        console.log(`what it published: pm2 logs ${wanted.name}`);
    } else {
        const base = `http://${config.get('host', '127.0.0.1')}:${config.get('port', 4100)}`;
        console.log(`tnel listening on ${base}`);
        console.log(`health check: ${base}/health`);
    }
    return 0;
}

function stop(args) {
    const wanted = target(args, 'stop');
    if (!wanted) return 2;
    if (!hasPm2()) {
        console.error('pm2 not found — npm install -g pm2');
        return 1;
    }
    console.log('Stopping...');
    if (pm2(['stop', wanted.name], true) === 0) console.log(`Stopped ${wanted.name}.`);
    else console.log(`${wanted.name} was not running`);
    return 0;
}

module.exports = { start, stop };
