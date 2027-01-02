// Rubik, every subset it has (Latin, Hebrew, Arabic, Cyrillic) (D-027). The per-weight files give
// each subset a unicode-range, so the browser downloads only the subsets a page actually shows
// (the single-subset files have no range, so every one of them would be downloaded).
import '@fontsource/rubik/400.css';
import '@fontsource/rubik/500.css';
import '@fontsource/rubik/600.css';
// Arabic letters only, in Noto Sans Arabic: its marks clear the dots (styles/arabic-font.css).
import './styles/arabic-font.css';
import './styles/base.css';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { ToastProvider } from './components/Toast';
import { HomeCardLabels } from './features/practice/card-labels';
import { ProgressProvider } from './features/practice/ProgressProvider';
import { initLocale, LocaleProvider } from './lib/locale';
import { installStaleBuildReload } from './lib/stale-build';
import { createRouter } from './router';
import { appHostRedirect } from './lib/app-host';

// The workers.dev address goes on to the app's own address, and nothing else runs there.
const redirect = appHostRedirect(window.location, import.meta.env.VITE_APP_ORIGIN);
if (redirect) window.location.replace(redirect);
else start();

function start() {
  // After a deploy, an old tab reloads itself once instead of showing a load error.
  installStaleBuildReload();
  // The UI language and direction before the first render (D-080).
  initLocale(window.location.pathname);

  const root = document.getElementById('root');
  if (!root) throw new Error('Missing #root element');

  const router = createRouter();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  });

  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ProgressProvider>
          <ToastProvider>
            <LocaleProvider router={router}>
              <HomeCardLabels>
                <RouterProvider router={router} />
              </HomeCardLabels>
            </LocaleProvider>
          </ToastProvider>
        </ProgressProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}
