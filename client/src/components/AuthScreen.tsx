import React, { useState } from 'react';
import { api } from '../api/client';
import { Language, translate } from '../i18n/translations';
import { Warden } from '../types';

interface AuthScreenProps {
  lang: Language;
  onToggleLang: () => void;
  onAuthenticated: (token: string, warden: Warden) => void;
}

const USERNAME_REGEX = /^[a-z0-9._-]{3,64}$/;

export const AuthScreen: React.FC<AuthScreenProps> = ({
  lang,
  onToggleLang,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const showDemoHint =
    import.meta.env.DEV && import.meta.env.VITE_SHOW_DEMO_HINT === 'true';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const t = (key: Parameters<typeof translate>[1]) => translate(lang, key);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);

    const normalizedUsername = username.trim().toLowerCase();
    if (mode === 'login') {
      if (!normalizedUsername || !password) {
        setError('Enter your username and password.');
        return;
      }
    } else {
      const trimmedName = name.trim();
      if (!trimmedName || trimmedName.length > 100) {
        setError('Enter the warden name (1 to 100 characters).');
        return;
      }
      if (!normalizedUsername || normalizedUsername.length < 3 || normalizedUsername.length > 64) {
        setError('Username must be between 3 and 64 characters.');
        return;
      }
      if (!USERNAME_REGEX.test(normalizedUsername)) {
        setError('Username may only use letters, numbers, dots, underscores, and hyphens.');
        return;
      }
      if (!password || password.length < 6 || password.length > 128) {
        setError('Password must be between 6 and 128 characters.');
        return;
      }
    }

    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(normalizedUsername, password)
          : await api.register(name.trim(), normalizedUsername, password);
      onAuthenticated(res.token, res.warden);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-brand-surface px-4 py-6">
      <div className="mx-auto max-w-md space-y-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-brand-ink">{t('appName')}</h1>
          <button
            type="button"
            onClick={onToggleLang}
            aria-label={t('langSwitchLabel')}
            className="min-h-[48px] rounded-tile border-2 border-brand-outline bg-brand-card px-4 text-base font-bold text-brand-ink"
          >
            {t('langSwitch')}
          </button>
        </div>

        <div className="rounded-card border-2 border-brand-outline bg-brand-card p-6 shadow-sm">
          <h2 className="text-3xl font-bold text-brand-ink">
            {mode === 'login' ? t('signInTitle') : t('registerWarden')}
          </h2>
          <p className="mt-1 text-base text-brand-muted">{t('signInSubtitle')}</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            {mode === 'register' && (
              <div>
                <label htmlFor="warden-name" className="mb-1.5 block text-lg font-bold text-brand-ink">
                  {t('fullName')}
                </label>
                <input
                  id="warden-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-lg text-brand-ink"
                  autoComplete="name"
                />
              </div>
            )}

            <div>
              <label htmlFor="warden-username" className="mb-1.5 block text-lg font-bold text-brand-ink">
                {t('username')}
              </label>
              <input
                id="warden-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-lg text-brand-ink"
                autoComplete="username"
              />
            </div>

            <div>
              <label htmlFor="warden-password" className="mb-1.5 block text-lg font-bold text-brand-ink">
                {t('password')}
              </label>
              <input
                id="warden-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-lg text-brand-ink"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="min-h-[68px] w-full rounded-card bg-brand-black px-6 text-xl font-bold text-white disabled:opacity-60"
            >
              {mode === 'login' ? t('signIn') : t('registerWarden')}
            </button>
          </form>

          {mode === 'login' && showDemoHint && (
            <p className="mt-4 rounded-tile bg-brand-surface p-3 text-base text-brand-muted">
              {t('demoCredentials')}
            </p>
          )}

          <div className="mt-5 border-t border-brand-border pt-4">
            <button
              type="button"
              onClick={() => {
                setError(null);
                if (mode === 'login') {
                  setMode('register');
                  setUsername('');
                  setPassword('');
                } else {
                  setMode('login');
                }
              }}
              className="min-h-[48px] w-full rounded-tile border-2 border-brand-outline bg-brand-surface px-4 text-base font-bold text-brand-ink"
            >
              {mode === 'login' ? t('createWarden') : t('backToSignIn')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
