import { ActionButton } from '@ui/index.js';

// At the end of each row: stop publishing that page.
export default function UnlinkButton({ onClick, disabled }) {
  return (
    <ActionButton tooltip="Unlink" ariaLabel="Unlink" disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 24 24">
        <path d="M9 17H7A5 5 0 0 1 7 7h2" />
        <path d="M15 7h2a5 5 0 0 1 4 8" />
        <path d="M8 12h3" />
        <path d="M2 2l20 20" />
      </svg>
    </ActionButton>
  );
}
