# Configuration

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

## Setting up config.json

`./setup.sh` (`setup.bat` on Windows) copies `config.example.json` to
`config.json`. Open it with `tnel config`, or any editor. It is one JSON object;
leave out a key, or leave it blank (`""`), and the default applies.

On the **server**, set the address to bind and, for pages on subdomains, the
domain (see [HTTPS.md](HTTPS.md)):

```json
{
  "host": "127.0.0.1",
  "domain": "tnel.example.com"
}
```

Leave `domain` blank to publish pages under `/t/<name>/` instead
(see [URLs](URLs.md)). Use `"host": "0.0.0.0"` only when nothing like nginx
sits in front and the server must answer the network itself.

On an **agent**, `tunnels` lists what to publish. `tnel publish` and
`tnel unpublish` keep it up to date, but you can write it by hand:

```json
{
  "tunnels": [
    { "port": 8033 },
    { "port": 8080, "host": "192.168.1.20", "name": "blog" }
  ]
}
```

Each entry needs `port`. `host` defaults to `localhost`; give another machine's
address to publish something else on the inner network. `name` is the page's
name in its URL, and defaults to `<machine>-<port>`.

`server` can go here as well, though `.env` (`TNEL_SERVER`) is the usual place.
Keep the token in `.env`: `tnel token refresh` writes it there.

Both halves read `config.json` when they start, so after editing it by hand,
`tnel restart service` or `tnel restart agent`.

## Server

| key        | environment         | default     |                                                    |
|------------|---------------------|-------------|----------------------------------------------------|
| `token`    | `TNEL_TOKEN`        | generated   | What an agent must present. Kept in `.env`.        |
| `host`     | `TNEL_HOST`         | `127.0.0.1` | Address to bind — the default expects a reverse proxy in front. |
| `domain`   | `TNEL_DOMAIN`       |             | Publish pages as `<name>.<domain>`.                |
| `lock`     | `TNEL_LOCK`         |             | `true` locks the dashboard. Kept in `.env`.        |
| `password` | `TNEL_PASSWORD`     |             | The password that opens it. Kept in `.env`.        |

## Agent

| key       | environment   |                                                              |
|-----------|---------------|--------------------------------------------------------------|
| `server`  | `TNEL_SERVER` | The tnel server's URL.                                       |
| `token`   | `TNEL_TOKEN`  | The server's token.                                          |
| `tunnels` |               | What to publish when no target is given, written by `tnel publish`: `[{ "port": 8033 }, { "port": 8080, "host": "192.168.1.20", "name": "blog" }]` |
