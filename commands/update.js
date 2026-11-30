// tnel update — bring this checkout up to date, then restart what was running.
//
// The same steps as restart.sh (pull, install, rebuild the dashboard), in Node
// so it is one command on Windows, macOS and Linux — and it only restarts the
// server or the agent if PM2 has it running, rather than starting one.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const config = require('../utils/config.js');
const service = require('./service.js');

// On Windows pnpm and pm2 are .cmd files, which only a shell can run.
const SHELL = process.platform === 'win32';

function run(command, args) {
    const result = spawnSync(command, args, { cwd: config.ROOT, shell: SHELL, stdio: 'inherit' });
    return result.error ? 127 : result.status;
}

function capture(command, args) {
    const result = spawnSync(command, args, { cwd: config.ROOT, shell: SHELL, encoding: 'utf8' });
    return result.error || result.status !== 0 ? null : result.stdout;
}

function version() {
    try {
        return fs.readFileSync(path.join(config.ROOT, 'VERSION'), 'utf8').trim();
    } catch {
        return 'unknown';
    }
}

/** Which of the server and the agent PM2 has online right now. */
function running() {
    const out = capture('pm2', ['jlist']);
    if (!out) return [];
    let list;
    try {
        // pm2 can print notices before the JSON.
        list = JSON.parse(out.slice(out.indexOf('[')));
    } catch {
        return [];
    }
    const base = String(config.get('pm2_name', 'tnel'));
    const online = (name) => list.some((p) => p.name === name && p.pm2_env && p.pm2_env.status === 'online');
    return [
        online(base) && 'server',
        online(`${base}-agent`) && 'agent',
    ].filter(Boolean);
}

function update(args) {
    if (args.length) {
        console.error('usage: tnel update');
        return 2;
    }
    if (!fs.existsSync(path.join(config.ROOT, '.git'))) {
        console.error(`tnel update: ${config.ROOT} is not a git checkout — download the new release instead`);
        return 1;
    }

    const before = capture('git', ['rev-parse', 'HEAD']);
    if (before === null) {
        console.error('tnel update: git not found, or this checkout is broken');
        return 1;
    }
    const from = version();

    console.log('Pulling latest code...');
    let status = run('git', ['pull', '--ff-only']);
    if (status !== 0) return status || 1;

    if (capture('git', ['rev-parse', 'HEAD']) === before) {
        console.log(`tnel ${from} is already up to date.`);
        return 0;
    }

    console.log('Installing dependencies...');
    status = run('pnpm', ['install']);
    if (status !== 0) {
        if (status === 127) console.error('pnpm not found — npm install -g pnpm');
        return status || 1;
    }

    // web/dist (the built dashboard) is git-ignored, so it is rebuilt after every pull.
    console.log('Rebuilding the dashboard...');
    status = run('pnpm', ['run', 'build']);
    if (status !== 0) return status || 1;

    for (const which of running()) {
        status = service.start(which === 'agent' ? ['agent'] : []);
        if (status !== 0) return status;
    }

    const to = version();
    console.log(from === to ? `Updated tnel ${to}.` : `Updated tnel ${from} → ${to}.`);
    return 0;
}

module.exports = { update };
