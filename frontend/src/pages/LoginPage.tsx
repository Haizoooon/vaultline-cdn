import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { BrandMark } from '../components/Brand';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { ErrorBox, Spinner } from '../components/ui';

export function LoginPage() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data: site } = useQuery({ queryKey: ['site'], queryFn: api.site, staleTime: 5 * 60_000 });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email.trim(), password);
      const redirect = params.get('redirect');
      navigate(redirect && redirect.startsWith('/') ? redirect : '/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Sign-in failed.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login">
      <section className="login-art">
        <div className="login-art-inner">
          <div className="login-brand">
            <BrandMark size={32} />
            <span>{site?.siteName ?? 'Vaultline CDN'}</span>
          </div>
          <h1>
            {t('Your own')}
            <br />
            <em>{t('edge origin')}</em> {t('for every file.')}
          </h1>
          <p>
            {t(
              'A CDN origin with clear control: store versioned files, set cache rules and measure bandwidth — without third-party infrastructure.',
            )}
          </p>
          <div className="login-points">
            <div className="login-point">
              <span>01</span>
              <div>{t('Unlimited folder structure, signed URLs and granular per-file cache TTLs.')}</div>
            </div>
            <div className="login-point">
              <span>02</span>
              <div>{t('HTTP/3, Brotli, ETag and range requests straight from the origin — no extra service.')}</div>
            </div>
            <div className="login-point">
              <span>03</span>
              <div>{t('Real access statistics from your access logs, no estimated numbers.')}</div>
            </div>
          </div>
        </div>
        <div className="login-art-footer">
          {site?.cdnDomain ?? 'cdn.example.com'} · {site?.version ?? '1.1.0'}
        </div>
        <div className="login-orbit" aria-hidden />
      </section>

      <section className="login-form-wrap" style={{ position: 'relative' }}>
        <div style={{ position: 'absolute', top: 14, right: 16 }}>
          <LanguageSwitcher compact />
        </div>
        <form className="login-form" onSubmit={submit}>
          <h2>{t('Welcome back')}</h2>
          <p>{t('Sign in to manage your origin.')}</p>

          {error && <ErrorBox message={error} />}

          <div className="field" style={{ marginTop: error ? 16 : 0 }}>
            <label className="label" htmlFor="email">
              {t('Email')}
            </label>
            <div className="input-icon">
              <Mail />
              <input
                id="email"
                className="input"
                type="email"
                autoComplete="username"
                placeholder="admin@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoFocus
              />
            </div>
          </div>

          <div className="field">
            <label className="label" htmlFor="password">
              {t('Password')}
            </label>
            <div className="password-wrap">
              <div className="input-icon">
                <LockKeyhole />
                <input
                  id="password"
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••••"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </div>
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? t('Hide password') : t('Show password')}
              >
                {showPassword ? <EyeOff /> : <Eye />}
              </button>
            </div>
          </div>

          <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={loading} style={{ marginTop: 22 }}>
            {loading ? <Spinner size={15} /> : null}
            {loading ? t('Signing in…') : t('Sign in')}
          </button>

          <div className="login-foot">
            <span>{t('Session secured with CSRF and HttpOnly cookies.')}</span>
            <span className="mono" style={{ fontSize: 10.5, opacity: 0.7 }}>
              {site?.tlsMode === 'custom' ? t('TLS active') : t('Self-signed TLS')}
            </span>
          </div>
        </form>
      </section>
    </div>
  );
}
