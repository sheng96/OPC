import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@/styles/index.css';
import '@/shared/i18n';
const RemoteDesktopRoot = lazy(() => import('@/remote/RemoteDesktopRoot').then(module => ({ default: module.RemoteDesktopRoot })));

// Server authentication is mandatory: no local business bootstrap or desktop fallback.

const container = document.getElementById('root');
if (!container) throw new Error('#root is missing from index.html');

createRoot(container).render(
  <StrictMode>
    <Suspense fallback={null}><RemoteDesktopRoot /></Suspense>
  </StrictMode>,
);
