#!/usr/bin/env node
// tnel's settings: config.json in the project folder, with the environment on
// top. One reader for the server, the agent and the shell scripts, so none of
// them disagree about what is configured.
//
//     node utils/config.js get port 4100
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILE = process.env.TNEL_CONFIG ? path.resolve(process.env.TNEL_CONFIG) : path.join(ROOT, 'config.json');

// The environment names that override a key, first one set wins.
const ENV = {
    port: ['TNEL_PORT', 'PORT'],
    host: ['TNEL_HOST'],
    domain: ['TNEL_DOMAIN'],
    token: ['TNEL_TOKEN'],
    server: ['TNEL_SERVER'],
    pm2_name: ['PM2_NAME'],
};

function read() {
    if (!fs.existsSync(FILE)) return {};
    let parsed;
    try {
        parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch (err) {
        throw new Error(`${FILE}: ${err.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`${FILE}: expected a JSON object`);
    }
    return parsed;
}

/** A setting: the environment, then config.json, then the fallback. Blank counts as unset. */
function get(key, fallback) {
    for (const name of ENV[key] || []) {
        if (process.env[name]) return process.env[name];
    }
    const value = read()[key];
    return value === undefined || value === null || value === '' ? fallback : value;
}

/** Write one key back to config.json. The file holds the token, so it is kept private. */
function set(key, value) {
    const next = { ...read(), [key]: value };
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, FILE);
}

if (require.main === module) {
    const [command, key, fallback = ''] = process.argv.slice(2);
    if (command !== 'get' || !key) {
        console.error('usage: node utils/config.js get KEY [FALLBACK]');
        process.exit(2);
    }
    const value = get(key, fallback);
    console.log(typeof value === 'object' ? JSON.stringify(value) : String(value));
}

module.exports = { FILE, ROOT, read, get, set };
