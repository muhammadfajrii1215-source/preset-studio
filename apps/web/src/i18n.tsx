import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type AppLang = 'id' | 'en';

const LANG_STORAGE_KEY = 'preset-studio:lang:v1';

function readInitialLang(): AppLang {
  if (typeof window === 'undefined') return 'id';
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'id') return saved;
  } catch {
    // ignore storage errors
  }
  return 'id';
}

export interface LanguageContextValue {
  lang: AppLang;
  setLang: (next: AppLang) => void;
  toggleLang: () => void;
  t: (idText: string, enText: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'id',
  setLang: () => {},
  toggleLang: () => {},
  t: (idText) => idText,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLang>(readInitialLang);

  const setLang = useCallback((next: AppLang) => {
    setLangState(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LANG_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'id' ? 'en' : 'id');
  }, [lang, setLang]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const t = useCallback(
    (idText: string, enText: string) => (lang === 'en' ? enText : idText),
    [lang],
  );

  const value = useMemo(
    () => ({ lang, setLang, toggleLang, t }),
    [lang, setLang, toggleLang, t],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLang(): LanguageContextValue {
  return useContext(LanguageContext);
}

export interface LanguageToggleProps {
  variant?: 'simple' | 'pro';
}

export function LanguageToggle({ variant = 'simple' }: LanguageToggleProps) {
  const { lang, setLang } = useLang();

  if (variant === 'pro') {
    return (
      <div
        className="ps-lang-toggle is-pro"
        role="group"
        aria-label={lang === 'en' ? 'Language selector' : 'Pilihan bahasa'}
      >
        <button
          type="button"
          className={`ps-lang-btn ${lang === 'id' ? 'is-active' : ''}`}
          aria-pressed={lang === 'id'}
          onClick={() => setLang('id')}
          title="Bahasa Indonesia"
        >
          ID
        </button>
        <button
          type="button"
          className={`ps-lang-btn ${lang === 'en' ? 'is-active' : ''}`}
          aria-pressed={lang === 'en'}
          onClick={() => setLang('en')}
          title="English"
        >
          EN
        </button>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={lang === 'en' ? 'Language selector' : 'Pilihan bahasa'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        border: '2px solid #111111',
        borderRadius: '999px',
        padding: '2px',
        background: '#f8fafc',
        boxShadow: '2px 2px 0 #111111',
        gap: '2px',
      }}
    >
      {(['id', 'en'] as const).map((code) => {
        const active = lang === code;
        return (
          <button
            key={code}
            type="button"
            aria-pressed={active}
            onClick={() => setLang(code)}
            title={code === 'id' ? 'Bahasa Indonesia' : 'English'}
            style={{
              border: 'none',
              borderRadius: '999px',
              padding: '4px 10px',
              fontSize: '11.5px',
              fontWeight: 900,
              letterSpacing: '0.03em',
              cursor: 'pointer',
              background: active ? '#111111' : 'transparent',
              color: active ? '#4ade80' : '#334155',
              transition: 'background 120ms ease, color 120ms ease',
            }}
          >
            {code.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}
