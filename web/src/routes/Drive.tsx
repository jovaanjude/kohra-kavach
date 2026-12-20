import { Link } from 'react-router';

export function Drive() {
  return (
    <main style={{ padding: '2rem' }}>
      <h1>Driver Mode</h1>
      <p style={{ color: 'var(--text-muted)' }}>Not built yet.</p>
      <Link to="/" style={{ color: 'var(--text)' }}>
        Back
      </Link>
    </main>
  );
}
