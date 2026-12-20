import { Link } from 'react-router';

export function Control() {
  return (
    <main style={{ padding: '2rem' }}>
      <h1>Control Room</h1>
      <p style={{ color: 'var(--text-muted)' }}>Not built yet.</p>
      <Link to="/" style={{ color: 'var(--text)' }}>
        Back
      </Link>
    </main>
  );
}
