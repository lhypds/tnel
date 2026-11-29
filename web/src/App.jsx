import { useCallback, useEffect, useRef, useState } from 'react';
import EmptyState from './components/EmptyState/EmptyState.jsx';
import RefreshButton from './components/RefreshButton/RefreshButton.jsx';
import { POLL_MS } from './pollInterval.js';

// The whole dashboard: what is published right now, one row per page — the
// machine it lives on, the port it listens on there, and the URL it has here.

export default function App() {
  const [data, setData] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const cancelledRef = useRef(false);

  const load = useCallback(() => {
    setRefreshing(true);
    return fetch('/_tnel/api/status')
      .then((res) => res.json())
      .then((json) => {
        if (!cancelledRef.current) setData(json);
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

  const tunnels = data?.tunnels;

  return (
    <main>
      <div className="page-header">
        <h1>tnel</h1>
        <div className="header-actions">
          <RefreshButton onRefresh={load} loading={refreshing} />
        </div>
      </div>

      <section aria-label="Pages">
        {tunnels && tunnels.length === 0 && (
          <EmptyState>
            <p>Nothing is published yet.</p>
          </EmptyState>
        )}
        {tunnels && tunnels.length > 0 && (
          <div className="list" role="table">
            <div className="row row-head" role="row">
              <span role="columnheader">Hostname</span>
              <span role="columnheader">Port</span>
              <span role="columnheader">Page</span>
            </div>
            {tunnels.map((tunnel) => (
              <div className="row" role="row" key={tunnel.id}>
                <span role="cell">{tunnel.hostname}</span>
                <span role="cell">{tunnel.port}</span>
                <span role="cell">
                  <a href={tunnel.url} target="_blank" rel="noopener noreferrer">{tunnel.url}</a>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
