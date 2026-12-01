# Subdomain and HTTPS

By default the tnel server publishes each page under a path on its own host:

    https://tnel.example.com/t/<id>/

With a domain set on the **server**, each page gets its own host name under
that domain instead:

    https://<id>.tnel.example.com/

The domain is the server's own host name, the one the dashboard is on, taken
from `SERVER`. Turn subdomains on on the machine that runs the tnel **server**
(`tnel start service`), not on the agent's machine.

Add these lines to the `.env` file in the tnel folder there,
for example `/var/www/tnel.example.com/.env`:

    SERVER=https://tnel.example.com
    USE_SUBDOMAIN=true

Set them last, in [step 4](#4-tnel), once DNS and the certificate are in place.
Otherwise page links point at subdomains that do not work yet.

A page on its own host is its own origin. Pages that link to absolute paths
(`/app.js`, `/api/…`) work as they do locally. The browser also keeps each
page's cookies, storage and zoom level apart from the other pages and from
the dashboard.

This mode needs three things: a wildcard DNS record, a wildcard certificate and
an nginx site that answers for every subdomain. The steps below use
`tnel.example.com` as the domain, nginx in front of tnel on port 4100, and
DNS hosted at DigitalOcean.

## 1. DNS

Point both the domain and every name under it at the server:

    tnel.example.com     A   <server IP>
    *.tnel.example.com   A   <server IP>

Check it:

    dig +short tnel.example.com
    dig +short anything.tnel.example.com     # same IP

## 2. The certificate

Let's Encrypt issues wildcard certificates only through the DNS-01 challenge.
You prove you control the domain by creating a TXT record,
`_acme-challenge.tnel.example.com`, with a value certbot generates fresh each
time. The nginx/HTTP challenge cannot do this. The A records alone are not
enough either.

The certificate does not renew on its own: repeat this before it expires,
every ~90 days. Let's Encrypt emails a reminder.

Run certbot over ssh **in a terminal**, since it stops and waits for you:

    certbot certonly --manual --preferred-challenges dns \
      --cert-name tnel.example.com \
      -d tnel.example.com -d '*.tnel.example.com' \
      --deploy-hook 'systemctl reload nginx'

You don't make up the TXT value. Certbot generates it, a new one each run,
and prints it, then waits:

    Please deploy a DNS TXT record under the name:

    _acme-challenge.tnel.example.com.

    with the following value:

    Cnulda9ohhUtWTQozh_SwrYwXY2T75DL-Op6QLu_3XE

    Before continuing, verify the TXT record has been deployed. ...
    Press Enter to Continue

It prints one or two values for `_acme-challenge.tnel.example.com`: one per
name it still has to verify. For each one, add a TXT record at the DNS host.
At DigitalOcean that means hostname `_acme-challenge.tnel`, the value, and TTL 30.
If there are two values, add two TXT records with the same hostname. Before
pressing Enter, check that every nameserver serves them:

    for ns in ns1 ns2 ns3; do dig +short TXT _acme-challenge.tnel.example.com @$ns.digitalocean.com; done

Then press Enter. Once certbot reports the certificate saved, you can delete
the TXT records. Keep the A records.

If a certificate called `tnel.example.com` already exists (from an earlier
`certbot --nginx`), this replaces it under the same name and paths, so nginx
needs no change beyond the reload.

To renew, run the same command again (with `--force-renewal` if certbot says
the certificate is not due yet). A plain `certbot renew` cannot add the TXT
record and fails for this certificate.

Confirm the certificate covers both names:

    certbot certificates --cert-name tnel.example.com

## 3. nginx

One site answers for the domain and every subdomain. tnel uses the `Host`
header to tell which page a request is for, so pass it through unchanged.
Agents hold a WebSocket open to the server, so the site also needs the
upgrade headers.

`/etc/nginx/conf.d/tnel_connection.conf`:

```nginx
map $http_upgrade $tnel_connection {
    default upgrade;
    ''      close;
}
```

`/etc/nginx/sites-available/tnel.example.com`:

```nginx
upstream tnel_app {
    server 127.0.0.1:4100;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name tnel.example.com *.tnel.example.com;

    ssl_certificate     /etc/letsencrypt/live/tnel.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/tnel.example.com/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    location / {
        proxy_pass http://tnel_app;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $tnel_connection;

        # Whatever a published page serves passes straight through.
        proxy_buffering off;
        proxy_request_buffering off;
        client_max_body_size 0;

        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}

server {
    listen 80;
    listen [::]:80;
    server_name tnel.example.com *.tnel.example.com;
    return 301 https://$host$request_uri;
}
```

Enable the site and reload:

    ln -sf /etc/nginx/sites-available/tnel.example.com /etc/nginx/sites-enabled/
    nginx -t && systemctl reload nginx

## 4. tnel

On the server machine, turn subdomains on in the `.env` in the tnel folder (for
example `/var/www/tnel.example.com/.env`):

    SERVER=https://tnel.example.com
    USE_SUBDOMAIN=true

Restart the server afterwards:

    tnel restart service

The agent needs nothing new: its `SERVER` stays `https://tnel.example.com`.
The dashboard shows each page at its new address.

## Check

    curl -sI https://tnel.example.com/ | head -1
    curl -sI https://<id>.tnel.example.com/ | head -1
    echo | openssl s_client -connect tnel.example.com:443 \
        -servername x.tnel.example.com 2>/dev/null | openssl x509 -noout -text | grep DNS:

The last command should list both `tnel.example.com` and `*.tnel.example.com`.
`curl` checks the certificate too: a page subdomain that answers with any HTTP
status, rather than a certificate error, is covered. A 502 means the
certificate is fine and the agent could not reach that page's local server.
