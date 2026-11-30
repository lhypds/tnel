#!/usr/bin/env node
// The tnel agent — the inner-network half. `tnel start agent` runs it under
// PM2; `node agent.js` runs it in the foreground.
//
// Runs next to the web servers to be published. It connects out to the tnel
// server (so nothing has to be opened inbound), says which local ports it is
// offering, and then answers the requests the server sends down that
// connection by making them against the local server.
'use strict';

const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const WebSocket = require('ws');

const config = require('./utils/config.js');
const {
    T, AGENT_PATH, MAX_FRAME, HOP_BY_HOP, decode, send, pipeToWs, filterHeaders,
} = require('./utils/protocol.js');

const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30000;
// The server pings every 30s; this long without one and the connection is dead.
const SILENCE_MS = 75000;

function log(level, message) {
    const line = `${level.padEnd(5)}  ${message}`;
    if (level === 'error' || level === 'warn') console.error(line);
    else console.log(line);
}

/** https://tnel.example.com → wss://tnel.example.com/_tnel/agent */
function agentUrl(server) {
    let text = String(server).trim();
    if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
    const url = new URL(text);
    if (url.protocol === 'http:') url.protocol = 'ws:';
    else if (url.protocol === 'https:') url.protocol = 'wss:';
    else if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new Error(`cannot connect to a ${url.protocol} URL`);
    url.pathname = AGENT_PATH;
    url.search = '';
    url.hash = '';
    return url.toString();
}

/**
 * One thing to publish, from the command line or config.json:
 *
 *     8033                    localhost:8033
 *     192.168.1.20:8080       another machine on the inner network
 *     blog=8033               the same, published under the name `blog`
 *     { "port": 8033, "host": "localhost", "name": "blog" }
 */
function parseTarget(value) {
    if (value && typeof value === 'object') {
        return { name: value.name || undefined, host: value.host || 'localhost', port: Number(value.port) };
    }
    let text = String(value);
    let name;
    const equals = text.indexOf('=');
    if (equals > 0) {
        name = text.slice(0, equals);
        text = text.slice(equals + 1);
    }
    text = text.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    const colon = text.lastIndexOf(':');
    const host = colon > 0 ? text.slice(0, colon) : 'localhost';
    const port = Number(colon >= 0 ? text.slice(colon + 1) : text);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`'${value}' is not a port, host:port or name=port`);
    return { name, host, port };
}

/**
 * Connect to a tnel server and keep the tunnels up until closed.
 *
 * @param {{server: string, token: string, tunnels: object[], hostname?: string,
 *          onRegistered?: (tunnels: object[]) => void, onFatal?: (err: Error) => void}} options
 * @returns {{close(): void}}
 */
function createAgent(options) {
    const url = agentUrl(options.server);
    let wanted = options.tunnels.map(parseTarget);
    let ws = null;
    let closed = false;
    let retry = RETRY_MIN_MS;
    let retryTimer = null;
    let silenceTimer = null;

    function connect() {
        const socket = new WebSocket(url, {
            headers: { authorization: `Bearer ${options.token}` },
            maxPayload: MAX_FRAME,
        });
        ws = socket;
        // id (as the server named it) → the local target, and stream id → what
        // is answering it. Both belong to this one connection.
        const targets = new Map();
        const streams = new Map();

        const heard = () => {
            clearTimeout(silenceTimer);
            silenceTimer = setTimeout(() => {
                log('warn', 'the server has gone quiet — reconnecting');
                socket.terminate();
            }, SILENCE_MS);
        };

        socket.on('open', () => {
            retry = RETRY_MIN_MS;
            heard();
            log('info', `connected to ${url}`);
            socket.send(JSON.stringify({
                type: 'register',
                hostname: options.hostname || os.hostname(),
                tunnels: wanted,
            }));
        });

        socket.on('ping', heard);

        socket.on('unexpected-response', (req, res) => {
            res.resume();
            if (res.statusCode === 401) {
                closed = true;
                socket.terminate();
                const err = new Error('the server refused the token');
                if (options.onFatal) options.onFatal(err);
                else log('error', err.message);
                return;
            }
            log('warn', `the server answered ${res.statusCode} — is ${options.server} a tnel server?`);
            socket.terminate();
        });

        socket.on('message', (data, isBinary) => {
            heard();
            if (!isBinary) {
                let message;
                try {
                    message = JSON.parse(data.toString());
                } catch {
                    return;
                }
                // Unlinked from the dashboard: stop answering for it, and leave
                // it out when registering again after a reconnect.
                if (message && message.type === 'unlinked') {
                    const target = targets.get(message.id);
                    targets.delete(message.id);
                    if (target) wanted = wanted.filter((want) => !(want.host === target.host && want.port === target.port));
                    log('info', `${message.id} was unlinked from the dashboard`);
                    return;
                }
                if (!message || message.type !== 'registered') return;
                targets.clear();
                for (const tunnel of message.tunnels || []) {
                    if (tunnel.error) {
                        log('error', `${tunnel.host}:${tunnel.port} was not published: ${tunnel.error}`);
                        continue;
                    }
                    targets.set(tunnel.id, { host: tunnel.host, port: tunnel.port });
                    log('info', `${tunnel.host}:${tunnel.port}  →  ${tunnel.url}`);
                }
                if (options.onRegistered) options.onRegistered(message.tunnels || []);
                return;
            }

            const frame = decode(data);
            if (!frame) return;
            if (frame.type === T.OPEN) {
                open(frame.id, frame.payload);
                return;
            }
            const stream = streams.get(frame.id);
            if (!stream) return;
            if (frame.type === T.DATA) stream.write(frame.payload);
            else if (frame.type === T.END) stream.end();
            else if (frame.type === T.RESET) {
                streams.delete(frame.id);
                stream.destroy();
            }
        });

        socket.on('error', (err) => {
            if (!closed) log('warn', `connection error: ${err.message}`);
        });

        socket.on('close', () => {
            clearTimeout(silenceTimer);
            for (const stream of streams.values()) stream.destroy();
            streams.clear();
            if (closed) return;
            log('warn', `disconnected — retrying in ${Math.round(retry / 1000)}s`);
            retryTimer = setTimeout(connect, retry);
            retry = Math.min(retry * 2, RETRY_MAX_MS);
        });

        function open(id, payload) {
            let info;
            try {
                info = JSON.parse(payload.toString());
            } catch {
                send(socket, T.RESET, id, 'unreadable request');
                return;
            }
            const target = targets.get(info.tunnel);
            if (!target) {
                send(socket, T.RESET, id, `this agent is not publishing '${info.tunnel}'`);
                return;
            }
            const unreachable = (err) => `${target.host}:${target.port} is not answering (${err.code || err.message})`;
            // Most dev servers only answer to the name they are run under.
            const host = ['Host', `${target.host}:${target.port}`];

            if (info.upgrade) {
                // A WebSocket: replay the request head as it was, then get out
                // of the way — the handshake and everything after is between
                // the visitor and the local server.
                const local = net.connect(target.port, target.host);
                let finished = false;
                local.setNoDelay(true);
                local.on('connect', () => {
                    const lines = [`${info.method} ${info.path} HTTP/1.1`, host.join(': ')];
                    for (let i = 0; i + 1 < info.headers.length; i += 2) lines.push(`${info.headers[i]}: ${info.headers[i + 1]}`);
                    local.write(`${lines.join('\r\n')}\r\n\r\n`);
                });
                pipeToWs(local, socket, id);
                local.on('end', () => {
                    finished = true;
                    send(socket, T.END, id);
                });
                local.on('error', (err) => {
                    finished = true;
                    send(socket, T.RESET, id, unreachable(err));
                });
                local.on('close', () => {
                    if (!finished) send(socket, T.RESET, id, 'the local server closed the connection');
                    streams.delete(id);
                });
                streams.set(id, {
                    write: (chunk) => local.write(chunk),
                    end: () => local.end(),
                    destroy: () => local.destroy(),
                });
                return;
            }

            let finished = false;
            const fail = (message) => {
                if (finished) return;
                finished = true;
                streams.delete(id);
                send(socket, T.RESET, id, message);
            };

            const request = http.request({
                host: target.host,
                port: target.port,
                method: info.method,
                path: info.path,
                headers: [...host, ...filterHeaders(info.headers, HOP_BY_HOP)],
            }, (response) => {
                send(socket, T.HEAD, id, {
                    status: response.statusCode,
                    statusMessage: response.statusMessage,
                    headers: response.rawHeaders,
                });
                pipeToWs(response, socket, id);
                response.on('end', () => {
                    finished = true;
                    streams.delete(id);
                    send(socket, T.END, id);
                });
                response.on('close', () => fail('the local server cut the response short'));
            });
            request.on('error', (err) => fail(unreachable(err)));

            streams.set(id, {
                write: (chunk) => request.write(chunk),
                end: () => request.end(),
                destroy: () => {
                    finished = true;
                    request.destroy();
                },
            });
        }
    }

    connect();

    return {
        close() {
            closed = true;
            clearTimeout(retryTimer);
            clearTimeout(silenceTimer);
            if (ws) ws.terminate();
        },
    };
}

// -------------------------------------------------------------------- main ---

function usage() {
    console.log(`usage: node agent.js [options] [TARGET...]

Publish local web servers through a tnel server.

TARGET is what to publish; with none given, \`tunnels\` in config.json is used:
  8033                  localhost:8033
  192.168.1.20:8080     another machine on this network
  blog=8033             the same, published under the name 'blog'

options:
  --server=URL     The tnel server, e.g. https://tnel.example.com
  --token=TOKEN    The server's agent token
  -h, --help       Show this help

settings (.env or config.json; the environment wins):
  server    TNEL_SERVER
  token     TNEL_TOKEN
  tunnels   in config.json — \`tnel publish port=8033\` adds one`);
}

function main(argv) {
    const options = { targets: [] };
    try {
        for (const arg of argv) {
            if (arg === '-h' || arg === '--help') {
                usage();
                return 0;
            }
            if (arg.startsWith('--server=')) options.server = arg.slice(9);
            else if (arg.startsWith('--token=')) options.token = arg.slice(8);
            else if (arg.startsWith('-')) throw new Error(`unknown option '${arg}' (try: node agent.js --help)`);
            else options.targets.push(arg);
        }

        const server = options.server || config.get('server', '');
        const token = options.token || config.get('token', '');
        const tunnels = options.targets.length ? options.targets : config.get('tunnels', []);
        if (!server) throw new Error('no server — pass --server=URL or set TNEL_SERVER in .env');
        if (!token) throw new Error('no token — pass --token=TOKEN or set TNEL_TOKEN in .env (the server prints it on first start)');
        if (!Array.isArray(tunnels) || tunnels.length === 0) {
            throw new Error('nothing to publish — add one with `tnel publish port=8033`');
        }
        tunnels.forEach(parseTarget);
        agentUrl(server);

        const agent = createAgent({
            server,
            token,
            tunnels,
            onFatal(err) {
                log('error', `${err.message} — check the token against the server's config.json`);
                process.exit(1);
            },
        });

        const shutdown = () => {
            agent.close();
            process.exit(0);
        };
        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
    } catch (err) {
        console.error(`tnel agent: ${err.message}`);
        return 2;
    }
    return 0;
}

if (require.main === module) {
    const code = main(process.argv.slice(2));
    if (code !== 0) process.exitCode = code;
}

module.exports = { createAgent, main, parseTarget, agentUrl };
