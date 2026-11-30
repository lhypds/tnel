import { useState } from 'react';
import styles from './PasswordForm.module.css';

// What a locked dashboard shows instead of the list.
export default function PasswordForm({ inputRef, onSubmit }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = (event) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError('');
    onSubmit(password)
      .then((problem) => {
        if (!problem) return;
        setError(problem);
        setPassword('');
      })
      .finally(() => setBusy(false));
  };

  return (
    <form className={styles.form} onSubmit={submit}>
      <p className={styles.text}>This page is locked.</p>
      <div className={styles.fields}>
        <input
          ref={inputRef}
          className={styles.input}
          type="password"
          autoComplete="current-password"
          aria-label="Password"
          placeholder="Password"
          autoFocus
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button className={styles.submit} type="submit" disabled={!password || busy}>Open</button>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </form>
  );
}
