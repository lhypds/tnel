# URLs

## On subdomains

With `domain` set on the server, each page gets a subdomain:
`https://<name>.<domain>/`. This is the one to use — the page sits at the root
of its own origin, exactly as it does locally, so everything works. It needs a
wildcard DNS record (`*.tnel.example.com`) and a certificate that covers it,
and the dashboard is served on any host that is not one of those subdomains
(`tnel.example.com`). [HTTPS.md](HTTPS.md) walks through the DNS,
the wildcard certificate (certbot) and the nginx site.

For trying subdomains locally, `node serve.js --domain=localhost` works as is:
browsers resolve `anything.localhost` to this machine.

## Under a path

Without it, pages are published under a path: `https://<server>/t/<name>/`.
Nothing to set up, but a page that asks for `/style.css` is asking the server's
root rather than its own. tnel sends those requests to the right page by their
`Referer`, and failing that by a cookie remembering the page last visited, which
is enough for most sites — not for one that builds absolute URLs in JavaScript
in ways neither catches, and not for two published pages open side by side that
both rely on the cookie.
