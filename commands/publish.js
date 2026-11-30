// tnel publish / tnel unpublish — edit `tunnels` in config.json, the list the
// agent publishes when it is started with no targets.
//
//     tnel publish port=3000
//     tnel publish port=8080 host=192.168.1.20 name=blog
//     tnel publish                 show what is configured
//     tnel unpublish port=3000
'use strict';

const config = require('../utils/config.js');

const KEYS = ['port', 'host', 'name'];

function usage(command) {
    console.log(`usage: tnel ${command} port=PORT [host=HOST]${command === 'publish' ? ' [name=NAME]' : ''}

${command === 'publish'
        ? `Add a local web server to \`tunnels\` in config.json, so the agent publishes it.
With no arguments, list what is configured.

  port=3000              localhost:3000
  host=192.168.1.20      another machine on this network (default: localhost)
  name=blog              the name in its URL (default: <machine>-<port>)`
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

/** What is still missing before `tnel agent` can run, said once at the end. */
function hint() {
    const missing = [];
    if (!config.get('server', '')) missing.push('TNEL_SERVER');
    if (!config.get('token', '')) missing.push('TNEL_TOKEN');
    if (missing.length) console.log(`Set ${missing.join(' and ')} in ${config.ENV_FILE} before starting the agent.`);
    console.log('A running agent reads this at startup — restart it to apply: `tnel agent`, or `tnel start agent` under PM2.');
}

function publish(args) {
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

    const target = parse(args);
    // Only what was asked for is written: no host for localhost, no empty name.
    const entry = { port: target.port };
    if (target.host !== 'localhost') entry.host = target.host;
    if (target.name) entry.name = target.name;

    const at = tunnels.findIndex((existing) => same(existing, target));
    if (at >= 0 && JSON.stringify(tunnels[at]) === JSON.stringify(entry)) {
        console.log(`${describe(entry)} is already in ${config.FILE}.`);
        return 0;
    }
    if (at >= 0) {
        // The same server again is a change to it (a new name), not a second copy.
        if (!target.name && tunnels[at].name) entry.name = tunnels[at].name;
        tunnels[at] = entry;
    } else {
        tunnels.push(entry);
    }
    config.set('tunnels', tunnels);
    console.log(`${at >= 0 ? 'Updated' : 'Added'} ${describe(entry)} in ${config.FILE}.`);
    hint();
    return 0;
}

function unpublish(args) {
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
    hint();
    return 0;
}

function run(fn, command) {
    return (args) => {
        try {
            return fn(args);
        } catch (err) {
            console.error(`tnel ${command}: ${err.message}`);
            return 2;
        }
    };
}

module.exports = { publish: run(publish, 'publish'), unpublish: run(unpublish, 'unpublish'), parse };
