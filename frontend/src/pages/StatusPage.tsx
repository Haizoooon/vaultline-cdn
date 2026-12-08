import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CheckCircle2, ExternalLink, ShieldCheck, Clock, Server } from 'lucide-react';
import { api } from '../lib/api';
import { formatDateTime, formatDuration } from '../lib/format';
import { BrandMark } from '../components/Brand';
import { LanguageSwitcher } from '../components/LanguageSwitcher';

export function StatusPage() {
  const { t } = useTranslation();
  const status = useQuery({
    queryKey: ['public-status'],
    queryFn: api.status,
    refetchInterval: 60_000,
    retry: 1,
  });

  const data = status.data;
  const operational = data?.status === 'operational';

  return (
    <div className="status-page">
      <header className="status-header">
        <div className="row" style={{ gap: 10 }}>
          <BrandMark size={30} />
          <div>
            <div className="brand-name" style={{ color: 'var(--ink)' }}>{t('Vaultline CDN')}</div>
            <div className="brand-sub" style={{ color: 'var(--muted)' }}>{t('Origin Console')}</div>
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <LanguageSwitcher />
          {data?.sourceUrl && (
            <a className="btn btn-sm" href={data.sourceUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> {t('Source code')}
            </a>
          )}
        </div>
      </header>

      <main className="status-main">
        <div className="status-hero">
          <div className={`status-badge ${operational ? '' : 'offline'}`}>
            <span className="status-dot" style={{ background: operational ? 'var(--success)' : 'var(--danger)' }} />
            {status.isLoading ? t('Checking status…') : operational ? t('All systems operational') : t('Status unavailable')}
          </div>
          <h1>{t('Service status')}</h1>
          <p>{t('Live health information from this Vaultline CDN origin.')}</p>
        </div>

        {status.isError && (
          <div className="panel status-error">
            <ShieldCheck />
            <div>
              <strong>{t('Status could not be loaded')}</strong>
              <p className="muted small">{status.error instanceof Error ? status.error.message : t('Please try again shortly.')}</p>
            </div>
          </div>
        )}

        {data && (
          <>
            <section className="panel status-grid">
              <div className="status-item">
                <span className="status-item-icon"><Server /></span>
                <div>
                  <div className="status-item-label">{t('API')}</div>
                  <div className="status-item-value">{data.apiEnabled ? t('Operational') : t('Disabled')}</div>
                </div>
              </div>
              <div className="status-item">
                <span className="status-item-icon"><ShieldCheck /></span>
                <div>
                  <div className="status-item-label">{t('TLS')}</div>
                  <div className="status-item-value">{data.tlsMode === 'custom' ? t('Custom certificate') : t('Self-signed certificate')}</div>
                </div>
              </div>
              <div className="status-item">
                <span className="status-item-icon"><Clock /></span>
                <div>
                  <div className="status-item-label">{t('Uptime')}</div>
                  <div className="status-item-value">{formatDuration(data.uptimeSeconds)}</div>
                </div>
              </div>
              <div className="status-item">
                <span className="status-item-icon"><CheckCircle2 /></span>
                <div>
                  <div className="status-item-label">{t('Version')}</div>
                  <div className="status-item-value mono">{data.version}</div>
                </div>
              </div>
            </section>

            <section className="panel status-details">
              <div className="info-row">
                <span className="k">{t('CDN domain')}</span>
                <span className="v mono">{data.cdnDomain}</span>
              </div>
              <div className="info-row">
                <span className="k">{t('Public base URL')}</span>
                <span className="v mono">{data.publicBaseUrl}</span>
              </div>
              <div className="info-row">
                <span className="k">{t('Last checked')}</span>
                <span className="v">{formatDateTime(data.timestamp)}</span>
              </div>
              <div className="info-row">
                <span className="k">{t('Started')}</span>
                <span className="v">{formatDateTime(data.startedAt)}</span>
              </div>
            </section>
          </>
        )}

        <div className="status-actions">
          <a className="btn btn-primary" href="/">
            {t('Open dashboard')} <ArrowRight />
          </a>
          <span className="tiny muted">{t('This page requires no authentication and shows only non-sensitive instance metadata.')}</span>
        </div>
      </main>

      <footer className="status-footer">
        <span>{t('Vaultline CDN')} · {t('Origin Console')}</span>
        <span className="mono">{data?.version ?? '1.1.0'}</span>
      </footer>
    </div>
  );
}
