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


Quick start
-----------

```
pnpm install && pnpm run build && ./setup.sh && ./install.sh
```

On the public machine:
```
tnel start service
tnel token              the token agents need
```

On the inner network, set `SERVER` and `TOKEN` in `.env`, then:
```
tnel publish port=3000
```

A published page is public: anyone with its URL can see it. Publish only what
may be seen.


Docs
----

- [Getting started](docs/Getting%20started.md) — install (including Windows), server, agent, publishing
- [URLs](docs/URLs.md) — subdomains vs. paths
- [Subdomain and HTTPS](docs/Subdomain%20and%20HTTPS.md) — wildcard DNS, certificate and nginx
- [Locking the list](docs/Locking%20the%20list.md) — password-protect the dashboard
- [Configuration](docs/Configuration.md) — `.env`, `config.json` and every key
- [Running in the background](docs/Running%20in%20the%20background.md) — PM2 commands, updating, nginx
- [Good to know](docs/Good%20to%20know.md) — headers, redirects, WebSockets, tests
