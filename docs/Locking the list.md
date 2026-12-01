# Locking the list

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
