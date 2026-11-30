// tnel publish / tnel unpublish — edit `tunnels` in config.json, the list the
// agent publishes when it is started with no targets.
//
//     tnel publish port=3000
//     tnel publish port=8080 host=192.168.1.20 name=blog
//     tnel publish                 show what is configured
//     tnel unpublish port=3000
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
        : 'Remove a local web server from `tunnels` in config.json.'}

The server and its token are read from .env (TNEL_SERVER, TNEL_TOKEN) or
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
 * After `tunnels` changed: the agent only reads it at startup, so one running
 * under PM2 is restarted here — or stopped, when nothing is left to publish.
 * One that is not running is left alone, with a word on how to start it.
 */
async function apply(left) {
    const missing = [];
    if (!config.get('server', '')) missing.push('TNEL_SERVER');
    if (!config.get('token', '')) missing.push('TNEL_TOKEN');
    if (missing.length) console.log(`Set ${missing.join(' and ')} in ${config.ENV_FILE} before starting the agent.`);

    if (!service.running().includes('agent')) {
        console.log('The agent is not running under PM2 — start it to apply: `tnel start agent`, or `tnel agent` in the foreground.');
        return 0;
    }
    // With nothing to publish the agent would only exit and be started again, over and over.
    if (left === 0) return service.stop(['agent']);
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
        console.log(`${describe(entry)} is already in ${config.FILE}.`);
        return 0;
    }
    // The same server again is a change to it (a new name), not a second copy.
    if (at >= 0 && !target.name && tunnels[at].name) entry.name = tunnels[at].name;

    if (!yes && !(await confirm(`Publish ${describe(entry).replace('  as ', ' as ')}?`))) {
        console.log('Nothing was changed.');
        return 1;
    }
    if (at >= 0) {
        tunnels[at] = entry;
    } else {
        tunnels.push(entry);
    }
    config.set('tunnels', tunnels);
    console.log(`${at >= 0 ? 'Updated' : 'Added'} ${describe(entry)} in ${config.FILE}.`);
    return apply(tunnels.length);
}

async function unpublish(args) {
    if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
        usage('unpublish');
        return args.length === 0 ? 2 : 0;
    }
    const target = parse(args);
    const tunnels = current();
    const kept = tunnels.filter((existing) => !same(existing, target));
    if (kept.length === tunnels.length) {
        console.error(`tnel unpublish: ${target.host}:${target.port} is not in ${config.FILE}`);
        return 1;
    }
    config.set('tunnels', kept);
    console.log(`Removed ${target.host}:${target.port} from ${config.FILE}.`);
    return apply(kept.length);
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
