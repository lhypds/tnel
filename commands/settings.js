// tnel set / tnel config — change the settings kept in .env.
//
//     tnel set token=abc123
//     tnel set server=https://tnel.example.com
//     tnel set server=… token=…     several at once
//     tnel config                    open .env in vim
'use strict';

const fs = require('node:fs');

const config = require('../utils/config.js');
const spawn = require('../utils/spawn.js');

// What `tnel set` can change, and the .env line each one is written as.
const KEYS = {
    token: 'TNEL_TOKEN',
    server: 'TNEL_SERVER',
    port: 'PORT',
    lock: 'TNEL_LOCK',
    password: 'TNEL_PASSWORD',
    pm2_name: 'PM2_NAME',
};

function usage() {
    console.log(`usage: tnel set KEY=VALUE [KEY=VALUE ...]

Write settings to ${config.ENV_FILE}.

  token=TOKEN        the server's token (TNEL_TOKEN)
  server=URL         the tnel server the agent connects to (TNEL_SERVER)
  port=4100          the port the server listens on (PORT)
  lock=true          lock the dashboard (TNEL_LOCK)
  password=SECRET    the password that opens it (TNEL_PASSWORD)
  pm2_name=tnel      the process name under PM2 (PM2_NAME)

Restart the server or the agent afterwards so it reads them (\`tnel restart\`).`);
}

function parse(args) {
    const out = [];
    for (const arg of args) {
        const equals = arg.indexOf('=');
        if (equals <= 0) throw new Error(`'${arg}' is not KEY=VALUE (try: tnel set token=…)`);
        const key = arg.slice(0, equals);
        const value = arg.slice(equals + 1);
        if (!(key in KEYS)) throw new Error(`unknown setting '${key}' (expected ${Object.keys(KEYS).map((k) => `${k}=`).join(', ')})`);
        if (out.some((entry) => entry.key === key)) throw new Error(`${key} is given twice`);
        if (/[\r\n]/.test(value)) throw new Error(`${key} cannot span lines`);
        out.push({ key, name: KEYS[key], value });
    }
    return out;
}

async function set(args) {
    if (!args.length || args[0] === 'help' || args[0] === '-h' || args[0] === '--help') {
        usage();
        return args.length ? 0 : 2;
    }
    let entries;
    try {
        entries = parse(args);
    } catch (err) {
        console.error(`tnel set: ${err.message}`);
        return 2;
    }
    for (const { key, name, value } of entries) {
        config.setEnv(name, value);
        console.log(`${key}: saved as ${name} in ${config.ENV_FILE}`);
        if (process.env[name] && process.env[name] !== value) {
            console.error(`warning: ${name} in the environment overrides .env — unset it, or this value is not the one used.`);
        }
    }
    console.log('Restart the server or the agent to use it (`tnel restart`).');
    return 0;
}

async function edit(args) {
    if (args.length) {
        console.error('usage: tnel config');
        return 2;
    }
    if (!fs.existsSync(config.ENV_FILE)) {
        // Start from the example, so every setting is there with its comment.
        const example = `${config.ENV_FILE}.example`;
        const text = fs.existsSync(example) ? fs.readFileSync(example, 'utf8') : '';
        fs.writeFileSync(config.ENV_FILE, text, { mode: 0o600 });
    }
    const editor = process.platform === 'win32' ? 'notepad' : 'vim';
    const result = spawn.run(editor, [config.ENV_FILE], { stdio: 'inherit' });
    if (result.error) {
        console.error(`tnel config: could not run ${editor} — edit ${config.ENV_FILE} by hand`);
        return 1;
    }
    return result.status || 0;
}

module.exports = { set, edit };
