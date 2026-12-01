import { ActionButton } from '@ui/index.js';

// At the end of each row: show everything known about that page.
export default function InfoButton({ onClick }) {
  return (
    <ActionButton tooltip="Info" ariaLabel="Info" onClick={onClick}>
      <svg viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 16v-5" />
        <path d="M12 8h.01" />
      </svg>
    </ActionButton>
  );
}
