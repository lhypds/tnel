# Running in the background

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

## Updating

`tnel update` pulls the latest code, reinstalls dependencies, rebuilds the
dashboard, and restarts the server and the agent — whichever PM2 has running.
It does nothing more when the code is already up to date.

`./restart.sh [agent]` pulls the latest code, reinstalls dependencies, rebuilds
the dashboard (server only) and starts it again.

## Behind nginx

The server needs WebSocket upgrades passed through (for the agents, and for
published pages that use WebSockets) and the `Host` header kept:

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

For the full HTTPS site with a wildcard certificate, see [Subdomain and HTTPS](Subdomain%20and%20HTTPS.md).
