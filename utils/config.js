#!/usr/bin/env node
// tnel's settings. Two files in the project folder, with the real environment
// on top of both:
//
//     .env          PORT, PM2_NAME, the token, the dashboard's password and the server
//     config.json   everything else — the domain, what to publish
//
// One reader for the server, the agent and the shell scripts, so none of them
// disagree about what is configured.
//
//     node utils/config.js get port 4100
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILE = process.env.TNEL_CONFIG ? path.resolve(process.env.TNEL_CONFIG) : path.join(ROOT, 'config.json');
const ENV_FILE = process.env.TNEL_ENV ? path.resolve(process.env.TNEL_ENV) : path.join(ROOT, '.env');

// The environment names that override a key, first one set wins.
const ENV = {
    port: ['TNEL_PORT', 'PORT'],
    host: ['TNEL_HOST'],
    // The server's own host name for subdomains, the old way. USE_SUBDOMAIN=true
    // with SERVER replaces it; serve.js still reads these when that is not set.
    domain: ['SERVICE_DOMAIN', 'TNEL_DOMAIN'],
    use_subdomain: ['USE_SUBDOMAIN'],
    token: ['TOKEN', 'TNEL_TOKEN'], // TNEL_TOKEN: the old name, still read
    password: ['PASSWORD', 'TNEL_PASSWORD'], // set, it locks the dashboard. TNEL_PASSWORD: the old name
    server: ['SERVER', 'TNEL_SERVER'], // TNEL_SERVER: the old name, still read
    pm2_name: ['PM2_NAME'],
};

// Keys read only from the environment and .env — a copy in config.json is ignored.
const ENV_ONLY = new Set(['domain', 'use_subdomain']);

/** .env as an object. Plain KEY=value lines; a missing file is an empty one. */
function readEnvFile() {
    let text;
    try {
        text = fs.readFileSync(ENV_FILE, 'utf8');
    } catch {
        return {};
    }
    const out = {};
    for (const line of text.split('\n')) {
        const match = /^\s*([\w.-]+)\s*=\s*(.*?)\s*$/.exec(line);
        if (!match) continue;
        out[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
    return out;
}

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

/**
 * A setting: the environment, then .env, then config.json (unless the key is
 * ENV_ONLY), then the fallback. Blank counts as unset.
 */
function get(key, fallback) {
    const names = ENV[key] || [];
    for (const name of names) {
        if (process.env[name]) return process.env[name];
    }
    const file = readEnvFile();
    for (const name of names) {
        if (file[name]) return file[name];
    }
    if (ENV_ONLY.has(key)) return fallback;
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

/**
 * Set one NAME=value line in .env, in place if it is already there, added at
 * the end if not. The rest of the file — comments, order — is left as it is.
 */
function setEnv(name, value) {
    let text = '';
    try {
        text = fs.readFileSync(ENV_FILE, 'utf8');
    } catch {
        /* no .env yet — this creates it */
    }
    const line = `${name}=${value}`;
    const existing = new RegExp(`^[ \\t]*${name}[ \\t]*=.*$`, 'm');
    if (existing.test(text)) text = text.replace(existing, () => line);
    else text = `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;

    const tmp = `${ENV_FILE}.tmp`;
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, ENV_FILE);
}

/** Take one key out of config.json, if the file has it. */
function unset(key) {
    const current = read();
    if (!(key in current)) return false;
    delete current[key];
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(current, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, FILE);
    return true;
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

module.exports = { FILE, ENV_FILE, ROOT, read, readEnvFile, get, set, setEnv, unset };
