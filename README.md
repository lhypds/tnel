tnel
====

`tnel` publishes a web server on your inner network at a public URL.

It is two halves. The **server** runs somewhere the public can reach. The
**agent** runs next to the web server you want published; it connects *out* to
the server, so nothing has to be opened inbound, and answers the requests the
server passes down that connection.

```
visitor ──HTTP──▶ tnel server ══WebSocket══▶ tnel agent ──HTTP──▶ localhost:8033
```

The server's front page is the list of what is published right now:

```
tnel

HOSTNAME        PORT    PAGE
liu-mbp.local   8033    https://liu-mbp-8033.tnel.example.com/
nas             8080    https://blog.tnel.example.com/
```


Getting started
---------------

```
pnpm install
pnpm run build      # the dashboard
./setup.sh          # creates .env and config.json from the examples
./install.sh        # optional: puts `tnel` on your PATH
```

`setup.sh` leaves a `.env` or `config.json` that is already there alone. The
copies are the examples as they are — edit them for this machine.

On Windows, from cmd or PowerShell in the checkout, `install.bat` does what
`install.sh` does: it adds `%USERPROFILE%\.local\bin\tnel.cmd` and says how to
put that folder on PATH if it is not there yet. `uninstall.bat` removes it.
`setup.bat` is `setup.sh`: it creates `.env` and `config.json`.
Every `tnel` command works there as it does on macOS and Linux; only the `.sh`
scripts (`restart.sh`, used for deploys) need bash.

Both halves run in the background under PM2 (`npm install -g pm2`).

On the public machine  
```
tnel start service
```
The first start generates the agent token and saves it to `.env` as
`TNEL_TOKEN`. `tnel token` prints it, and `tnel token refresh` writes a
new one to `.env` — restart the server afterwards, and give the new token to every agent,
since the old one stops working.

On the inner network, say where the server is in `.env`:
```
TNEL_SERVER=https://tnel.example.com
TNEL_TOKEN=TOKEN
```
then say what to publish, and start the agent:
```
tnel publish port=3000                              localhost:3000
tnel publish port=8080 host=192.168.1.20 name=blog  another machine, named
tnel publish                                        list what is configured
tnel unpublish port=3000
tnel start agent
```
Each page appears on the server's list, and `pm2 logs tnel-agent` shows the URL
it was given. Stop the agent and they are gone again. Without a name, a page is
called `<machine>-<port>`, so its URL stays the same from one run to the next.

`tnel publish` asks before it changes anything (`-y` skips the question; so does
running it from a script, where there is nobody to ask).

Publishing starts the agent, so when the agent cannot start — no `TNEL_SERVER`,
no `TNEL_TOKEN`, no PM2, or PM2 fails to start it — `tnel publish` stops and
leaves `config.json` as it was. `tnel token refresh` sets a token in `.env`.

The agent reads the list at startup, so `tnel publish` starts the agent under
PM2, or restarts it if it is already running; `tnel unpublish` restarts a
running one (and stops it when nothing is left to publish).

To run either half in the foreground instead — without PM2, or next to
`pnpm dev` — use the files directly: `node serve.js`, and
`node agent.js 8033 blog=3000 192.168.1.20:8080` (`--help` lists the options).


URLs
----

With `domain` set on the server, each page gets a subdomain:
`https://<name>.<domain>/`. This is the one to use — the page sits at the root
of its own origin, exactly as it does locally, so everything works. It needs a
wildcard DNS record (`*.tnel.example.com`) and a certificate that covers it,
and the dashboard is served on any host that is not one of those subdomains
(`tnel.example.com`).

Without it, pages are published under a path: `https://<server>/t/<name>/`.
Nothing to set up, but a page that asks for `/style.css` is asking the server's
root rather than its own. tnel sends those requests to the right page by their
`Referer`, and failing that by a cookie remembering the page last visited, which
is enough for most sites — not for one that builds absolute URLs in JavaScript
in ways neither catches, and not for two published pages open side by side that
both rely on the cookie.

Locking the list
----------------

To keep the list to yourself, lock the dashboard in the server's `.env` and
restart the server:

```
TNEL_LOCK=true
TNEL_PASSWORD=something only you know
```

The dashboard then asks for the password before it shows anything, and a lock
button appears at its top right; pressing it once you are in locks this browser
again. With `TNEL_LOCK` on and no password set, nobody gets in.

The lock covers the list, not the pages on it — a published page stays open to
anyone who has its URL.


For trying subdomains locally, `node serve.js --domain=localhost` works as is:
browsers resolve `anything.localhost` to this machine.


Configuration
-------------

Two files in the project folder. `.env` (see `.env.example`) says how this
machine runs tnel:

```
PORT=4100
PM2_NAME=tnel
```

`tnel set token=… server=…` writes these to `.env` (also `port`, `lock`,
`password`, `pm2_name`); `tnel config` opens `config.json` in vim.

`PORT` is the port the server listens on. `PM2_NAME` is the process name under
PM2; the agent runs as `<PM2_NAME>-agent`. On an agent's machine, `.env` is
also where `TNEL_SERVER` and `TNEL_TOKEN` go.

`config.json` (see `config.example.json`) holds the rest. The real environment
wins over both files, and command-line options over everything.

Server

| key        | environment         | default     |                                                    |
|------------|---------------------|-------------|----------------------------------------------------|
| `token`    | `TNEL_TOKEN`        | generated   | What an agent must present. Kept in `.env`.        |
| `host`     | `TNEL_HOST`         | `127.0.0.1` | Address to bind — the default expects a reverse proxy in front. |
| `domain`   | `TNEL_DOMAIN`       |             | Publish pages as `<name>.<domain>`.                |
| `lock`     | `TNEL_LOCK`         |             | `true` locks the dashboard. Kept in `.env`.        |
| `password` | `TNEL_PASSWORD`     |             | The password that opens it. Kept in `.env`.        |

Agent

| key       | environment   |                                                              |
|-----------|---------------|--------------------------------------------------------------|
| `server`  | `TNEL_SERVER` | The tnel server's URL.                                       |
| `token`   | `TNEL_TOKEN`  | The server's token.                                          |
| `tunnels` |               | What to publish when no target is given, written by `tnel publish`: `[{ "port": 8033 }, { "port": 8080, "host": "192.168.1.20", "name": "blog" }]` |


Running in the background
-------------------------

Under PM2:

```
tnel start          pick the service or the agent with ↑/↓ and Enter
tnel start service  the server
tnel start agent    the agent
tnel stop [service|agent]
tnel restart [service|agent]
tnel status         whether each is running, and for how long
```

`stop` and `restart` ask the same way when neither is named. Run from a script,
with no terminal to ask in, all three mean the server.

`tnel update` pulls the latest code, reinstalls dependencies, rebuilds the
dashboard, and restarts the server and the agent — whichever PM2 has running.
It does nothing more when the code is already up to date.

`./restart.sh [agent]` pulls the latest code, reinstalls dependencies, rebuilds
the dashboard (server only) and starts it again.

Behind nginx, the server needs WebSocket upgrades passed through (for the
agents, and for published pages that use WebSockets) and the `Host` header kept:

```
server {
    server_name tnel.example.com *.tnel.example.com;
    location / {
        proxy_pass http://127.0.0.1:4100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1d;
        proxy_buffering off;
        client_max_body_size 0;
    }
}
```


Good to know
------------

- A published page is public. tnel checks the token of agents, not of visitors:
  anyone with the URL sees the page, and the list on the front page hands out
  every URL unless it is locked. Publish only what may be seen.
- The local server sees `Host: localhost:8033` (so dev servers that only answer
  to their own name keep working) and the public one in `X-Forwarded-Host`.
- Redirects to `http://localhost:8033/…` are rewritten to the public URL.
- WebSockets to a published page pass through, hot reload included.
- `pnpm test` runs the end-to-end tests: a real local server, server and agent.
