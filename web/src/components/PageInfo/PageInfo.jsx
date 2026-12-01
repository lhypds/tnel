import { Modal } from '@ui/index.js';
import styles from './PageInfo.module.css';

function when(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

// The info modal for one page: where it is published and what it points at.
export default function PageInfo({ tunnel, onClose }) {
  const rows = tunnel ? [
    ['Name', tunnel.named ? tunnel.name : `${tunnel.name} (not set)`],
    ['ID', tunnel.id],
    ['Page', <a href={tunnel.url} target="_blank" rel="noopener noreferrer">{tunnel.url}</a>],
    ['Agent', tunnel.hostname],
    ['Host', tunnel.host],
    ['Port', tunnel.port],
    ['Published', when(tunnel.connectedAt)],
  ] : [];

  return (
    <Modal open={Boolean(tunnel)} title={tunnel?.name || ''} onClose={onClose}>
      <dl className={styles.info}>
        {rows.map(([label, value]) => (
          <div className={styles.item} key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
