// tnel start / stop / restart / status — the server or the agent in the background, under PM2.
//
// Written in Node rather than as a shell script so that it is the same command
// on Windows, macOS and Linux; start.sh and stop.sh are one-line wrappers
// around it, kept for the deploy scripts that call them by name.
'use strict';

const path = require('node:path');
const readline = require('node:readline');

const config = require('../utils/config.js');
const { run } = require('../utils/spawn.js');

function pm2(args, quiet) {
    const result = run('pm2', args, {
        cwd: config.ROOT,
        stdio: quiet ? 'ignore' : 'inherit',
    });
    return result.error ? 127 : result.status;
}

/** PM2's process list, or null when pm2 is missing or answers nonsense. */
function processes() {
    const result = run('pm2', ['jlist'], { cwd: config.ROOT, encoding: 'utf8' });
    if (result.error || result.status !== 0) return null;
    // pm2 can print notices before the JSON — "[PM2] Spawning PM2 daemon",
    // "[PM2][WARN] …" — which start with a bracket too. The list is the line
    // that parses as one.
    const lines = result.stdout.split(/\r?\n/).reverse();
    for (const line of lines) {
        const text = line.trim();
        if (!text.startsWith('[')) continue;
        try {
            const list = JSON.parse(text);
            if (Array.isArray(list)) return list;
        } catch {
            /* a notice, not the list */
        }
    }
    return null;
}

/** The PM2 names of the service and the agent. */
function names() {
    const base = String(config.get('pm2_name', 'tnel'));
    return { server: base, agent: `${base}-agent` };
}

const SCRIPTS = { server: 'serve.js', agent: 'agent.js' };

const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * This install's server or agent in PM2's list — under the configured name,
 * or under any other. PM2_NAME is read from the environment first, so a
 * `tnel publish` run from a shell that has another project's PM2_NAME starts
 * the agent under that name; found only by name, it would be missed by every
 * later command, and go on publishing what was unpublished.
 */
function mine(list, which) {
    const script = path.join(config.ROOT, SCRIPTS[which]);
    const name = names()[which];
    return list.filter((p) => {
        if (p.name === name) return true;
        const env = p.pm2_env || {};
        if (!env.pm_exec_path || !samePath(path.resolve(env.pm_exec_path), script)) return false;
        // The same script reading another config.json (TNEL_CONFIG) is a
        // different tnel, and not this one's to stop.
        const file = env.TNEL_CONFIG ? path.resolve(env.TNEL_CONFIG) : path.join(config.ROOT, 'config.json');
        return samePath(file, config.FILE);
    });
}

/** Which of the server and the agent PM2 has online right now. */
function running() {
    const list = processes() || [];
    const online = (which) => mine(list, which).some((p) => p.pm2_env && p.pm2_env.status === 'online');
    return Object.keys(names()).filter(online);
}

/** 3d 4h, 5m, 12s — how long something has been up. */
function since(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m`;
    return `${s}s`;
}

/** tnel status — the service and the agent, as PM2 has them. */
function status(args) {
    if (args.length) {
        console.error('usage: tnel status');
        return 2;
    }
    const list = processes();
    if (!list) {
        console.error('pm2 not found — npm install -g pm2');
        return 1;
    }
    const rows = Object.entries(names()).map(([which, configured]) => {
        let name = configured;
        // Under its own name, or else whatever name this install's copy runs under.
        const p = list.find((entry) => entry.name === name) || mine(list, which)[0];
        if (p) name = p.name;
        const env = (p && p.pm2_env) || {};
        const state = p ? env.status : 'not started';
        let detail = '';
        if (state === 'online') {
            detail = `up ${since(Date.now() - env.pm_uptime)}`;
            if (env.restart_time) detail += `, ${env.restart_time} restart${env.restart_time === 1 ? '' : 's'}`;
            if (which === 'server') detail += `, http://${config.get('host', '127.0.0.1')}:${config.get('port', 4100)}`;
            else detail += `, to ${config.get('server', '(no server configured)')}`;
        }
        return [which === 'server' ? 'service' : 'agent', name, state, detail];
    });
    const width = (i) => Math.max(...rows.map((row) => row[i].length));
    for (const row of rows) {
        console.log(`${row[0].padEnd(width(0))}  ${row[1].padEnd(width(1))}  ${row[2].padEnd(width(2))}  ${row[3]}`.trimEnd());
    }
    return 0;
}

function hasPm2() {
    return pm2(['--version'], true) === 0;
}

/**
 * A list to pick one from with the up and down arrows, Enter to take it.
 * Resolves to the index picked, or to null when it was cancelled (Esc, Ctrl+C).
 */
function choose(title, options) {
    const { stdin, stdout } = process;
    return new Promise((resolve) => {
        let at = 0;
        const draw = (again) => {
            // Back up over the list drawn before, then draw it over.
            if (again) stdout.write(`\x1b[${options.length}A`);
            options.forEach((option, i) => {
                stdout.write(`\x1b[2K${i === at ? `\x1b[7m > ${option} \x1b[0m` : `   ${option}`}\n`);
            });
        };
        const done = (picked) => {
            stdin.off('keypress', onKey);
            stdin.setRawMode(false);
            stdin.pause();
            stdout.write('\x1b[?25h');
            resolve(picked);
        };
        const onKey = (_text, key = {}) => {
            if (key.name === 'up' || key.name === 'k') at = (at + options.length - 1) % options.length;
            else if (key.name === 'down' || key.name === 'j') at = (at + 1) % options.length;
            else if (key.name === 'return' || key.name === 'enter') return done(at);
            else if (key.name === 'escape' || key.name === 'q' || (key.ctrl && key.name === 'c')) return done(null);
            else return undefined;
            return draw(true);
        };

        stdout.write(`${title}\n\x1b[?25l`);
        draw(false);
        readline.emitKeypressEvents(stdin);
        stdin.setRawMode(true);
        stdin.resume();
        stdin.on('keypress', onKey);
    });
}

/** `tnel start` is the service and `tnel start agent` the agent; anything else is a mistake. */
function target(args, command) {
    // The service is the server: serve.js, under PM2.
    const which = !args[0] || args[0] === 'service' ? 'server' : args[0];
    if (args.length > 1 || !['server', 'agent'].includes(which)) {
        console.error(`usage: tnel ${command} [service|agent]`);
        return null;
    }
    return { which, name: names()[which] };
}

/**
 * Nothing named, and someone at the keyboard: ask which. A script (start.sh, a
 * deploy hook) has no terminal and gets the service, as it always has.
 * Resolves to the arguments to go on with, or to null when it was cancelled.
 */
async function ask(args, verb) {
    if (args.length || !process.stdin.isTTY || !process.stdout.isTTY) return args;
    const kinds = ['service', 'agent'];
    const picked = await choose(`${verb} which? (↑/↓, Enter)`, kinds);
    return picked === null ? null : [kinds[picked]];
}

async function start(args, command = 'start') {
    args = await ask(args, command === 'restart' ? 'Restart' : 'Start');
    if (args === null) return 130;
    const wanted = target(args, command);
    if (!wanted) return 2;
    if (!hasPm2()) {
        console.error('pm2 not found — npm install -g pm2');
        return 1;
    }

    // Every copy of it PM2 has, whatever name it was started under: there is
    // one config.json, so there is one agent (or server) to an install.
    const old = new Set(mine(processes() || [], wanted.which).map((p) => p.name));
    if (pm2(['describe', wanted.name], true) === 0) old.add(wanted.name);
    if (old.size) {
        console.log('Restarting...');
        // PM2 restart keeps the entry it cached when the process was created.
        // Recreate it so changes in ecosystem.config.cjs and .env take effect.
        for (const name of old) pm2(['delete', name], true);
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

/** The same as start — which stops what is running first — under the name people reach for. */
function restart(args) {
    return start(args, 'restart');
}

async function stop(args) {
    args = await ask(args, 'Stop');
    if (args === null) return 130;
    const wanted = target(args, 'stop');
    if (!wanted) return 2;
    if (!hasPm2()) {
        console.error('pm2 not found — npm install -g pm2');
        return 1;
    }
    console.log('Stopping...');
    const all = new Set([wanted.name, ...mine(processes() || [], wanted.which).map((p) => p.name)]);
    for (const name of all) {
        if (pm2(['stop', name], true) === 0) console.log(`Stopped ${name}.`);
        else console.log(`${name} was not running`);
    }
    return 0;
}

module.exports = { start, stop, restart, status, choose, running, hasPm2 };
