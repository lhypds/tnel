// End to end: a real local web server, a real tnel server, a real agent between
// them, and requests made the way a browser would make them.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const WebSocket = require('ws');
const { WebSocketServer } = require('ws');

const { createServer } = require('../serve.js');
const { createAgent, parseTarget, agentUrl } = require('../agent.js');

const TOKEN = 'test-token';

function listen(server) {
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
}

/** The inner-network web server: enough routes to exercise each path through the tunnel. */
function localSite() {
    const server = http.createServer((req, res) => {
        if (req.url === '/') {
            res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['a=1', 'b=2'] });
            res.end(`<h1>local</h1> host=${req.headers.host} xfh=${req.headers['x-forwarded-host']}`);
        } else if (req.url === '/style.css') {
            res.writeHead(200, { 'content-type': 'text/css' });
            res.end('body{}');
        } else if (req.url === '/echo' && req.method === 'POST') {
            res.writeHead(200, { 'content-type': 'application/octet-stream' });
            req.pipe(res);
        } else if (req.url === '/redirect') {
            res.writeHead(302, { location: `http://localhost:${server.address().port}/landed?x=1` });
            res.end();
        } else if (req.url === '/big') {
            res.writeHead(200);
            res.end(Buffer.alloc(3 * 1024 * 1024, 'x'));
        } else {
            res.writeHead(404);
            res.end('nope');
        }
    });
    const wss = new WebSocketServer({ server });
    wss.on('connection', (ws) => ws.on('message', (data) => ws.send(`echo:${data}`)));
    return server;
}

function request(port, pathName, options = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: pathName, ...options }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        req.end(options.body);
    });
}

async function setup(t, settings = {}) {
    const site = localSite();
    const sitePort = await listen(site);

    const tnel = createServer({ token: TOKEN, ...settings });
    const port = await listen(tnel.server);

    let agent;
    const tunnels = await new Promise((resolve, reject) => {
        agent = createAgent({
            server: `http://127.0.0.1:${port}`,
            token: TOKEN,
            hostname: 'testbox.local',
            tunnels: [`site=${sitePort}`, sitePort],
            onRegistered: resolve,
            onFatal: reject,
        });
    });

    t.after(() => {
        agent.close();
        tnel.close();
        site.closeAllConnections();
        site.close();
    });
    return { port, sitePort, tunnels, tnel };
}

test('a page is published under /t/<id>/ and listed on the dashboard', async (t) => {
    const { port, sitePort, tunnels } = await setup(t);

    assert.deepEqual(tunnels.map((tunnel) => tunnel.id), ['site', `testbox-${sitePort}`]);
    assert.equal(tunnels[0].url, `http://127.0.0.1:${port}/t/site/`);

    const page = await request(port, '/t/site/');
    assert.equal(page.status, 200);
    assert.match(page.body.toString(), /<h1>local<\/h1>/);
    // The local server is addressed by its own name; the public one is kept alongside.
    assert.match(page.body.toString(), new RegExp(`host=localhost:${sitePort} xfh=127.0.0.1:${port}`));
    // Repeated headers survive, and the tunnel cookie joins them.
    assert.deepEqual(page.headers['set-cookie'].slice(0, 2), ['a=1', 'b=2']);
    assert.match(page.headers['set-cookie'][2], /^tnel=site;/);

    const status = JSON.parse((await request(port, '/_tnel/api/status')).body.toString());
    assert.deepEqual(status.tunnels[0], {
        id: 'site',
        name: 'site',
        named: true,
        hostname: 'testbox.local',
        host: 'localhost',
        port: sitePort,
        url: `http://127.0.0.1:${port}/t/site/`,
        connectedAt: status.tunnels[0].connectedAt,
    });
    assert.equal(status.tunnels.length, 2);
    // No name given: the agent's hostname and the port.
    assert.equal(status.tunnels[1].name, `testbox.local-${sitePort}`);
    assert.equal(status.tunnels[1].named, false);
});

test('bodies go both ways, large ones included', async (t) => {
    const { port } = await setup(t);

    const body = Buffer.alloc(2 * 1024 * 1024, 'y');
    const echoed = await request(port, '/t/site/echo', { method: 'POST', body });
    assert.equal(echoed.status, 200);
    assert.ok(echoed.body.equals(body));

    const big = await request(port, '/t/site/big');
    assert.equal(big.body.length, 3 * 1024 * 1024);
});

test('redirects to the local address come back as public ones', async (t) => {
    const { port } = await setup(t);
    const res = await request(port, '/t/site/redirect');
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, '/t/site/landed?x=1');

    const bare = await request(port, '/t/site');
    assert.equal(bare.status, 302);
    assert.equal(bare.headers.location, '/t/site/');
});

test('root-relative requests find their tunnel by Referer, then by cookie', async (t) => {
    const { port } = await setup(t);

    const byReferer = await request(port, '/style.css', {
        headers: { host: `127.0.0.1:${port}`, referer: `http://127.0.0.1:${port}/t/site/` },
    });
    assert.equal(byReferer.body.toString(), 'body{}');

    const byCookie = await request(port, '/style.css', { headers: { cookie: 'x=1; tnel=site' } });
    assert.equal(byCookie.body.toString(), 'body{}');

    const neither = await request(port, '/style.css');
    assert.equal(neither.status, 404);
    assert.equal(neither.body.toString().trim(), 'Not found');
});

test('with a domain, each page gets its own subdomain', async (t) => {
    const { port, tunnels } = await setup(t, { domain: 'tnel.test' });
    assert.equal(tunnels[0].url, `http://site.tnel.test:${port}/`);

    const page = await request(port, '/', { headers: { host: `site.tnel.test:${port}` } });
    assert.match(page.body.toString(), /<h1>local<\/h1>/);
    assert.equal(page.headers['set-cookie'].length, 2);

    const redirect = await request(port, '/redirect', { headers: { host: `site.tnel.test:${port}` } });
    assert.equal(redirect.headers.location, '/landed?x=1');

    const missing = await request(port, '/', { headers: { host: `gone.tnel.test:${port}` } });
    assert.equal(missing.status, 502);
});

test('WebSockets pass through', async (t) => {
    const { port } = await setup(t);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/t/site/socket`);
    const reply = await new Promise((resolve, reject) => {
        ws.on('open', () => ws.send('hello'));
        ws.on('message', (data) => resolve(data.toString()));
        ws.on('error', reject);
    });
    ws.close();
    assert.equal(reply, 'echo:hello');
});

test('a local server that is down is a 502, and an agent leaving unpublishes its pages', async (t) => {
    const site = localSite();
    const sitePort = await listen(site);
    const tnel = createServer({ token: TOKEN });
    const port = await listen(tnel.server);
    let agent;
    await new Promise((resolve) => {
        agent = createAgent({ server: `ws://127.0.0.1:${port}`, token: TOKEN, tunnels: [`site=${sitePort}`], onRegistered: resolve });
    });
    t.after(() => tnel.close());

    site.closeAllConnections();
    await new Promise((resolve) => site.close(resolve));
    const down = await request(port, '/t/site/');
    assert.equal(down.status, 502);
    assert.match(down.body.toString(), /is not answering \(ECONNREFUSED\)/);

    agent.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(tnel.tunnels.size, 0);
    assert.equal((await request(port, '/t/site/')).status, 502);
});

test('an agent with the wrong token is refused', async (t) => {
    const tnel = createServer({ token: TOKEN });
    const port = await listen(tnel.server);
    t.after(() => tnel.close());

    let agent;
    const err = await new Promise((resolve) => {
        agent = createAgent({ server: `http://127.0.0.1:${port}`, token: 'wrong', tunnels: [8033], onFatal: resolve });
    });
    agent.close();
    assert.match(err.message, /refused the token/);
    assert.equal(tnel.tunnels.size, 0);
});

test('targets and server URLs are read the way they are documented', () => {
    assert.deepEqual(parseTarget('8033'), { name: undefined, host: 'localhost', port: 8033 });
    assert.deepEqual(parseTarget('blog=192.168.1.20:8080'), { name: 'blog', host: '192.168.1.20', port: 8080 });
    assert.deepEqual(parseTarget({ port: 8033 }), { name: undefined, host: 'localhost', port: 8033 });
    assert.throws(() => parseTarget('nope'));
    assert.equal(agentUrl('https://tnel.example.com'), 'wss://tnel.example.com/_tnel/agent');
    assert.equal(agentUrl('tnel.example.com/'), 'wss://tnel.example.com/_tnel/agent');
});

test('tnel publish and unpublish edit tunnels in config.json', (t) => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const { spawnSync } = require('node:child_process');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnel-'));
    const file = path.join(dir, 'config.json');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const envFile = path.join(dir, '.env');
    fs.writeFileSync(file, JSON.stringify({ token: 'keep-me' }));
    fs.writeFileSync(envFile, '# a comment\nPORT=4100\n');

    const tnel = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'tnel.js'), ...args], {
        // PM2_NAME: publish restarts a running agent, and the one really running on
        // this machine is not this test's to restart.
        env: { ...process.env, TNEL_CONFIG: file, TNEL_ENV: envFile, TOKEN: '', TNEL_TOKEN: '', PM2_NAME: 'tnel-test-not-running' },
        encoding: 'utf8',
    });
    const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));

    // With no server to connect to the agent cannot start, so nothing is
    // published and config.json is left alone.
    const refused = tnel('publish', 'port=3000', '-y');
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /SERVER/);
    assert.deepEqual(saved(), { token: 'keep-me' });
    // No token either: point at `tnel token refresh`.
    fs.writeFileSync(file, JSON.stringify({}));
    assert.match(tnel('publish', 'port=3000', '-y').stderr, /tnel token refresh/);
    assert.deepEqual(saved(), {});

    fs.writeFileSync(file, JSON.stringify({
        token: 'keep-me',
        tunnels: [{ port: 3000, name: 'app' }, { port: 8080, host: '192.168.1.20', name: 'blog' }],
    }));
    assert.match(tnel('publish').stdout, /localhost:3000 {2}as app\n192\.168\.1\.20:8080 {2}as blog/);

    // A new token goes into .env, in place the second time, and the copy in
    // config.json goes with the first.
    const first = tnel('token', 'refresh');
    assert.match(first.stdout, /^[0-9a-f]{48}\n$/);
    assert.equal(fs.readFileSync(envFile, 'utf8'), `# a comment\nPORT=4100\nTOKEN=${first.stdout}`);
    assert.equal(saved().token, undefined);
    assert.equal(saved().tunnels.length, 2);
    const second = tnel('token', 'refresh');
    assert.notEqual(second.stdout, first.stdout);
    assert.equal(fs.readFileSync(envFile, 'utf8'), `# a comment\nPORT=4100\nTOKEN=${second.stdout}`);
    assert.equal(tnel('token').stdout, second.stdout);
    assert.equal(tnel('token', 'nope').status, 2);

    assert.equal(tnel('publish', 'port=nope').status, 2);
    assert.equal(tnel('publish', 'colour=red').status, 2);
    assert.equal(tnel('unpublish', 'port=9999').status, 1);
    assert.equal(tnel('unpublish', 'port=3000').status, 0);
    assert.deepEqual(saved().tunnels, [{ port: 8080, host: '192.168.1.20', name: 'blog' }]);
});

test('a locked dashboard gives the list only to someone with the password', async (t) => {
    const { port } = await setup(t, { password: 'open sesame' });
    const json = { 'content-type': 'application/json' };
    const post = (pathName, body, headers = {}) => request(port, pathName, {
        method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify(body),
    });

    let status = await request(port, '/_tnel/api/status');
    assert.equal(status.status, 401);
    assert.equal(JSON.parse(status.body).tunnels, undefined);

    // Not with a wrong password, a made-up cookie, or a form posted from another site.
    assert.equal((await post('/_tnel/api/login', { password: 'nope' })).status, 401);
    assert.equal((await request(port, '/_tnel/api/status', { headers: { cookie: 'tnel_auth=abcdef' } })).status, 401);
    const form = await request(port, '/_tnel/api/login', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=open+sesame',
    });
    assert.equal(form.status, 400);

    const login = await post('/_tnel/api/login', { password: 'open sesame' });
    assert.equal(login.status, 200);
    const setCookie = login.headers['set-cookie'][0];
    assert.match(setCookie, /Path=\/_tnel\/; .*HttpOnly; SameSite=Strict/);
    const cookie = setCookie.split(';')[0];

    status = await request(port, '/_tnel/api/status', { headers: { cookie } });
    assert.equal(status.status, 200);
    assert.equal(JSON.parse(status.body).locked, true);
    assert.equal(JSON.parse(status.body).tunnels.length, 2);

    // The pages themselves are not behind the lock.
    assert.equal((await request(port, '/t/site/')).status, 200);

    // The lock button takes the cookie back.
    const logout = await post('/_tnel/api/logout', {}, { cookie });
    assert.match(logout.headers['set-cookie'][0], /^tnel_auth=; .*Max-Age=0/);
});

test('no password, no lock; logging in to it fails; guesses are limited', async (t) => {
    const open = await setup(t, {});
    const status = await request(open.port, '/_tnel/api/status');
    assert.equal(status.status, 200);
    assert.equal(JSON.parse(status.body).locked, false);

    const json = { 'content-type': 'application/json' };
    const login = (port, password) => request(port, '/_tnel/api/login', {
        method: 'POST', headers: json, body: JSON.stringify({ password }),
    });
    assert.equal((await login(open.port, '')).status, 401);

    const guessed = await setup(t, { password: 'pw' });
    for (let i = 0; i < 10; i += 1) assert.equal((await login(guessed.port, 'x')).status, 401);
    assert.equal((await login(guessed.port, 'pw')).status, 429);
});
