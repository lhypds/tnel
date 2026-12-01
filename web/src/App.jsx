import { useCallback, useEffect, useRef, useState } from 'react';
import EmptyState from './components/EmptyState/EmptyState.jsx';
import InfoButton from './components/InfoButton/InfoButton.jsx';
import LockButton from './components/LockButton/LockButton.jsx';
import PageInfo from './components/PageInfo/PageInfo.jsx';
import PasswordForm from './components/PasswordForm/PasswordForm.jsx';
import RefreshButton from './components/RefreshButton/RefreshButton.jsx';
import UnlinkButton from './components/UnlinkButton/UnlinkButton.jsx';
import { POLL_MS } from './pollInterval.js';

// The whole dashboard: what is published right now, one row per page — its
// name (as published, or <hostname>-<port>), the port it listens on, and the
// URL it has here. The info button opens the rest in a modal.
//
// When the server is locked (PASSWORD set in its .env) the list is only given to a
// browser that has entered the password, and a lock button sits at the top
// right: it locks this browser again.

function post(path, body) {
  return fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export default function App() {
  const [data, setData] = useState(null);
  // Locked, and this browser has not given the password.
  const [shut, setShut] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const cancelledRef = useRef(false);
  const passwordRef = useRef(null);

  const load = useCallback(() => {
    setRefreshing(true);
    return fetch('/_tnel/api/status')
      .then((res) => {
        if (res.status === 401) return { shut: true };
        if (!res.ok) throw new Error(`status ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (cancelledRef.current) return;
        setShut(Boolean(json.shut));
        setData(json.shut ? null : json);
      })
      .catch(() => {
        /* transient network error — the next poll tries again */
      })
      .finally(() => {
        if (!cancelledRef.current) setRefreshing(false);
      });
  }, []);

  useEffect(() => {
    cancelledRef.current = false;
    load();
    const id = setInterval(load, POLL_MS);
    return () => {
      cancelledRef.current = true;
      clearInterval(id);
    };
  }, [load]);

  /** Resolves to what went wrong, or to nothing when the password was right. */
  const enter = useCallback((password) => (
    post('/_tnel/api/login', { password })
      .then((res) => {
        if (res.ok) return load().then(() => '');
        if (res.status === 401) return 'Wrong password.';
        if (res.status === 429) return 'Too many attempts. Try again in a minute.';
        return 'That did not work. Try again.';
      })
      .catch(() => 'The server could not be reached.')
  ), [load]);

  const lock = useCallback(() => {
    if (shut) {
      passwordRef.current?.focus();
      return;
    }
    post('/_tnel/api/logout', {})
      .catch(() => {
        /* the reload below shows what the server ended up with */
      })
      .then(load);
  }, [shut, load]);

  // Ids being unlinked right now, so their buttons cannot be pressed twice.
  const [unlinking, setUnlinking] = useState(() => new Set());

  const unlink = useCallback((id) => {
    setUnlinking((prev) => new Set(prev).add(id));
    post('/_tnel/api/unlink', { id })
      .catch(() => {
        /* the reload below shows what the server ended up with */
      })
      .then(load)
      .finally(() => {
        setUnlinking((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      });
  }, [load]);

  // The id of the page whose info modal is open. Looked up in each poll's
  // list, so the modal shows fresh data and closes if the page goes away.
  const [infoId, setInfoId] = useState(null);

  const tunnels = data?.tunnels;
  const infoTunnel = tunnels?.find((tunnel) => tunnel.id === infoId) || null;
  const locked = shut || Boolean(data?.locked);

  return (
    <main>
      <div className="page-header">
        <h1>tnel</h1>
        <div className="header-actions">
          <RefreshButton onRefresh={load} loading={refreshing} />
          {locked && <LockButton open={!shut} onClick={lock} />}
        </div>
      </div>

      {shut && <PasswordForm inputRef={passwordRef} onSubmit={enter} />}

      <section aria-label="Pages">
        {shut && (
          <EmptyState>
            <p>This page is locked.</p>
          </EmptyState>
        )}
        {tunnels && tunnels.length === 0 && (
          <EmptyState>
            <p>Nothing is published yet.</p>
          </EmptyState>
        )}
        {tunnels && tunnels.length > 0 && (
          <div className="list" role="table">
            <div className="row row-head" role="row">
              <span role="columnheader">Name</span>
              <span role="columnheader">Port</span>
              <span role="columnheader">Page</span>
              <span role="columnheader" className="visually-hidden">Actions</span>
            </div>
            {tunnels.map((tunnel) => (
              <div className="row" role="row" key={tunnel.id}>
                <span role="cell">{tunnel.name}</span>
                <span role="cell">{tunnel.port}</span>
                <span role="cell">
                  <a href={tunnel.url} target="_blank" rel="noopener noreferrer">{tunnel.url}</a>
                </span>
                <span role="cell" className="row-actions">
                  <InfoButton onClick={() => setInfoId(tunnel.id)} />
                  <UnlinkButton onClick={() => unlink(tunnel.id)} disabled={unlinking.has(tunnel.id)} />
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <PageInfo tunnel={infoTunnel} onClose={() => setInfoId(null)} />
    </main>
  );
}
