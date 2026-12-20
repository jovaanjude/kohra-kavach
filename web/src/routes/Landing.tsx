import { Link } from 'react-router';

export function Landing() {
  return (
    <main style={{ padding: '2rem' }} className="prose">
      <h1>Kohra Kavach</h1>
      <p>Your phone warns you when traffic ahead brakes in fog, before you can see it.</p>
      <nav style={{ display: 'flex', gap: '1.5rem' }}>
        <Link to="/theater" style={{ color: 'var(--text)' }}>
          Watch the fog simulation
        </Link>
        <Link to="/drive" style={{ color: 'var(--text)' }}>
          Try Driver Mode
        </Link>
      </nav>
    </main>
  );
}
