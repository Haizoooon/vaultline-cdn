import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  Database,
  Globe2,
  Info,
  KeyRound,
  Lock,
  Plus,
  Save,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { formatBytes, formatDuration, formatTtl } from '../lib/format';
import { useToast } from '../lib/toast';
import type { Settings, SettingsMeta } from '../lib/types';
import { Button, ErrorBox, PageHeader, Spinner, Toggle } from '../components/ui';

type Group = keyof Settings;

const TABS: Array<{ id: Group | 'system'; label: string; icon: typeof Globe2 }> = [
  { id: 'general', label: 'General', icon: Globe2 },
  { id: 'storage', label: 'Storage & Uploads', icon: Database },
  { id: 'cdn', label: 'CDN & Cache', icon: Server },
  { id: 'api', label: 'API & Limits', icon: KeyRound },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'system', label: 'System & TLS', icon: Lock },
];

export function SettingsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Group | 'system'>('general');
  const [draft, setDraft] = useState<Settings | null>(null);
  const [baseline, setBaseline] = useState<Settings | null>(null);
  const [savingGroup, setSavingGroup] = useState<Group | null>(null);

  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings });

  useEffect(() => {
    if (settings.data) {
      setDraft(structuredClone(settings.data.settings));
      setBaseline(structuredClone(settings.data.settings));
    }
  }, [settings.data]);

  const meta: SettingsMeta | undefined = settings.data?.meta;

  const update = <K extends Group>(group: K, patch: Partial<Settings[K]>) => {
    setDraft((current) => (current ? { ...current, [group]: { ...current[group], ...patch } } : current));
  };

  const dirty = useMemo(() => {
    if (!draft || !baseline) return new Set<Group>();
    return new Set((Object.keys(draft) as Group[]).filter((group) => JSON.stringify(draft[group]) !== JSON.stringify(baseline[group])));
  }, [draft, baseline]);

  const save = async (group: Group) => {
    if (!draft) return;
    setSavingGroup(group);
    try {
      const result = await api.saveSettings({ [group]: draft[group] });
      setBaseline((current) => (current ? { ...current, [group]: result.settings[group] } : current));
      setDraft((current) => (current ? { ...current, [group]: result.settings[group] } : current));
      void queryClient.invalidateQueries({ queryKey: ['site'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      toast.success(t('Settings saved'), t('The CDN origin was reconfigured.'));
    } catch (error) {
      toast.error(t('Saving failed'), error instanceof Error ? error.message : undefined);
    } finally {
      setSavingGroup(null);
    }
  };

  if (settings.isLoading || !draft) {
    return <div className="center" style={{ height: 400 }}><Spinner size={24} /></div>;
  }
  if (settings.isError) {
    return <ErrorBox message={settings.error instanceof Error ? settings.error.message : t('Settings could not be loaded.')} />;
  }

  return (
    <div className="page-fade">
      <PageHeader
        title={t('Settings')}
        subtitle={t('Global rules for uploads, cache, access, and the API. Changes apply to the origin without a restart.')}
      />

      <div className="settings-layout">
        <nav className="settings-nav">
          {TABS.map((entry) => {
            const Icon = entry.icon;
            const isDirty = entry.id !== 'system' && dirty.has(entry.id);
            return (
              <button key={entry.id} className={tab === entry.id ? 'active' : ''} onClick={() => setTab(entry.id)}>
                <span className="row" style={{ gap: 8 }}>
                  <Icon size={14} strokeWidth={1.8} style={{ opacity: 0.7 }} />
                  {t(entry.label)}
                  {isDirty && <span className="dirty-dot" style={{ marginLeft: 'auto' }} />}
                </span>
              </button>
            );
          })}
        </nav>

        <div>
          {tab === 'general' && (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">{t('General')}</div>
                  <div className="panel-sub">{t('Name and public domain of the CDN')}</div>
                </div>
              </div>
              <div className="panel-body">
                <div className="field">
                  <label className="label">{t('Installation name')}</label>
                  <input className="input" value={draft.general.siteName} onChange={(event) => update('general', { siteName: event.target.value })} maxLength={60} />
                  <span className="hint">{t('Appears in the dashboard, login, and error pages.')}</span>
                </div>
                <div className="field">
                  <label className="label">{t('CDN domain')}</label>
                  <input className="input mono" value={draft.general.cdnDomain} onChange={(event) => update('general', { cdnDomain: event.target.value })} placeholder="cdn.example.com" />
                  <span className="hint">{t('Hostname without a scheme. Used for generated URLs and the nginx server name.')}</span>
                </div>
                <div className="field">
                  <label className="label">{t('Public base URL (optional)')}</label>
                  <input className="input mono" value={draft.general.publicBaseUrl} onChange={(event) => update('general', { publicBaseUrl: event.target.value })} placeholder="https://cdn.example.com" />
                  <span className="hint">{t('Overrides the domain, e.g. when a reverse proxy terminates TLS or a different port is used.')}</span>
                </div>
                <div className="notice">
                  <Info />
                  <span>
                    {t('The server name becomes active after a reload. Certificates are generated for')} <code>CDN_DOMAIN</code>{' '}
                    {t('from the')} <code>.env</code> {t('when the CDN container starts. For custom certificates, see “System & TLS”.')}
                  </span>
                </div>
              </div>
              <div className="panel-foot" style={{ justifyContent: 'flex-end' }}>
                <SaveButton dirty={dirty.has('general')} loading={savingGroup === 'general'} onClick={() => void save('general')} />
              </div>
            </section>
          )}

          {tab === 'storage' && (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">{t('Storage & Uploads')}</div>
                  <div className="panel-sub">{t('Limits, file types, and image processing')}</div>
                </div>
              </div>
              <div className="panel-body">
                <div className="field-row">
                  <div className="field">
                    <label className="label">{t('Max. file size (MB)')}</label>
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
                  <label className="label">{t('Global storage limit (GB)')}</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    placeholder={t('No limit')}
                    value={draft.storage.globalQuotaBytes === null ? '' : draft.storage.globalQuotaBytes / 1024 ** 3}
                    onChange={(event) =>
                      update('storage', {
                        globalQuotaBytes: event.target.value === '' ? null : Math.max(0, Math.round(Number(event.target.value) * 1024 ** 3)),
                      })
                    }
                  />
                  <span className="hint">{t('Applies to the entire CDN across all users. Empty = unlimited (disk is the limit).')}</span>
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Private by default')}</div>
                    <div className="hint">{t('New uploads only receive signed URLs instead of public access.')}</div>
                  </div>
                  <Toggle checked={draft.storage.defaultPrivate} onChange={(value) => update('storage', { defaultPrivate: value })} />
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Generate thumbnails')}</div>
                    <div className="hint">{t('WebP thumbnails for images in the dashboard (max. 480 px).')}</div>
                  </div>
                  <Toggle checked={draft.storage.generateThumbnails} onChange={(value) => update('storage', { generateThumbnails: value })} />
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Generate AVIF/WebP variants')}</div>
                    <div className="hint">{t('Automatically create modern formats on upload when they are smaller than the original.')}</div>
                  </div>
                  <Toggle checked={draft.storage.imageOptimization} onChange={(value) => update('storage', { imageOptimization: value })} />
                </div>

                <div className="settings-section">
                  <div className="settings-section-title">{t('Allowed file types')}</div>
                  <ChipEditor
                    values={draft.storage.allowedExtensions.map((value) => `.${value}`)}
                    placeholder={t('e.g. .pdf')}
                    onChange={(values) =>
                      update('storage', {
                        allowedExtensions: values.map((value) => value.replace(/^\./, '').toLowerCase()).filter(Boolean),
                      })
                    }
                    normalize={(value) => value.replace(/^\./, '').toLowerCase()}
                  />
                  <div className="hint" style={{ marginTop: 8 }}>
                    {t(
                      'Extensions without a dot. The actual file signature is also checked to reject disguised content. Currently {{count}} types allowed.',
                      { count: draft.storage.allowedExtensions.length },
                    )}
                  </div>
                </div>
              </div>
              <div className="panel-foot" style={{ justifyContent: 'flex-end' }}>
                <SaveButton dirty={dirty.has('storage')} loading={savingGroup === 'storage'} onClick={() => void save('storage')} />
              </div>
            </section>
          )}

          {tab === 'cdn' && (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">{t('CDN & Cache')}</div>
                  <div className="panel-sub">{t('Cache-Control, CORS, hotlink protection, and signed URLs')}</div>
                </div>
              </div>
              <div className="panel-body">
                <div className="field-row">
                  <div className="field">
                    <label className="label">{t('Cache TTL (seconds)')}</label>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={31536000}
                      value={draft.cdn.cacheTtl}
                      onChange={(event) => update('cdn', { cacheTtl: Math.max(0, Number(event.target.value) || 0) })}
                    />
                    <span className="hint">
                      {t('{{ttl}} · applies to files without their own TTL.', { ttl: formatTtl(draft.cdn.cacheTtl) })}
                    </span>
                  </div>
                  <div className="field">
                    <label className="label">{t('Cache mode')}</label>
                    <select className="select" value={draft.cdn.cacheMode} onChange={(event) => update('cdn', { cacheMode: event.target.value as 'public' | 'no-store' })}>
                      <option value="public">{t('Public – browsers/CDN may cache')}</option>
                      <option value="no-store">{t('No-store – no caching')}</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label className="label">{t('Signed URL validity (seconds)')}</label>
                  <input
                    className="input"
                    type="number"
                    min={60}
                    value={draft.cdn.signedUrlTtl}
                    onChange={(event) => update('cdn', { signedUrlTtl: Math.max(60, Number(event.target.value) || 60) })}
                  />
                  <span className="hint">
                    {formatTtl(draft.cdn.signedUrlTtl)} {t('– private files get a URL with')} <code>exp</code>/<code>sig</code>{' '}
                    {t('parameters when copied.')}
                  </span>
                </div>

                <div className="settings-section">
                  <div className="settings-section-title">{t('CORS')}</div>
                  <div className="field">
                    <label className="label">{t('Allowed origins')}</label>
                    <select className="select" value={draft.cdn.corsMode} onChange={(event) => update('cdn', { corsMode: event.target.value as 'off' | 'any' | 'list' })}>
                      <option value="off">{t('Disabled')}</option>
                      <option value="any">{t('All origins (*)')}</option>
                      <option value="list">{t('Only selected origins')}</option>
                    </select>
                  </div>
                  {draft.cdn.corsMode === 'list' && (
                    <div style={{ marginTop: 12 }}>
                      <ChipEditor
                        values={draft.cdn.corsOrigins}
                        placeholder="https://app.example.com"
                        onChange={(values) => update('cdn', { corsOrigins: values })}
                        validate={(value) => /^https?:\/\/[^\s]+$/.test(value) || t('Origin must start with http(s)://.')}
                      />
                    </div>
                  )}
                  <span className="hint" style={{ display: 'block', marginTop: 8 }}>
                    {t('Controls')} <code>Access-Control-Allow-Origin</code> {t('for all CDN responses, including preflight.')}
                  </span>
                </div>

                <div className="settings-section">
                  <div className="settings-section-title">{t('Hotlink protection')}</div>
                  <div className="switch-row" style={{ paddingTop: 0 }}>
                    <div>
                      <div className="label">{t('Enable referer check')}</div>
                      <div className="hint">{t('Blocks embedded access from domains that are not allowlisted.')}</div>
                    </div>
                    <Toggle checked={draft.cdn.hotlinkProtection} onChange={(value) => update('cdn', { hotlinkProtection: value })} />
                  </div>
                  {draft.cdn.hotlinkProtection && (
                    <>
                      <div className="switch-row">
                        <div>
                          <div className="label">{t('Allow requests without a referer')}</div>
                          <div className="hint">{t('Direct visits, apps, and search engines often send no referer.')}</div>
                        </div>
                        <Toggle checked={draft.cdn.hotlinkAllowEmptyReferer} onChange={(value) => update('cdn', { hotlinkAllowEmptyReferer: value })} />
                      </div>
                      <div className="field" style={{ marginTop: 14 }}>
                        <label className="label">{t('Allowed hosts')}</label>
                        <ChipEditor
                          values={draft.cdn.hotlinkAllowlist}
                          placeholder="mydomain.com"
                          onChange={(values) => update('cdn', { hotlinkAllowlist: values.map((value) => value.toLowerCase()) })}
                          validate={(value) => /^[a-z0-9.-]+(?::\d{2,5})?$/.test(value) || t('Enter a hostname without a scheme.')}
                        />
                        <span className="hint">{t('Without a scheme. The configured CDN domain is always allowed.')}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>
              <div className="panel-foot" style={{ justifyContent: 'flex-end' }}>
                <SaveButton dirty={dirty.has('cdn')} loading={savingGroup === 'cdn'} onClick={() => void save('cdn')} />
              </div>
            </section>
          )}

          {tab === 'api' && (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">{t('API & Rate Limits')}</div>
                  <div className="panel-sub">{t('Control of the public REST API')}</div>
                </div>
              </div>
              <div className="panel-body">
                <div className="switch-row" style={{ paddingTop: 0 }}>
                  <div>
                    <div className="label">{t('API enabled')}</div>
                    <div className="hint">{t('Disabling blocks all requests with an API key; dashboard sessions stay active.')}</div>
                  </div>
                  <Toggle checked={draft.api.enabled} onChange={(value) => update('api', { enabled: value })} />
                </div>
                <div className="field-row">
                  <div className="field">
                    <label className="label">{t('Default rate limit (per minute)')}</label>
                    <input
                      className="input"
                      type="number"
                      min={10}
                      value={draft.api.defaultRateLimit}
                      onChange={(event) => update('api', { defaultRateLimit: Math.max(10, Number(event.target.value) || 10) })}
                    />
                    <span className="hint">{t('Applies per API key unless the key has its own limit.')}</span>
                  </div>
                  <div className="field">
                    <label className="label">{t('Upload rate limit (per minute)')}</label>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={draft.api.uploadRateLimit}
                      onChange={(event) => update('api', { uploadRateLimit: Math.max(1, Number(event.target.value) || 1) })}
                    />
                    <span className="hint">{t('Extra limit for')} <code>POST /files</code> {t('per API key.')}</span>
                  </div>
                </div>
                <div className="notice">
                  <Info />
                  <span>
                    {t('Rate limits are counted via Redis (if available) or in process memory and respond with a')} <code>429</code>{' '}
                    {t('status and a')} <code>Retry-After</code> {t('header.')}
                  </span>
                </div>
              </div>
              <div className="panel-foot" style={{ justifyContent: 'flex-end' }}>
                <SaveButton dirty={dirty.has('api')} loading={savingGroup === 'api'} onClick={() => void save('api')} />
              </div>
            </section>
          )}

          {tab === 'security' && (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">{t('Security')}</div>
                  <div className="panel-sub">{t('Sessions, login protection, and access to public files')}</div>
                </div>
              </div>
              <div className="panel-body">
                <div className="field-row">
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
                    <span className="hint">
                      {t('{{duration}} · applies to new logins.', { duration: formatDuration(draft.security.sessionHours * 3600) })}
                    </span>
                  </div>
                  <div className="field">
                    <label className="label">{t('Login attempts per 5 minutes')}</label>
                    <input
                      className="input"
                      type="number"
                      min={3}
                      max={100}
                      value={draft.security.loginRateLimit}
                      onChange={(event) => update('security', { loginRateLimit: Math.max(3, Math.min(100, Number(event.target.value) || 3)) })}
                    />
                    <span className="hint">{t('Per IP address; protects against brute force.')}</span>
                  </div>
                </div>
                <div className="switch-row">
                  <div>
                    <div className="label">{t('Require auth for public files too')}</div>
                    <div className="hint">
                      {t('Enforces a session, API key, or signed URL for all objects — useful for internal CDNs.')}
                    </div>
                  </div>
                  <Toggle checked={draft.security.publicFilesRequireAuth} onChange={(value) => update('security', { publicFilesRequireAuth: value })} />
                </div>
                <div className="notice" style={{ background: 'var(--amber-soft)', borderColor: 'transparent', color: 'var(--amber)' }}>
                  <AlertTriangle />
                  <span>
                    {t('APP_SECRET, the database password, and admin bootstrap belong exclusively in the')} <code>.env</code>{' '}
                    {t('file. Changing APP_SECRET invalidates all signed URLs and API key hashes.')}
                  </span>
                </div>
              </div>
              <div className="panel-foot" style={{ justifyContent: 'flex-end' }}>
                <SaveButton dirty={dirty.has('security')} loading={savingGroup === 'security'} onClick={() => void save('security')} />
              </div>
            </section>
          )}

          {tab === 'system' && meta && (
            <div className="col" style={{ gap: 14 }}>
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <div className="panel-title">{t('System')}</div>
                    <div className="panel-sub">{t('Runtime and installed CDN features')}</div>
                  </div>
                  <span className="status-pill"><Check size={11} /> {t('online')}</span>
                </div>
                <div className="panel-body">
                  <div className="info-row"><span className="k">{t('Version')}</span><span className="v mono">{meta.version}</span></div>
                  <div className="info-row"><span className="k">Node.js</span><span className="v mono">{meta.nodeVersion}</span></div>
                  <div className="info-row"><span className="k">{t('Uptime')}</span><span className="v">{formatDuration(meta.uptimeSeconds)}</span></div>
                  <div className="info-row"><span className="k">{t('Storage root')}</span><span className="v mono">{meta.storageRoot}</span></div>
                  <div className="info-row"><span className="k">CDN_DOMAIN (.env)</span><span className="v mono">{meta.cdnDomainEnv}</span></div>
                  <div className="info-row">
                    <span className="k">{t('Secure cookies')}</span>
                    <span className="v">{meta.cookieSecure ? t('Yes (COOKIE_SECURE=true)') : t('No – set to true for HTTPS')}</span>
                  </div>
                </div>
              </section>

              <section className="panel">
                <div className="panel-head">
                  <div>
                    <div className="panel-title">{t('CDN features')}</div>
                    <div className="panel-sub">{t('Active in the origin container')}</div>
                  </div>
                </div>
                <div className="panel-body">
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 8 }}>
                    {Object.entries(meta.features).map(([feature, enabled]) => (
                      <div key={feature} className="row" style={{ gap: 7, fontSize: 12.5, padding: '7px 9px', border: '1px solid var(--line)', borderRadius: 8 }}>
                        <Check size={13} style={{ color: enabled ? 'var(--success)' : 'var(--muted)' }} />
                        <span style={{ textTransform: 'capitalize' }}>{feature.replace(/([A-Z])/g, ' $1')}</span>
                      </div>
                    ))}
                  </div>
                  <div className="hint" style={{ marginTop: 12 }}>
                    {t('HTTP/2 and HTTP/3 are served in parallel. nginx handles Brotli, Gzip, range requests, ETag, and Last-Modified.')}
                  </div>
                </div>
              </section>

              <section className="panel">
                <div className="panel-head">
                  <div>
                    <div className="panel-title">SSL / TLS</div>
                    <div className="panel-sub">{t('Certificate and termination')}</div>
                  </div>
                  <span className={`status-pill ${meta.tls.mode === 'custom' ? '' : 'off'}`}>
                    {meta.tls.mode === 'custom' ? t('Custom certificate') : t('Self-signed')}
                  </span>
                </div>
                <div className="panel-body">
                  <div className="info-row"><span className="k">{t('Mode')}</span><span className="v">{meta.tls.mode}</span></div>
                  <div className="info-row"><span className="k">{t('Certificate')}</span><span className="v mono">{meta.tls.certificatePath}</span></div>
                  <div className="info-row"><span className="k">{t('Private key')}</span><span className="v mono">{meta.tls.keyPath}</span></div>
                  <div className="notice">
                    <Info />
                    <span>
                      {t("For Let's Encrypt, a reverse proxy (Caddy/Traefik/nginx) with TLS termination on port 443 is recommended. Alternatively, place certificates in the")}{' '}
                      <code>cdn_data/certs</code> {t('volume and restart the CDN container.')}
                    </span>
                  </div>
                </div>
              </section>

              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button className="btn-sm" onClick={() => navigate('/setup')}>{t('Open setup wizard')}</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SaveButton({ dirty, loading, onClick }: { dirty: boolean; loading: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="row" style={{ gap: 10 }}>
      {dirty && <span className="tiny muted">{t('Unsaved changes')}</span>}
      <Button className="btn-primary" onClick={onClick} loading={loading} disabled={!dirty}>
        <Save /> {t('Save')}
      </Button>
    </div>
  );
}

function ChipEditor({
  values,
  onChange,
  placeholder,
  validate,
  normalize,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  validate?: (value: string) => true | string;
  normalize?: (value: string) => string;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = (raw: string) => {
    const chunks = raw
      .split(/[,\s]+/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (chunks.length === 0) return;
    const next = [...values];
    for (const chunk of chunks) {
      const value = normalize ? normalize(chunk) : chunk;
      if (!value) continue;
      if (validate) {
        const result = validate(value);
        if (result !== true) {
          setError(result);
          return;
        }
      }
      if (!next.includes(value)) next.push(value);
    }
    setError(null);
    onChange(next);
    setInput('');
  };

  return (
    <div>
      <div className="row" style={{ gap: 6 }}>
        <input
          className={`input ${error ? 'input-error' : ''}`}
          value={input}
          placeholder={placeholder}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault();
              add(input);
            }
          }}
        />
        <Button onClick={() => add(input)} disabled={!input.trim()}><Plus /></Button>
      </div>
      {error && <div className="field-error" style={{ marginTop: 4 }}>{error}</div>}
      {values.length > 0 && (
        <div className="chip-list" style={{ maxHeight: 140, overflowY: 'auto' }}>
          {values.map((value) => (
            <span className="chip" key={value}>
              {value}
              <button onClick={() => onChange(values.filter((entry) => entry !== value))} aria-label={t('Remove {{value}}', { value })}>
                <X />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
