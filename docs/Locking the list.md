# Locking the list

To keep the list to yourself, set a password in the server's `.env` and
restart the server:

```
PASSWORD=something only you know
```

The dashboard then asks for the password before it shows anything, and a lock
button appears at its top right; pressing it once you are in locks this browser
again. Leave `PASSWORD` empty and the dashboard is open to everyone.

The lock covers the list, not the pages on it — a published page stays open to
anyone who has its URL.
