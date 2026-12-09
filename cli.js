// The `tnel` command: one name for the server, the agent and running either
// under PM2. Nothing here goes through a shell script, so every command is the
// same on Windows as on macOS and Linux.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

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

  start [service|agent]    Run the service (the public server) or the agent in
                           the background under PM2; with neither named, pick
                           one with the arrow keys
  stop [service|agent]     Stop it
  restart [service|agent]  Stop it and start it again
  status                   Show whether the service and the agent are running

  publish port=3000        Have the agent publish a local server (also
                           host=192.168.1.20, name=blog; no arguments lists them)
  unpublish [port=3000]    Remove it again; with no port, pick from a list

  set [token=… server=…]   Write settings to .env (also use_subdomain, port,
                           password, pm2_name); with no arguments, pick one with the
                           arrow keys and type its value
  config                   Open config.json in vim

  token                    Print the agent token
  token refresh            Generate a new one and write it to .env

  update                   Pull the latest tnel, rebuild it, and restart what is running

  version                  Print the version
  help                     Show this help`);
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
        case 'publish':
            return require('./commands/publish.js').publish(rest);
        case 'unpublish':
            return require('./commands/publish.js').unpublish(rest);
        case 'start':
            return require('./commands/service.js').start(rest);
        case 'stop':
            return require('./commands/service.js').stop(rest);
        case 'restart':
            return require('./commands/service.js').restart(rest);
        case 'status':
            return require('./commands/service.js').status(rest);
        case 'set':
            return require('./commands/settings.js').set(rest);
        case 'config':
            return require('./commands/settings.js').edit(rest);
        case 'update':
            return require('./commands/update.js').update(rest);
        case 'token': {
            const config = require('./utils/config.js');
            if (rest[0] === 'refresh') {
                // Same shape as the one the server makes on first start.
                const fresh = require('node:crypto').randomBytes(24).toString('hex');
                config.setEnv('TOKEN', fresh);
                // .env is where the token lives; an older copy in config.json
                // would only be a second, dead one to wonder about.
                const moved = config.unset('token');
                console.log(fresh);
                // Everything but the token goes to stderr, so `tnel token
                // refresh` can be piped or captured as it is.
                console.error(`Saved as TOKEN in ${config.ENV_FILE}.${moved ? ` Removed the old token from ${config.FILE}.` : ''}`);
                if (config.get('token', '') !== fresh) {
                    console.error('warning: TOKEN in the environment overrides .env — unset it, or this token is not the one used.');
                }
                console.error('Restart the server to use it (`tnel start`), then give it to every agent: the old token stops working.');
                return 0;
            }
            if (rest.length) {
                console.error(`tnel token: unknown argument '${rest[0]}' (try: tnel token refresh)`);
                return 2;
            }
            const token = config.get('token', '');
            if (!token) {
                console.error('tnel: no token yet — the server generates one on first start (`tnel start service`)');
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
