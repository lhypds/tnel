# Getting started

```
./setup.sh          # pnpm install, then creates .env from .env.example
pnpm run build      # the dashboard
./install.sh        # optional: puts `tnel` on your PATH
```

`setup.sh` leaves a `.env` that is already there alone. The copy is the
example as it is — edit it for this machine. `config.json` is not needed to
start: `tnel publish` creates it, and `tnel config` opens it.

On Windows, from cmd or PowerShell in the checkout, `install.bat` does what
`install.sh` does: it adds `%USERPROFILE%\.local\bin\tnel.cmd` and says how to
put that folder on PATH if it is not there yet. `uninstall.bat` removes it.
`setup.bat` is `setup.sh`: it runs `pnpm install` and creates `.env`.
Every `tnel` command works there as it does on macOS and Linux; only the `.sh`
scripts (`restart.sh`, used for deploys) need bash.

Both halves run in the background under PM2 (`npm install -g pm2`).

## On the public machine

```
tnel start service
```

The first start generates the agent token and saves it to `.env` as
`TOKEN`. `tnel token` prints it, and `tnel token refresh` writes a
new one to `.env` — restart the server afterwards, and give the new token to every agent,
since the old one stops working.

## On the inner network

Say where the server is in `.env`:

```
SERVER=https://tnel.example.com
TOKEN=<the token from `tnel token` on the server>
```

then say what to publish, and start the agent:

```
tnel publish port=3000                              localhost:3000
tnel publish port=8080 host=192.168.1.20 name=blog  another machine, named
tnel publish                                        list what is configured
tnel unpublish port=3000
tnel unpublish                                      pick one from a list
tnel start agent
```

Each page appears on the server's list, and `pm2 logs tnel-agent` shows the URL
it was given. Stop the agent and they are gone again. Without a name, a page is
called `<machine>-<port>`, so its URL stays the same from one run to the next.

`tnel publish` asks before it changes anything (`-y` skips the question; so does
running it from a script, where there is nobody to ask).

Publishing starts the agent, so when the agent cannot start — no `SERVER`,
no `TOKEN`, no PM2, or PM2 fails to start it — `tnel publish` stops and
leaves `config.json` as it was. `tnel token refresh` sets a token in `.env`.

The agent reads the list at startup, so `tnel publish` starts the agent under
PM2, or restarts it if it is already running; `tnel unpublish` restarts a
running one (and stops it when nothing is left to publish).

## In the foreground

To run either half in the foreground instead — without PM2, or next to
`pnpm dev` — use the files directly: `node serve.js`, and
`node agent.js 8033 blog=3000 192.168.1.20:8080` (`--help` lists the options).
