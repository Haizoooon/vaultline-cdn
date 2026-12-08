import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, ExternalLink, Globe2, HardDrive, Lock, Rocket, Server, X } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';
import { formatBytes, formatTtl } from '../lib/format';
import type { Settings } from '../lib/types';
import { BrandMark } from '../components/Brand';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { Button, EmptyState, ErrorBox, Spinner, Toggle } from '../components/ui';

const STEP_ICONS = [Rocket, HardDrive, Server, Lock, CheckCircle2] as const;

export function SetupPage() {
  const { t } = useTranslation();
  const { isAdmin, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const site = useQuery({ queryKey: ['site'], queryFn: api.site, staleTime: 60_000 });
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [skipping, setSkipping] = useState(false);

  useEffect(() => {
    if (settings.data && !draft) setDraft(structuredClone(settings.data.settings));
  }, [settings.data, draft]);

  const steps = useMemo(
    () => [
      { key: 'welcome', label: t('Welcome'), icon: STEP_ICONS[0] },
      { key: 'storage', label: t('Storage'), icon: STEP_ICONS[1] },
      { key: 'cdn', label: t('Delivery'), icon: STEP_ICONS[2] },
      { key: 'security', label: t('Security'), icon: STEP_ICONS[3] },
      { key: 'done', label: t('Finish'), icon: STEP_ICONS[4] },
    ],
    [t],
  );

  if (!isAdmin) {
    return <EmptyState icon={<Lock />} title={t('No permission')} description={t('Only administrators can run the setup wizard.')} />;
  }

  if (settings.isLoading || !draft) {
    return (
      <div className="center" style={{ minHeight: '100vh' }}>
        <Spinner size={24} />
      </div>
    );
  }

  if (settings.isError) {
    return (
      <div className="center" style={{ minHeight: '100vh', padding: 24 }}>
        <ErrorBox message={settings.error instanceof Error ? settings.error.message : t('Settings could not be loaded.')} />
      </div>
    );
  }

  const update = <K extends keyof Settings>(group: K, patch: Partial<Settings[K]>) => {
    setDraft((current) => (current ? { ...current, [group]: { ...current[group], ...patch } } : current));
  };

  const finish = async (skip = false) => {
    setError(null);
    if (!skip && !draft.general.cdnDomain.trim()) {
      setError(t('Please enter a CDN domain.'));
      setStep(0);
      return;
    }
    if (skip) setSkipping(true);
    else setSaving(true);
    try {
      const base = skip ? settings.data!.settings : draft;
      await api.saveSettings({
        ...(skip
          ? {}
          : {
              storage: draft.storage,
              cdn: draft.cdn,
              api: draft.api,
              security: draft.security,
            }),
        general: { ...base.general, setupCompleted: true },
      });
      queryClient.setQueryData(['site'], (current: unknown) =>
        current && typeof current === 'object' ? { ...(current as Record<string, unknown>), setupCompleted: true } : current,
      );
      await queryClient.refetchQueries({ queryKey: ['site'] });
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      toast.success(t('Setup complete'), t('Your CDN is ready.'));
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Setup could not be completed.'));
    } finally {
      setSaving(false);
      setSkipping(false);
    }
  };

  const StepIcon = steps[step].icon;
  const progress = ((step + 1) / steps.length) * 100;

  return (
    <div className="wizard-page">
      <header className="wizard-header">
        <div className="row" style={{ gap: 10 }}>
          <BrandMark size={30} />
          <div>
            <div className="brand-name" style={{ color: 'var(--ink)' }}>{site.data?.siteName ?? 'Vaultline CDN'}</div>
            <div className="brand-sub" style={{ color: 'var(--muted)' }}>{t('Setup wizard')}</div>
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <LanguageSwitcher />
          <button className="icon-btn" onClick={() => void finish(true)} aria-label={t('Skip setup')} title={t('Skip setup')} disabled={skipping}>
            <X />
          </button>
        </div>
      </header>

      <main className="wizard-main">
        <section className="panel wizard-card">
          <div className="wizard-progress">
            <div className="wizard-progress-bar"><span style={{ width: `${progress}%` }} /></div>
            <div className="wizard-steps">
              {steps.map((entry, index) => {
                const Icon = entry.icon;
                return (
                  <button
                    key={entry.key}
                    className={`wizard-step ${index === step ? 'active' : ''} ${index < step ? 'done' : ''}`}
                    onClick={() => index < step && setStep(index)}
                    disabled={index > step}
                  >
                    <span className="wizard-step-icon"><Icon size={13} /></span>
                    <span>{entry.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="wizard-body">
            <div className="wizard-title-row">
              <span className="stat-icon"><StepIcon /></span>
              <div>
                <h1 className="wizard-title">
                  {step === 0 && t('Welcome to Vaultline CDN')}
                  {step === 1 && t('Storage & uploads')}
                  {step === 2 && t('Delivery & cache')}
                  {step === 3 && t('Security & API')}
                  {step === 4 && t('Ready to go')}
                </h1>
                <p className="wizard-subtitle">
                  {step === 0 && t('Two minutes to configure your own CDN origin. You can change every value later in Settings.')}
                  {step === 1 && t('Choose limits for files, users and disk usage.')}
                  {step === 2 && t('Control how clients cache your assets around the world.')}
                  {step === 3 && t('Protect the origin and decide how applications access your API.')}
                  {step === 4 && t('Review your configuration and finish the setup.')}
                </p>
              </div>
            </div>

            {error && <ErrorBox message={error} />}

            {step === 0 && (
              <div className="wizard-form">
                <div className="field">
                  <label className="label">{t('Instance name')}</label>
                  <input className="input" value={draft.general.siteName} maxLength={60} onChange={(event) => update('general', { siteName: event.target.value })} />
                  <span className="hint">{t('Shown in the dashboard, login and error pages.')}</span>
                </div>
                <div className="field">
                  <label className="label">{t('CDN domain')}</label>
                  <div className="input-icon">
                    <Globe2 />
                    <input
                      className="input mono"
                      value={draft.general.cdnDomain}
                      placeholder="cdn.example.com"
                      onChange={(event) => update('general', { cdnDomain: event.target.value })}
                    />
                  </div>
                  <span className="hint">{t('Hostname without scheme. Certificates and generated URLs use this value.')}</span>
                </div>
                <div className="field">
                  <label className="label">{t('Public base URL (optional)')}</label>
                  <input
                    className="input mono"
                    value={draft.general.publicBaseUrl}
                    placeholder="https://cdn.example.com"
                    onChange={(event) => update('general', { publicBaseUrl: event.target.value })}
                  />
                  <span className="hint">{t('Use this when TLS terminates on a reverse proxy or you serve the CDN on another port.')}</span>
                </div>
                <div className="notice">
                  <ExternalLink />
                  <span>
                    {t('After setup, place the origin behind a reverse proxy with a trusted certificate before exposing it to the public internet.')}
                  </span>
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="wizard-form">
                <div className="field-row">
                  <div className="field">
                    <label className="label">{t('Maximum file size (MB)')}</label>
                    <input
                      className="input"
                      type="number"
                      min={0.001}
                      value={Math.round((draft.storage.maxUploadBytes / 1024 ** 2) * 100) / 100}
                      onChange={(event) => update('storage', { maxUploadBytes: Math.max(1024, Math.round(Number(event.target.value) * 1024 ** 2)) })}
                    />
                    <span className="hint">{formatBytes(draft.storage.maxUploadBytes)}</span>
                  </div>
                  <div className="field">
                    <label className="label">{t('Files per upload')}</label>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={50}
                      value={draft.storage.maxFilesPerRequest}
                      onChange={(event) => update('storage', { maxFilesPerRequest: Math.max(1, Math.min(50, Number(event.target.value) || 1)) })}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="label">{t('Global storage limit (GB, optional)')}</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    placeholder={t('No global limit')}
                    value={draft.storage.globalQuotaBytes === null ? '' : draft.storage.globalQuotaBytes / 1024 ** 3}
                    onChange={(event) =>
                      update('storage', {
                        globalQuotaBytes: event.target.value === '' ? null : Math.max(0, Math.round(Number(event.target.value) * 1024 ** 3)),
                      })
                    }
                  />
                  <span className="hint">{t('Applies to all files across users. Leave empty to use the disk capacity.')}</span>
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Private uploads by default')}</div>
                    <div className="hint">{t('New files require signed URLs until you make them public.')}</div>
                  </div>
                  <Toggle checked={draft.storage.defaultPrivate} onChange={(value) => update('storage', { defaultPrivate: value })} />
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Generate image thumbnails')}</div>
                    <div className="hint">{t('Create small WebP previews for the file manager.')}</div>
                  </div>
                  <Toggle checked={draft.storage.generateThumbnails} onChange={(value) => update('storage', { generateThumbnails: value })} />
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Generate AVIF and WebP variants')}</div>
                    <div className="hint">{t('Deliver smaller modern image formats with automatic content negotiation.')}</div>
                  </div>
                  <Toggle checked={draft.storage.imageOptimization} onChange={(value) => update('storage', { imageOptimization: value })} />
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="wizard-form">
                <div className="field-row">
                  <div className="field">
                    <label className="label">{t('Default cache TTL (seconds)')}</label>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={31536000}
                      value={draft.cdn.cacheTtl}
                      onChange={(event) => update('cdn', { cacheTtl: Math.max(0, Number(event.target.value) || 0) })}
                    />
                    <span className="hint">{formatTtl(draft.cdn.cacheTtl)}</span>
                  </div>
                  <div className="field">
                    <label className="label">{t('Cache mode')}</label>
                    <select className="select" value={draft.cdn.cacheMode} onChange={(event) => update('cdn', { cacheMode: event.target.value as 'public' | 'no-store' })}>
                      <option value="public">{t('Public caching')}</option>
                      <option value="no-store">{t('Disable caching')}</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label className="label">{t('Signed URL lifetime (seconds)')}</label>
                  <input
                    className="input"
                    type="number"
                    min={60}
                    value={draft.cdn.signedUrlTtl}
                    onChange={(event) => update('cdn', { signedUrlTtl: Math.max(60, Number(event.target.value) || 60) })}
                  />
                  <span className="hint">{formatTtl(draft.cdn.signedUrlTtl)}</span>
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Hotlink protection')}</div>
                    <div className="hint">{t('Only allow embedded assets from your own and listed domains.')}</div>
                  </div>
                  <Toggle checked={draft.cdn.hotlinkProtection} onChange={(value) => update('cdn', { hotlinkProtection: value })} />
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('CORS enabled')}</div>
                    <div className="hint">{t('Add CORS headers so browser applications can load CDN assets cross-origin.')}</div>
                  </div>
                  <Toggle
                    checked={draft.cdn.corsMode !== 'off'}
                    onChange={(value) => update('cdn', { corsMode: value ? 'any' : 'off' })}
                  />
                </div>
                <div className="notice">
                  <Server />
                  <span>{t('HTTP/2, HTTP/3, Brotli, ETag and range requests are enabled automatically. Advanced cache and hotlink rules are in Settings.')}</span>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="wizard-form">
                <div className="switch-row" style={{ paddingTop: 0 }}>
                  <div>
                    <div className="label">{t('REST API enabled')}</div>
                    <div className="hint">{t('Allows external applications to upload and manage files with API keys.')}</div>
                  </div>
                  <Toggle checked={draft.api.enabled} onChange={(value) => update('api', { enabled: value })} />
                </div>
                <div className="field-row">
                  <div className="field">
                    <label className="label">{t('API rate limit per minute')}</label>
                    <input
                      className="input"
                      type="number"
                      min={10}
                      value={draft.api.defaultRateLimit}
                      onChange={(event) => update('api', { defaultRateLimit: Math.max(10, Number(event.target.value) || 10) })}
                    />
                  </div>
                  <div className="field">
                    <label className="label">{t('Upload rate limit per minute')}</label>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={draft.api.uploadRateLimit}
                      onChange={(event) => update('api', { uploadRateLimit: Math.max(1, Number(event.target.value) || 1) })}
                    />
                  </div>
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Require authentication for all files')}</div>
                    <div className="hint">{t('Even public files need a session, API key or signed URL.')}</div>
                  </div>
                  <Toggle
                    checked={draft.security.publicFilesRequireAuth}
                    onChange={(value) => update('security', { publicFilesRequireAuth: value })}
                  />
                </div>
                <div className="field">
                  <label className="label">{t('Session duration (hours)')}</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={2160}
                    value={draft.security.sessionHours}
                    onChange={(event) => update('security', { sessionHours: Math.max(1, Math.min(2160, Number(event.target.value) || 1)) })}
                  />
                </div>
                <div className="notice">
                  <Lock />
                  <span>
                    {t('Signed in as {{email}}. Change your password after the wizard if you are using the bootstrap credentials.', { email: user?.email ?? '' })}
                  </span>
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="wizard-form">
                <div className="wizard-summary">
                  <div className="wizard-summary-row"><span>{t('Instance')}</span><strong>{draft.general.siteName}</strong></div>
                  <div className="wizard-summary-row"><span>{t('CDN domain')}</span><strong className="mono">{draft.general.cdnDomain}</strong></div>
                  <div className="wizard-summary-row"><span>{t('Maximum upload')}</span><strong>{formatBytes(draft.storage.maxUploadBytes)}</strong></div>
                  <div className="wizard-summary-row"><span>{t('Cache TTL')}</span><strong>{formatTtl(draft.cdn.cacheTtl)}</strong></div>
                  <div className="wizard-summary-row"><span>{t('Default privacy')}</span><strong>{draft.storage.defaultPrivate ? t('Private') : t('Public')}</strong></div>
                  <div className="wizard-summary-row"><span>{t('API')}</span><strong>{draft.api.enabled ? t('Enabled') : t('Disabled')}</strong></div>
                </div>
                <div className="notice">
                  <CheckCircle2 />
                  <span>
                    {t('Finish to save these settings. You can revisit this wizard any time from Settings → System & TLS.')}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="wizard-footer">
            <button className="btn btn-ghost" onClick={() => void finish(true)} disabled={saving || skipping}>
              {skipping ? <Spinner size={14} /> : null}
              {t('Skip for now')}
            </button>
            <div className="row" style={{ gap: 8 }}>
              {step > 0 && (
                <Button onClick={() => setStep(step - 1)} disabled={saving}>
                  <ArrowLeft /> {t('Back')}
                </Button>
              )}
              {step < steps.length - 1 ? (
                <Button className="btn-primary" onClick={() => setStep(step + 1)}>
                  {t('Continue')} <ArrowRight />
                </Button>
              ) : (
                <Button className="btn-primary" onClick={() => void finish(false)} loading={saving}>
                  <Check /> {t('Finish setup')}
                </Button>
              )}
            </div>
          </div>
        </section>
        <div className="wizard-footnote">
          {t('The setup wizard only writes settings you can change later. No data is sent anywhere.')}
        </div>
      </main>
    </div>
  );
}
