// The `tnel` command: one name for the server, the agent and the PM2 scripts.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HERE = __dirname;

function version() {
    try {
        return fs.readFileSync(path.join(HERE, 'VERSION'), 'utf8').trim();
    } catch {
        return 'unknown';
    }
}

function usage() {
    console.log(`tnel ${version()} — publish a web server on your inner network at a public URL

usage: tnel <command> [options]

  serve              Run the public server in the foreground
  agent [TARGET...]  Publish local servers through it, in the foreground
                     (tnel agent 8033, tnel agent blog=8033 192.168.1.20:8080)

  start [agent]      Run the server — or the agent — in the background under PM2
  stop [agent]       Stop it
  token              Print the agent token from config.json

  version            Print the version
  help               Show this help

\`tnel serve --help\` and \`tnel agent --help\` list each one's options.`);
}

function script(name, args) {
    const result = spawnSync(path.join(HERE, name), args, { stdio: 'inherit' });
    if (result.error) throw result.error;
    return result.status === null ? 1 : result.status;
}

async function main(argv) {
    const [command, ...rest] = argv;

    switch (command) {
        case undefined:
        case 'help':
        case '-h':
        case '--help':
            usage();
            return 0;
        case 'version':
        case '-v':
        case '--version':
            console.log(version());
            return 0;
        case 'serve':
            return require('./serve.js').main(rest);
        case 'agent':
            return require('./agent.js').main(rest);
        case 'start':
            return script('start.sh', rest);
        case 'stop':
            return script('stop.sh', rest);
        case 'token': {
            const token = require('./utils/config.js').get('token', '');
            if (!token) {
                console.error('tnel: no token yet — `tnel serve` generates one on first start');
                return 1;
            }
            console.log(token);
            return 0;
        }
        default:
            console.error(`tnel: unknown command '${command}' (try: tnel help)`);
            return 2;
    }
}

module.exports = { main };
