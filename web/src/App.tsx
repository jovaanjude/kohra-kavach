import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { Landing } from './routes/Landing';
import { Drive } from './routes/Drive';
import { Control } from './routes/Control';

// three.js is large: load Fog Theater only when it is opened.
const Theater = lazy(() => import('./routes/Theater').then((m) => ({ default: m.Theater })));

// Dev-only checkpoint pages; `import.meta.env.DEV` is false in production, so these are dropped.
const RoadsCheck = import.meta.env.DEV
  ? lazy(() => import('./routes/dev/RoadsCheck').then((m) => ({ default: m.RoadsCheck })))
  : null;

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/drive" element={<Drive />} />
          <Route path="/theater" element={<Theater />} />
          <Route path="/control" element={<Control />} />
          {RoadsCheck && <Route path="/dev/roads" element={<RoadsCheck />} />}
          <Route path="*" element={<Landing />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
