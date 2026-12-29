import { lazy, StrictMode, Suspense, useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { SimpleTemplateStudio } from './components/SimpleTemplateStudio.js';
import { LanguageProvider, useLang } from './i18n.js';
import type { SharedStudioSession } from './studioSession.js';

const IS_SIMPLE_ONLY = import.meta.env.VITE_SIMPLE_ONLY === '1';

const LazyFullEditor = IS_SIMPLE_ONLY
  ? null
  : lazy(async () => {
      await Promise.all([import('./styles.css'), import('./ae-theme.css')]);
      await import('./pro-studio-theme.css');
      const mod = await import('./App.js');
      return { default: mod.App };
    });

function getInitialMode(): 'simple' | 'editor' {
  if (IS_SIMPLE_ONLY) return 'simple';
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'editor') {
      return 'editor';
    }
  }
  return 'simple';
}

function RootApp() {
  const { t } = useLang();
  const [mode, setMode] = useState<'simple' | 'editor'>(getInitialMode);
  const [sharedSession, setSharedSession] = useState<SharedStudioSession | null>(null);

  const handleSwitchToFullEditor = useCallback((session: SharedStudioSession) => {
    setSharedSession(session);
    setMode('editor');
  }, []);

  const handleSwitchToSimpleMode = useCallback((session: SharedStudioSession) => {
    setSharedSession(session);
    setMode('simple');
  }, []);

  if (mode === 'simple' || !LazyFullEditor) {
    return (
      <SimpleTemplateStudio
        initialSession={sharedSession}
        onSwitchToFullEditor={LazyFullEditor ? handleSwitchToFullEditor : undefined}
      />
    );
  }

  return (
    <Suspense
      fallback={
        <div
          style={{
            minHeight: '100vh',
            display: 'grid',
            placeItems: 'center',
            background: '#080c12',
            color: '#4ade80',
            fontFamily: 'system-ui, sans-serif',
            fontWeight: 700,
            fontSize: '15px',
          }}
        >
          {t('Memuat Editor Teknis…', 'Loading Pro Editor…')}
        </div>
      }
    >
      <LazyFullEditor
        initialSession={sharedSession}
        onSwitchToSimpleMode={handleSwitchToSimpleMode}
      />
    </Suspense>
  );
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <LanguageProvider>
        <RootApp />
      </LanguageProvider>
    </ErrorBoundary>
  </StrictMode>,
);
