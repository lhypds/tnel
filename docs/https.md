# HTTPS for published pages on their own subdomains

By default the tnel server publishes each page under a path on its own host:

    https://tnel.example.com/t/<id>/

With a domain set on the **server**, each page gets its own host name under
that domain instead:

    https://<id>.tnel.example.com/

The domain is the server's own host name, the one the dashboard is on. Set it
on the machine that runs the tnel **server** (`tnel start service`), not on the
agent's machine.

Add this line to the `.env` file in the tnel folder there,
for example `/var/www/tnel.example.com/.env`:

    SERVICE_DOMAIN=tnel.example.com

Set it last, in [step 4](#4-tnel), once DNS and the certificate are in place.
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

There are two ways to add that record: by hand (below), or through a certbot
DNS plugin that uses the DNS host's API ([With a DNS plugin](#with-a-dns-plugin)).

### By hand

No API token is needed, but the certificate does not renew on its own:
repeat this before it expires, every ~90 days. Let's Encrypt emails a
reminder.

Run certbot over ssh **in a terminal**, since it stops and waits for you:

    certbot certonly --manual --preferred-challenges dns \
      --cert-name tnel.example.com \
      -d tnel.example.com -d '*.tnel.example.com' \
      --deploy-hook 'systemctl reload nginx'

Certbot prints one or two values for `_acme-challenge.tnel.example.com`: one
per name it still has to verify. For each one, add a TXT record at the DNS host.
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

### With a DNS plugin

The plugin creates and removes the TXT record itself, so the certificate
renews on its own with no action from you. Install the plugin (Ubuntu):

    apt install python3-certbot-dns-digitalocean

Create a DigitalOcean API token with write access to the domain
(Control Panel → API → Tokens → Generate New Token, scope _domain_: read and
update). Put it on the server, readable only by root:

    mkdir -p /root/.secrets
    echo 'dns_digitalocean_token = <token>' > /root/.secrets/digitalocean.ini
    chmod 600 /root/.secrets/digitalocean.ini

Get one certificate that covers the domain itself and the wildcard:

    certbot certonly \
      --dns-digitalocean \
      --dns-digitalocean-credentials /root/.secrets/digitalocean.ini \
      --dns-digitalocean-propagation-seconds 60 \
      --cert-name tnel.example.com \
      -d tnel.example.com -d '*.tnel.example.com' \
      --deploy-hook 'systemctl reload nginx'

Renewal switches to the DNS plugin. Certbot keeps the plugin, the credentials file and
the deploy hook in `/etc/letsencrypt/renewal/tnel.example.com.conf`, so the
renewal timer renews the certificate and reloads nginx with no action from
you. Test renewal with:

    certbot renew --cert-name tnel.example.com --dry-run

Confirm the certificate covers both names:

    certbot certificates --cert-name tnel.example.com

### Other DNS hosts

| DNS host     | Package                          | Flags                                                   |
| ------------ | -------------------------------- | ------------------------------------------------------- |
| Cloudflare   | `python3-certbot-dns-cloudflare` | `--dns-cloudflare --dns-cloudflare-credentials FILE`    |
| Route 53     | `python3-certbot-dns-route53`    | `--dns-route53` (AWS credentials from the usual places) |
| Google Cloud | `python3-certbot-dns-google`     | `--dns-google --dns-google-credentials FILE`            |
| Linode       | `python3-certbot-dns-linode`     | `--dns-linode --dns-linode-credentials FILE`            |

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

On the server machine, add the domain to the `.env` in the tnel folder (for
example `/var/www/tnel.example.com/.env`):

    SERVICE_DOMAIN=tnel.example.com

Restart the server afterwards:

    tnel restart service

The agent needs nothing new: its `TNEL_SERVER` stays `https://tnel.example.com`.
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
