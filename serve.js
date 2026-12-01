#!/usr/bin/env node
// The tnel server — the public half. `tnel start service` runs it under PM2;
// `node serve.js` runs it in the foreground.
//
// Agents on inner networks connect out to this server and say which local web
// servers they want published. Each one gets a URL here, and a visitor's
// request to that URL is carried down the agent's connection, answered by the
// local server, and carried back.
//
//     visitor ──HTTP──▶ tnel serve ══WebSocket══▶ tnel agent ──HTTP──▶ localhost:8033
//
// The URL takes one of two shapes:
//
//     https://<id>.<domain>/       when `domain` is configured (needs wildcard DNS)
//     https://<this server>/t/<id>/  otherwise
//
// The first is the one that works for every site. Under /t/<id>/ a page that
// asks for "/style.css" is asking this server's root, not its own; those
// requests are sent to the right place by their Referer, then by a cookie, which
// covers most sites but not all.
//
// The dashboard — the list of what is published — is at /.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const { WebSocketServer } = require('ws');

const config = require('./utils/config.js');
const {
    T, AGENT_PATH, MAX_FRAME, HOP_BY_HOP, decode, send, pipeToWs, filterHeaders,
} = require('./utils/protocol.js');

const HERE = __dirname;
const WEB_DIST = path.join(HERE, 'web', 'dist');

const DEFAULTS = { host: '127.0.0.1', port: 4100 };

const COOKIE = 'tnel';
// The dashboard's own cookie, for a visitor who gave the password while it is
// locked. Its path keeps it away from the published pages, which share this
// origin under /t/<id>/.
const SESSION_COOKIE = 'tnel_auth';
const SESSION_PATH = '/_tnel/';
const SESSION_DAYS = 30;
// Wrong passwords allowed per minute, from everyone together.
const MAX_FAILURES = 10;
const PING_MS = 30000;

// Same-origin only: the dashboard is its own bundle and its own API.
const CSP = `default-src 'self'; base-uri 'none'; frame-ancestors 'none'`;

// Not carried to the local server as the visitor sent them: Host is set by the
// agent, and the X-Forwarded-* trio is written here from what this server saw.
const REQUEST_DROP = new Set(['host', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto']);

function log(level, message) {
    const line = `${level.padEnd(5)}  ${message}`;
    if (level === 'error' || level === 'warn') console.error(line);
    else console.log(line);
}

function sendText(res, status, body, headers) {
    if (res.headersSent) {
        res.destroy();
        return;
    }
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
    res.end(`${body}\n`);
}

function digest(value) {
    return crypto.createHash('sha256').update(String(value)).digest();
}

/** A name safe to be a DNS label and a path segment. */
function slug(value) {
    return String(value).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63).replace(/-+$/, '');
}

function isLocal(host) {
    return ['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'].includes(String(host).toLowerCase());
}

function hostnameOf(req) {
    return String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
}

function protoOf(req) {
    const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    return forwarded || (req.socket.encrypted ? 'https' : 'http');
}

function cookieTunnel(req) {
    const match = /(?:^|;\s*)tnel=([a-z0-9-]+)/.exec(String(req.headers.cookie || ''));
    return match ? match[1] : null;
}

/**
 * The server: the dashboard, the agents' endpoint and the published pages, all
 * on one port.
 *
 * @param {{token: string, domain?: string, password?: string}} settings
 * @returns {{server: http.Server, tunnels: Map<string, object>, close(): void}}
 */
function createServer(settings) {
    const tunnels = new Map();
    const agents = new Set();
    const domain = String(settings.domain || '').toLowerCase().replace(/^\.+|\.+$/g, '');
    const tokenDigest = digest(settings.token);

    // The dashboard's lock: on whenever a password is set. Locked, the list is
    // only given to a visitor who has entered it.
    const password = String(settings.password || '');
    const locked = Boolean(password);
    // What the session cookie holds: derived from the password, so it survives
    // a restart and stops working when the password changes.
    const sessionDigest = digest(crypto.createHmac('sha256', digest(password)).update('tnel dashboard session').digest('hex'));
    let failures = [];

    /** The public URL of a tunnel, as seen from wherever `req` reached this server. */
    function urlFor(id, req) {
        const proto = protoOf(req);
        const host = String(req.headers.host || `localhost:${settings.port || DEFAULTS.port}`);
        if (domain) {
            const port = /:\d+$/.exec(host);
            return `${proto}://${id}.${domain}${port ? port[0] : ''}/`;
        }
        return `${proto}://${host}/t/${id}/`;
    }

    // ---------------------------------------------------------------- routing ---

    /**
     * Which tunnel a request is for, if any.
     *
     *   host      <id>.<domain>
     *   path      /t/<id>/…, with the prefix taken off before it goes down
     *   referer   anything else asked for by a page under /t/<id>/
     *
     * The cookie is the last resort and is not decided here: it applies only
     * to what the dashboard does not answer itself.
     */
    function route(req) {
        const host = hostnameOf(req);
        if (domain && host.endsWith(`.${domain}`)) {
            return { id: host.slice(0, -(domain.length + 1)), path: req.url, mode: 'host' };
        }

        const match = /^\/t\/([a-z0-9-]+)(.*)$/i.exec(req.url);
        if (match) {
            const id = match[1].toLowerCase();
            const rest = match[2];
            // /t/<id> has no directory to resolve relative links against.
            if (rest === '' || rest.startsWith('?')) return { redirect: `/t/${id}/${rest}` };
            if (rest.startsWith('/')) return { id, path: rest, mode: 'path' };
            return null;
        }

        if (req.url.startsWith('/_tnel/')) return null;

        const referer = req.headers.referer;
        if (referer) {
            try {
                const from = new URL(referer);
                const under = /^\/t\/([a-z0-9-]+)\//i.exec(from.pathname);
                if (under && from.host === req.headers.host) {
                    return { id: under[1].toLowerCase(), path: req.url, mode: 'referer' };
                }
            } catch {
                /* not a URL — no hint to take from it */
            }
        }
        return null;
    }

    // ----------------------------------------------------------------- proxy ---

    function nextStream(agent) {
        do {
            agent.nextId = (agent.nextId % 0xffffffff) + 1;
        } while (agent.streams.has(agent.nextId));
        return agent.nextId;
    }

    function requestHeaders(req) {
        const headers = filterHeaders(req.rawHeaders, REQUEST_DROP);
        const from = req.socket.remoteAddress || '';
        const chain = req.headers['x-forwarded-for'];
        headers.push('X-Forwarded-For', chain ? `${chain}, ${from}` : from);
        headers.push('X-Forwarded-Proto', protoOf(req));
        if (req.headers.host) headers.push('X-Forwarded-Host', req.headers.host);
        return headers;
    }

    /**
     * The local server's response headers, made right for the public URL: a
     * redirect to http://localhost:8033/x has to become one a visitor can
     * follow, and under /t/<id>/ a redirect to /x has to keep the prefix.
     */
    function responseHeaders(raw, tunnel, routed, req) {
        const headers = filterHeaders(raw, HOP_BY_HOP);
        const origin = new RegExp(`^https?://(localhost|127\\.0\\.0\\.1|\\[::1\\]|${tunnel.host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}):${tunnel.port}(?=/|$)`, 'i');

        for (let i = 0; i < headers.length; i += 2) {
            if (headers[i].toLowerCase() !== 'location') continue;
            let location = headers[i + 1].replace(origin, '');
            if (location === '') location = '/';
            if (routed.mode === 'path' && location.startsWith('/') && !location.startsWith('//')) {
                location = `/t/${tunnel.id}${location}`;
            }
            headers[i + 1] = location;
        }

        // Remember which tunnel this visitor is in, for the requests that carry
        // no other hint (see the cookie fallback).
        if (routed.mode === 'path' && cookieTunnel(req) !== tunnel.id) {
            headers.push('Set-Cookie', `${COOKIE}=${tunnel.id}; Path=/; HttpOnly; SameSite=Lax`);
        }
        return headers;
    }

    function proxyRequest(tunnel, req, res, routed) {
        const { agent } = tunnel;
        const { ws } = agent;
        const id = nextStream(agent);
        let headSent = false;
        let done = false;
        const finish = () => {
            done = true;
            agent.streams.delete(id);
        };

        agent.streams.set(id, {
            head(payload) {
                if (headSent) return;
                try {
                    const info = JSON.parse(payload.toString());
                    res.writeHead(info.status, info.statusMessage || undefined, responseHeaders(info.headers, tunnel, routed, req));
                    headSent = true;
                } catch (err) {
                    this.reset(Buffer.from(`bad response from the agent: ${err.message}`));
                    send(ws, T.RESET, id, 'bad response head');
                }
            },
            data(chunk) {
                if (headSent) res.write(chunk);
            },
            end() {
                finish();
                res.end();
            },
            reset(payload) {
                finish();
                if (headSent) res.destroy();
                else sendText(res, 502, `tnel: ${payload.toString() || 'the agent dropped the request'}`);
            },
        });

        send(ws, T.OPEN, id, {
            tunnel: tunnel.id,
            method: req.method,
            path: routed.path,
            headers: requestHeaders(req),
        });
        pipeToWs(req, ws, id);
        req.on('end', () => send(ws, T.END, id));

        // The visitor went away before the response finished.
        res.on('close', () => {
            if (done) return;
            finish();
            send(ws, T.RESET, id, 'visitor disconnected');
        });
    }

    /** A WebSocket (or any Upgrade) from a visitor: raw bytes both ways. */
    function proxyUpgrade(tunnel, req, socket, head, routed) {
        const { agent } = tunnel;
        const { ws } = agent;
        const id = nextStream(agent);
        let done = false;
        const finish = () => {
            done = true;
            agent.streams.delete(id);
        };

        socket.setTimeout(0);
        socket.setNoDelay(true);

        agent.streams.set(id, {
            head() {},
            data(chunk) {
                socket.write(chunk);
            },
            end() {
                finish();
                socket.end();
            },
            reset() {
                finish();
                socket.destroy();
            },
        });

        send(ws, T.OPEN, id, {
            tunnel: tunnel.id,
            upgrade: true,
            method: req.method,
            path: routed.path,
            // Connection and Upgrade are the point of this request, so they stay.
            headers: requestHeaders(req),
        });
        if (head && head.length) send(ws, T.DATA, id, head);
        pipeToWs(socket, ws, id);
        socket.on('end', () => send(ws, T.END, id));
        socket.on('error', () => {});
        socket.on('close', () => {
            if (done) return;
            finish();
            send(ws, T.RESET, id, 'visitor disconnected');
        });
    }

    // ---------------------------------------------------------------- agents ---

    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME });

    function authorized(req) {
        const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
        return Boolean(match) && crypto.timingSafeEqual(digest(match[1].trim()), tokenDigest);
    }

    function dropTunnels(agent) {
        for (const [id, tunnel] of tunnels) {
            if (tunnel.agent !== agent) continue;
            tunnels.delete(id);
            log('info', `unpublished ${id}`);
        }
    }

    function register(agent, message) {
        dropTunnels(agent);
        agent.hostname = String(message.hostname || 'unknown').slice(0, 255);
        const requested = Array.isArray(message.tunnels) ? message.tunnels.slice(0, 100) : [];
        // The short machine name: liu-mbp.local publishes as liu-mbp-8033.
        const machine = agent.hostname.split('.')[0];

        const result = requested.map((want) => {
            const port = Number(want && want.port);
            const host = String((want && want.host) || 'localhost');
            if (!Number.isInteger(port) || port < 1 || port > 65535) {
                return { host, port: want && want.port, error: 'port must be 1–65535' };
            }
            const id = slug(want.name || `${isLocal(host) ? machine : host}-${port}`);
            if (!id) return { host, port, error: 'the name has no usable characters' };

            // Newest wins. Every agent holds the same token, so a name already
            // taken is almost always this same agent's previous connection,
            // not yet noticed to be dead.
            if (tunnels.has(id)) log('warn', `${id} is being republished by ${agent.hostname}`);
            tunnels.set(id, {
                id,
                agent,
                host,
                port,
                // The name it was published under, or none: the dashboard then
                // shows <agent's hostname>-<port>.
                name: want.name ? String(want.name).slice(0, 255) : '',
                hostname: agent.hostname,
                connectedAt: new Date().toISOString(),
            });
            log('info', `published ${id} → ${agent.hostname} ${host}:${port}`);
            return { id, host, port, url: urlFor(id, agent.req) };
        });

        if (agent.ws.readyState === 1) agent.ws.send(JSON.stringify({ type: 'registered', tunnels: result }));
    }

    function acceptAgent(ws, req) {
        const agent = { ws, req, hostname: 'unknown', streams: new Map(), nextId: 0, alive: true };
        agents.add(agent);
        log('info', `agent connected from ${req.headers['x-forwarded-for'] || req.socket.remoteAddress}`);

        ws.on('pong', () => {
            agent.alive = true;
        });

        ws.on('message', (data, isBinary) => {
            if (!isBinary) {
                let message;
                try {
                    message = JSON.parse(data.toString());
                } catch {
                    return;
                }
                if (message && message.type === 'register') register(agent, message);
                return;
            }
            const frame = decode(data);
            const stream = frame && agent.streams.get(frame.id);
            if (!stream) return;
            if (frame.type === T.HEAD) stream.head(frame.payload);
            else if (frame.type === T.DATA) stream.data(frame.payload);
            else if (frame.type === T.END) stream.end();
            else if (frame.type === T.RESET) stream.reset(frame.payload);
        });

        ws.on('error', (err) => log('warn', `agent ${agent.hostname}: ${err.message}`));

        ws.on('close', () => {
            agents.delete(agent);
            dropTunnels(agent);
            for (const stream of [...agent.streams.values()]) stream.reset(Buffer.from('the agent disconnected'));
            log('info', `agent ${agent.hostname} disconnected`);
        });
    }

    // A connection that died without saying so (a laptop closing its lid) is
    // only found by asking it.
    const pinger = setInterval(() => {
        for (const agent of agents) {
            if (!agent.alive) {
                agent.ws.terminate();
                continue;
            }
            agent.alive = false;
            agent.ws.ping();
        }
    }, PING_MS);
    pinger.unref();

    // ------------------------------------------------------------- dashboard ---

    const app = express();
    app.disable('x-powered-by');

    const dashboardHeaders = (res) => {
        res.setHeader('content-security-policy', CSP);
        res.setHeader('x-content-type-options', 'nosniff');
    };

    app.get('/health', (req, res) => sendText(res, 200, 'ok'));

    function hasSession(req) {
        const match = /(?:^|;\s*)tnel_auth=([a-f0-9]+)/.exec(String(req.headers.cookie || ''));
        return Boolean(password) && Boolean(match) && crypto.timingSafeEqual(digest(match[1]), sessionDigest);
    }

    const api = (req, res, next) => {
        dashboardHeaders(res);
        res.set('cache-control', 'no-store');
        next();
    };
    // JSON bodies only: a form on another site cannot send one without asking first.
    const body = [api, express.json({ limit: '1kb' }), (req, res, next) => {
        if (req.is('application/json') && req.body && typeof req.body === 'object') next();
        else res.status(400).json({ error: 'expected a JSON body' });
    }];

    // The password, for a session: the cookie that opens a locked dashboard.
    app.post('/_tnel/api/login', body, (req, res) => {
        const now = Date.now();
        failures = failures.filter((at) => now - at < 60000);
        if (failures.length >= MAX_FAILURES) {
            res.status(429).json({ error: 'too many attempts — try again in a minute' });
            return;
        }
        if (!password || !crypto.timingSafeEqual(digest(String(req.body.password || '')), digest(password))) {
            failures.push(now);
            log('warn', `dashboard: wrong password from ${req.headers['x-forwarded-for'] || req.socket.remoteAddress}`);
            res.status(401).json({ error: 'wrong password' });
            return;
        }
        const value = crypto.createHmac('sha256', digest(password)).update('tnel dashboard session').digest('hex');
        const secure = protoOf(req) === 'https' ? '; Secure' : '';
        res.setHeader('set-cookie', `${SESSION_COOKIE}=${value}; Path=${SESSION_PATH}; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; SameSite=Strict${secure}`);
        res.json({ locked });
    });

    // The lock button: forget this browser's session, so the password is asked for again.
    app.post('/_tnel/api/logout', body, (req, res) => {
        res.setHeader('set-cookie', `${SESSION_COOKIE}=; Path=${SESSION_PATH}; Max-Age=0; HttpOnly; SameSite=Strict`);
        res.json({ locked });
    });

    app.get('/_tnel/api/status', api, (req, res) => {
        if (locked && !hasSession(req)) {
            res.status(401).json({ locked: true });
            return;
        }
        const list = [...tunnels.values()]
            .map((tunnel) => ({
                id: tunnel.id,
                name: tunnel.name || `${tunnel.hostname}-${tunnel.port}`,
                named: Boolean(tunnel.name),
                hostname: tunnel.hostname,
                host: tunnel.host,
                port: tunnel.port,
                url: urlFor(tunnel.id, req),
                connectedAt: tunnel.connectedAt,
            }))
            .sort((a, b) => a.name.localeCompare(b.name) || a.port - b.port);
        res.json({ tunnels: list, locked });
    });

    // The unlink button on a row: stop publishing that page. The agent is told
    // too, so it does not publish it again when it reconnects.
    app.post('/_tnel/api/unlink', body, (req, res) => {
        if (locked && !hasSession(req)) {
            res.status(401).json({ locked: true });
            return;
        }
        const id = String(req.body.id || '');
        const tunnel = tunnels.get(id);
        if (!tunnel) {
            res.status(404).json({ error: `nothing is published as '${id}'` });
            return;
        }
        tunnels.delete(id);
        log('info', `unlinked ${id} from the dashboard`);
        if (tunnel.agent.ws.readyState === 1) tunnel.agent.ws.send(JSON.stringify({ type: 'unlinked', id }));
        res.json({ ok: true });
    });

    // The built React app. It lives under /_tnel/ so that nothing but "/"
    // itself is taken from the paths a published page might ask for.
    app.use('/_tnel', express.static(WEB_DIST, { index: false, setHeaders: dashboardHeaders }));

    app.get('/', (req, res) => {
        const index = path.join(WEB_DIST, 'index.html');
        if (!fs.existsSync(index)) {
            sendText(res, 503, 'tnel: the dashboard is not built — run `pnpm run build`');
            return;
        }
        dashboardHeaders(res);
        // index.html names the current hashed asset files, so it is never cached.
        res.set('cache-control', 'no-store');
        res.sendFile(index);
    });

    // The cookie fallback: a request that is neither the dashboard's nor
    // carries a Referer from under /t/<id>/ — a font asked for by a stylesheet,
    // say — goes to the tunnel this visitor was last in.
    app.use((req, res) => {
        const tunnel = tunnels.get(cookieTunnel(req));
        if (tunnel) proxyRequest(tunnel, req, res, { path: req.url, mode: 'cookie' });
        else sendText(res, 404, 'Not found');
    });

    // ---------------------------------------------------------------- server ---

    const server = http.createServer((req, res) => {
        const routed = route(req);
        if (!routed) {
            app(req, res);
            return;
        }
        if (routed.redirect) {
            res.writeHead(302, { location: routed.redirect });
            res.end();
            return;
        }
        const tunnel = tunnels.get(routed.id);
        if (tunnel) {
            proxyRequest(tunnel, req, res, routed);
        } else if (routed.mode === 'referer') {
            // The page that asked is no longer published; let the dashboard
            // answer or 404 rather than guess.
            app(req, res);
        } else {
            sendText(res, 502, `tnel: nothing is published as '${routed.id}' right now`);
        }
    });

    server.on('upgrade', (req, socket, head) => {
        socket.on('error', () => {});
        const refuse = (status) => {
            socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
        };

        const routed = route(req);
        if (routed && routed.id) {
            const tunnel = tunnels.get(routed.id);
            if (tunnel) proxyUpgrade(tunnel, req, socket, head, routed);
            else refuse('502 Bad Gateway');
            return;
        }

        if (req.url.split('?')[0] === AGENT_PATH) {
            if (!authorized(req)) {
                log('warn', `agent refused (wrong token) from ${req.headers['x-forwarded-for'] || req.socket.remoteAddress}`);
                refuse('401 Unauthorized');
                return;
            }
            wss.handleUpgrade(req, socket, head, (ws) => acceptAgent(ws, req));
            return;
        }

        const tunnel = tunnels.get(cookieTunnel(req));
        if (tunnel) proxyUpgrade(tunnel, req, socket, head, { path: req.url, mode: 'cookie' });
        else refuse('404 Not Found');
    });

    function close() {
        clearInterval(pinger);
        for (const agent of agents) agent.ws.terminate();
        server.close();
        server.closeAllConnections();
    }

    return { server, tunnels, close };
}

// -------------------------------------------------------------------- main ---

function usage() {
    console.log(`usage: node serve.js [options]

Run the public server: the dashboard, and the URLs agents publish pages on.

options:
  --host=HOST      Interface to bind (default: ${DEFAULTS.host})
  --port=PORT      Port to listen on (default: ${DEFAULTS.port})
  --domain=DOMAIN  Publish each page as <id>.DOMAIN instead of /t/<id>/
  --token=TOKEN    The token agents must present
  -h, --help       Show this help

settings (.env for the port, config.json for the rest; the environment wins):
  port           PORT in .env
  host           TNEL_HOST
  server         SERVER in .env          this server's public URL, e.g. https://tnel.example.com
  use_subdomain  USE_SUBDOMAIN in .env   true to publish each page as <id>.<SERVER's host>
  token          TOKEN in .env      generated and saved there on first start if not set
  password       PASSWORD in .env        set, the dashboard is locked and asks for it

Dashboard:    GET http://HOST:PORT/
Health check: GET http://HOST:PORT/health`);
}

function parseArgs(argv) {
    const options = { help: false };
    for (const arg of argv) {
        if (arg === '-h' || arg === '--help') options.help = true;
        else if (arg.startsWith('--host=')) options.host = arg.slice(7);
        else if (arg.startsWith('--port=')) options.port = Number(arg.slice(7));
        else if (arg.startsWith('--domain=')) options.domain = arg.slice(9);
        else if (arg.startsWith('--token=')) options.token = arg.slice(8);
        else throw new Error(`unknown option '${arg}' (try: node serve.js --help)`);
    }
    if (options.port !== undefined && !Number.isInteger(options.port)) throw new Error('--port must be an integer');
    return options;
}

/**
 * The domain pages get subdomains of, or '' for /t/<id>/. USE_SUBDOMAIN=true
 * takes it from SERVER, this server's public URL; without it, the old
 * SERVICE_DOMAIN (or TNEL_DOMAIN) still names it directly.
 */
function subdomainBase() {
    const use = String(config.get('use_subdomain', '')).trim();
    if (!use) return String(config.get('domain', ''));
    if (!/^(1|true|yes|on)$/i.test(use)) return '';
    const server = String(config.get('server', '')).trim();
    if (!server) throw new Error('USE_SUBDOMAIN is on but SERVER is not set — set SERVER=https://<this server\'s host name> in .env');
    try {
        return new URL(/^[a-z][\w+.-]*:\/\//i.test(server) ? server : `https://${server}`).hostname;
    } catch {
        throw new Error(`SERVER is not a URL: ${server}`);
    }
}

function main(argv) {
    let options;
    let settings;
    try {
        options = parseArgs(argv);
        if (options.help) {
            usage();
            return 0;
        }
        settings = {
            host: options.host || config.get('host', DEFAULTS.host),
            port: Number(options.port || config.get('port', DEFAULTS.port)),
            domain: options.domain !== undefined ? options.domain : subdomainBase(),
            token: options.token || config.get('token', ''),
            password: String(config.get('password', '')),
        };
        if (!Number.isInteger(settings.port)) throw new Error('port must be an integer');
    } catch (err) {
        console.error(`tnel server: ${err.message}`);
        return 2;
    }

    // Publishing somebody's inner network is not something to leave open: with
    // no token configured, make one rather than accept any agent.
    if (!settings.token) {
        settings.token = crypto.randomBytes(24).toString('hex');
        try {
            config.setEnv('TOKEN', settings.token);
            log('info', `no token was configured — generated one and saved it as TOKEN in ${config.ENV_FILE}`);
        } catch (err) {
            log('warn', `no token was configured, and the generated one could not be saved (${err.message}); it lasts until this server stops`);
        }
        log('info', `agent token: ${settings.token}`);
    }

    if (!fs.existsSync(WEB_DIST)) {
        log('warn', 'web/dist not found — the dashboard will not load until it is built (pnpm run build)');
    }

    const { server, close } = createServer(settings);

    server.on('error', (err) => {
        log('error', err.code === 'EADDRINUSE' ? `port ${settings.port} is already in use` : `server error: ${err.message}`);
        process.exitCode = 1;
    });

    server.listen(settings.port, settings.host, () => {
        const base = `http://${settings.host}:${settings.port}`;
        log('info', `tnel listening on ${base}`);
        log('info', `health check: ${base}/health`);
        log('info', settings.domain
            ? `pages are published as <id>.${settings.domain}`
            : 'pages are published under /t/<id>/ (set USE_SUBDOMAIN=true and SERVER in .env for <id>.DOMAIN)');
        if (settings.password) {
            log('info', 'the dashboard is locked: it asks for the password');
        }
    });

    const shutdown = (signal) => {
        log('info', `${signal} received, shutting down`);
        close();
        setTimeout(() => process.exit(0), 500).unref();
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));

    return 0;
}

if (require.main === module) {
    const code = main(process.argv.slice(2));
    if (code !== 0) process.exitCode = code;
}

module.exports = { createServer, main, slug, DEFAULTS };
