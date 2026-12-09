// tnel publish / tnel unpublish — edit `tunnels` in config.json, the list the
// agent publishes when it is started with no targets.
//
//     tnel publish port=3000
//     tnel publish port=8080 host=192.168.1.20 name=blog
//     tnel publish                 show what is configured
//     tnel unpublish port=3000
//     tnel unpublish               pick one from a list
'use strict';

const readline = require('node:readline');

const config = require('../utils/config.js');
const service = require('./service.js');

const KEYS = ['port', 'host', 'name'];

function usage(command) {
    console.log(`usage: tnel ${command} port=PORT [host=HOST]${command === 'publish' ? ' [name=NAME]' : ''}

${command === 'publish'
        ? `Add a local web server to \`tunnels\` in config.json, so the agent publishes it.
With no arguments, list what is configured.

  port=3000              localhost:3000
  host=192.168.1.20      another machine on this network (default: localhost)
  name=blog              the name in its URL (default: <machine>-<port>)
  -y, --yes              do not ask before publishing`
        : `Remove a local web server from \`tunnels\` in config.json.
With no arguments, pick one from a list.`}

The server and its token are read from .env (SERVER, TOKEN) or
config.json; this command does not touch them.`);
}

/** port=3000 host=… name=… — and a bare 3000, since that is what the agent takes. */
function parse(args) {
    const out = {};
    for (const arg of args) {
        const equals = arg.indexOf('=');
        const key = equals > 0 ? arg.slice(0, equals) : 'port';
        const value = equals > 0 ? arg.slice(equals + 1) : arg;
        if (!KEYS.includes(key)) throw new Error(`unknown setting '${key}' (expected ${KEYS.map((k) => `${k}=`).join(', ')})`);
        if (key in out) throw new Error(`${key} is given twice`);
        if (value === '') throw new Error(`${key} is empty`);
        out[key] = value;
    }
    if (out.port === undefined) throw new Error('no port (try: port=3000)');
    const port = Number(out.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`'${out.port}' is not a port (1–65535)`);
    return { port, host: out.host || 'localhost', name: out.name };
}

function current() {
    const tunnels = config.read().tunnels;
    if (tunnels === undefined) return [];
    if (!Array.isArray(tunnels)) throw new Error(`${config.FILE}: \`tunnels\` is not a list`);
    return tunnels;
}

const same = (entry, target) => entry && Number(entry.port) === target.port && (entry.host || 'localhost') === target.host;

function describe(entry) {
    return `${entry.host || 'localhost'}:${entry.port}${entry.name ? `  as ${entry.name}` : ''}`;
}

/**
 * Why the agent cannot be started, or null when it can: no server or token to
 * connect with, or no PM2 to run it under.
 */
function cannotStart() {
    const problems = [];
    if (!config.get('server', '')) problems.push(`no server — set SERVER in ${config.ENV_FILE}`);
    if (!config.get('token', '')) {
        problems.push(`no token — set TOKEN in ${config.ENV_FILE}, or run \`tnel token refresh\` to set one`);
    }
    if (!service.hasPm2()) problems.push('pm2 not found — npm install -g pm2');
    return problems.length ? problems : null;
}

/**
 * After `tunnels` changed: the agent only reads it at startup, so it is
 * (re)started under PM2 here — or stopped, when nothing is left to publish.
 * An agent that is not running is started by publish, not by unpublish.
 */
async function apply(left, startIfStopped) {
    const running = service.running().includes('agent');
    if (!running && !startIfStopped) return 0;
    // With nothing to publish the agent would only exit and be started again, over and over.
    if (left === 0) return running ? service.stop(['agent']) : 0;
    return service.start(['agent']);
}

/**
 * A yes or no at the keyboard; Enter is yes. With no terminal to ask in — a
 * script, a pipe — there is nobody to answer, and it goes ahead.
 */
function confirm(question) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return Promise.resolve(true);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => {
        let answered = false;
        rl.question(`${question} [Y/n] `, (answer) => {
            answered = true;
            rl.close();
            resolve(/^(y|yes)?$/i.test(answer.trim()));
        });
        // Ctrl+C or Ctrl+D at the question is a no.
        rl.on('close', () => {
            if (answered) return;
            process.stdout.write('\n');
            resolve(false);
        });
    });
}

async function publish(args) {
    if (args.includes('-h') || args.includes('--help')) {
        usage('publish');
        return 0;
    }
    const tunnels = current();
    if (args.length === 0) {
        if (tunnels.length === 0) console.log('Nothing is configured to publish (try: tnel publish port=3000).');
        for (const entry of tunnels) console.log(describe(entry));
        return 0;
    }

    const yes = args.some((arg) => arg === '-y' || arg === '--yes');
    const target = parse(args.filter((arg) => arg !== '-y' && arg !== '--yes'));
    // Only what was asked for is written: no host for localhost, no empty name.
    const entry = { port: target.port };
    if (target.host !== 'localhost') entry.host = target.host;
    if (target.name) entry.name = target.name;

    const at = tunnels.findIndex((existing) => same(existing, target));
    if (at >= 0 && JSON.stringify(tunnels[at]) === JSON.stringify(entry)) {
        // Nothing to write, but the agent is still (re)started: publishing
        // again is how to bring a page back that is not up.
        console.log(`${describe(entry)} is already in ${config.FILE}.`);
        return apply(tunnels.length, true);
    }
    // The same server again is a change to it (a new name), not a second copy.
    if (at >= 0 && !target.name && tunnels[at].name) entry.name = tunnels[at].name;

    // Publishing means starting the agent. When it cannot start, stop here,
    // before anything is asked or written: a config.json entry nothing serves
    // would only look published.
    const problems = cannotStart();
    if (problems) {
        console.error(`tnel publish: the agent cannot start, so nothing was published:`);
        for (const problem of problems) console.error(`  ${problem}`);
        return 1;
    }

    if (!yes && !(await confirm(`Publish ${describe(entry).replace('  as ', ' as ')}?`))) {
        console.log('Nothing was changed.');
        return 1;
    }
    const before = config.read().tunnels;
    const next = tunnels.slice();
    if (at >= 0) {
        next[at] = entry;
    } else {
        next.push(entry);
    }
    // The agent reads `tunnels` when it starts, so it is written first — and
    // put back as it was if the agent then fails to start.
    config.set('tunnels', next);
    const status = await apply(next.length, true);
    if (status !== 0) {
        if (before === undefined) config.unset('tunnels');
        else config.set('tunnels', before);
        console.error(`tnel publish: the agent did not start, so nothing was published (${config.FILE} is unchanged).`);
        console.error('  If the token is the problem, `tnel token refresh` sets a new one.');
        return status;
    }
    console.log(`${at >= 0 ? 'Updated' : 'Added'} ${describe(entry)} in ${config.FILE}.`);
    return 0;
}

async function unpublish(args) {
    if (args.includes('-h') || args.includes('--help')) {
        usage('unpublish');
        return 0;
    }
    const tunnels = current();
    let target;
    if (args.length === 0) {
        // Nothing named: pick one from what is configured. With no terminal to
        // pick in — a script, a pipe — there is nobody to ask.
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
            usage('unpublish');
            return 2;
        }
        if (tunnels.length === 0) {
            console.log('Nothing is configured to publish.');
            return 0;
        }
        const picked = await service.choose('Unpublish which? (↑/↓, Enter)', tunnels.map(describe));
        if (picked === null) {
            console.log('Nothing was changed.');
            return 130;
        }
        const entry = tunnels[picked];
        target = { port: Number(entry.port), host: entry.host || 'localhost' };
    } else {
        target = parse(args);
    }
    const kept = tunnels.filter((existing) => !same(existing, target));
    if (kept.length === tunnels.length) {
        console.error(`tnel unpublish: ${target.host}:${target.port} is not in ${config.FILE}`);
        return 1;
    }
    config.set('tunnels', kept);
    console.log(`Removed ${target.host}:${target.port} from ${config.FILE}.`);
    return apply(kept.length, false);
}

function run(fn, command) {
    return async (args) => {
        try {
            return await fn(args);
        } catch (err) {
            console.error(`tnel ${command}: ${err.message}`);
            return 2;
        }
    };
}

module.exports = { publish: run(publish, 'publish'), unpublish: run(unpublish, 'unpublish'), parse };
