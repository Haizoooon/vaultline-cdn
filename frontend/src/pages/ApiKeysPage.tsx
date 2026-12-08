import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, ShieldCheck, Trash2, Pencil, AlertTriangle } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyText, formatDateTime, relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';
import type { ApiKey, Scope } from '../lib/types';
import { Button, ConfirmDialog, CopyButton, EmptyState, ErrorBox, Modal, PageHeader, Spinner, Toggle } from '../components/ui';

const SCOPES: Array<{ value: Scope; label: string; description: string }> = [
  { value: 'files:read', label: 'Read files', description: 'Retrieve metadata, downloads and private files' },
  { value: 'files:write', label: 'Write files', description: 'Upload, rename, move and change settings' },
  { value: 'files:delete', label: 'Delete files', description: 'Permanently remove files' },
  { value: 'folders:write', label: 'Manage folders', description: 'Create, move and delete folders' },
  { value: 'stats:read', label: 'Read statistics', description: 'Retrieve traffic and access data' },
  { value: 'admin', label: 'Administration', description: 'Manage users, settings and all API keys' },
];

export function ApiKeysPage() {
  const { t } = useTranslation();
  const { user, isAdmin } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [createdKey, setCreatedKey] = useState<{ key: string; name: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null);
  const [editTarget, setEditTarget] = useState<ApiKey | null>(null);
  const [all, setAll] = useState(false);

  const keys = useQuery({ queryKey: ['api-keys', all], queryFn: () => api.apiKeys(all) });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['api-keys'] });

  return (
    <div className="page-fade">
      <PageHeader
        title={t("API keys")}
        subtitle={t("Access for applications, CI pipelines and external projects – every key with its own scopes and rate limits.")}
        actions={
          <>
            {isAdmin && (
              <label className="row" style={{ gap: 8, fontSize: 12, color: 'var(--muted)' }}>
                {t("All users")}
                <Toggle checked={all} onChange={setAll} />
              </label>
            )}
            <Button className="btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
              <Plus /> {t("New key")}
            </Button>
          </>
        }
      />

      <div className="notice" style={{ marginBottom: 16 }}>
        <ShieldCheck />
        <span>
          {t("Keys are shown in plaintext only once and stored as an HMAC-SHA-256 hash. Use a separate key per application so you can revoke it individually.")}{' '}
          <a href="/doku" style={{ color: 'var(--accent)' }}>{t("API documentation")}</a>
        </span>
      </div>

      {keys.isLoading ? (
        <div className="center" style={{ height: 280 }}><Spinner size={22} /></div>
      ) : keys.isError ? (
        <ErrorBox message={keys.error instanceof Error ? keys.error.message : t("Keys could not be loaded.")} />
      ) : !keys.data?.keys.length ? (
        <div className="panel">
          <EmptyState
            icon={<KeyRound />}
            title={t("No API keys yet")}
            description={t("Create your first key to upload files via the REST API or retrieve statistics.")}
            action={
              <Button className="btn-primary" onClick={() => setCreateOpen(true)}>
                <Plus /> {t("Create first key")}
              </Button>
            }
          />
        </div>
      ) : (
        <div className="panel">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("Name")}</th>
                  <th className="hide-md">{t("Key")}</th>
                  <th>{t("Scopes")}</th>
                  <th className="hide-md">{t("Last used")}</th>
                  <th>{t("Expires")}</th>
                  <th className="actions">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {keys.data.keys.map((key) => (
                  <tr key={key.id}>
                    <td>
                      <div style={{ fontWeight: 550 }}>{key.name}</div>
                      {all && <div className="tiny muted">{key.userName} · {key.userEmail}</div>}
                      {key.rateLimitPerMin && <div className="tiny muted">{t("{{count}} req/min", { count: key.rateLimitPerMin })}</div>}
                    </td>
                    <td className="hide-md"><code className="tiny muted">{key.maskedKey}</code></td>
                    <td>
                      <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                        {key.scopes.map((scope) => (
                          <span key={scope} className="badge neutral" style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5 }}>{scope}</span>
                        ))}
                      </div>
                    </td>
                    <td className="hide-md">
                      <span className="small">{relativeTime(key.lastUsedAt)}</span>
                      {key.lastUsedAt && <div className="tiny muted">{formatDateTime(key.lastUsedAt)}</div>}
                    </td>
                    <td>
                      {key.revokedAt ? (
                        <span className="badge danger">{t("Revoked")}</span>
                      ) : key.expiresAt ? (
                        <span className={`badge ${new Date(key.expiresAt) < new Date() ? 'danger' : 'neutral'}`}>
                          {formatDateTime(key.expiresAt)}
                        </span>
                      ) : (
                        <span className="tiny muted">{t("Unlimited")}</span>
                      )}
                    </td>
                    <td className="actions">
                      <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                        <button className="icon-btn" title={t("Edit")} onClick={() => setEditTarget(key)} disabled={Boolean(key.revokedAt)}>
                          <Pencil />
                        </button>
                        <button className="icon-btn" title={t("Revoke")} onClick={() => setRevokeTarget(key)} disabled={Boolean(key.revokedAt)} style={{ color: 'var(--danger)' }}>
                          <Trash2 />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {createOpen && (
        <CreateKeyModal
          role={user?.role ?? 'viewer'}
          onClose={() => setCreateOpen(false)}
          onCreated={(key, name) => {
            setCreateOpen(false);
            setCreatedKey({ key, name });
            invalidate();
          }}
        />
      )}

      {createdKey && <CreatedKeyModal data={createdKey} onClose={() => setCreatedKey(null)} />}

      {editTarget && (
        <EditKeyModal
          apiKey={editTarget}
          onClose={() => setEditTarget(null)}
          onDone={() => {
            setEditTarget(null);
            invalidate();
            toast.success(t("API key updated"));
          }}
        />
      )}

      {revokeTarget && (
        <ConfirmDialog
          title={t("Revoke API key?")}
          message={
            <>
              {t("Requests with")} <strong>{revokeTarget.name}</strong>{' '}
              {t("will immediately be rejected with 401. This cannot be undone.")}
            </>
          }
          confirmLabel={t("Revoke key")}
          danger
          onConfirm={async () => {
            try {
              await api.revokeApiKey(revokeTarget.id);
              invalidate();
              toast.success(t("API key revoked"));
            } catch (error) {
              toast.error(t("Revocation failed"), error instanceof Error ? error.message : undefined);
            } finally {
              setRevokeTarget(null);
            }
          }}
          onClose={() => setRevokeTarget(null)}
        />
      )}
    </div>
  );
}

function scopesForRole(role: string): Scope[] {
  if (role === 'admin') return SCOPES.map((scope) => scope.value);
  if (role === 'editor') return ['files:read', 'files:write', 'files:delete', 'folders:write', 'stats:read'];
  return ['files:read', 'stats:read'];
}

function CreateKeyModal({
  role,
  onClose,
  onCreated,
}: {
  role: string;
  onClose: () => void;
  onCreated: (key: string, name: string) => void;
}) {
  const { t } = useTranslation();
  const allowed = scopesForRole(role);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Scope[]>(allowed.includes('files:read') ? ['files:read'] : []);
  const [expiry, setExpiry] = useState('90');
  const [rateLimit, setRateLimit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    if (!name.trim()) {
      setError(t("Please enter a name for the key."));
      return;
    }
    if (scopes.length === 0) {
      setError(t("Select at least one scope."));
      return;
    }
    setSaving(true);
    try {
      const result = await api.createApiKey({
        name: name.trim(),
        scopes,
        expiresInDays: expiry === 'never' ? null : Number(expiry),
        rateLimitPerMin: rateLimit ? Number(rateLimit) : null,
      });
      onCreated(result.key, result.apiKey.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The key could not be created."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={t("Create API key")}
      subtitle={t("The key will be shown exactly once after creation.")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
          <Button className="btn-primary" onClick={() => void submit()} loading={saving}>{t("Create key")}</Button>
        </>
      }
    >
      {error && <ErrorBox message={error} />}
      <div className="field" style={{ marginTop: error ? 14 : 0 }}>
        <label className="label">{t("Name")}</label>
        <input className="input" placeholder={t("e.g. Website prod or CI deploy")} value={name} onChange={(event) => setName(event.target.value)} autoFocus />
      </div>
      <div className="field">
        <label className="label">{t("Scopes")}</label>
        <div className="col" style={{ gap: 8, marginTop: 2 }}>
          {SCOPES.map((scope) => {
            const enabled = allowed.includes(scope.value);
            return (
              <label key={scope.value} className="check" style={{ opacity: enabled ? 1 : 0.45 }}>
                <input
                  type="checkbox"
                  disabled={!enabled}
                  checked={scopes.includes(scope.value)}
                  onChange={(event) =>
                    setScopes((current) =>
                      event.target.checked ? [...current, scope.value] : current.filter((value) => value !== scope.value),
                    )
                  }
                />
                <span className="check-text">
                  <span>{t(scope.label)} <code className="tiny muted">{scope.value}</code></span>
                  <span className="hint">{t(scope.description)}</span>
                </span>
              </label>
            );
          })}
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label className="label">{t("Expiry")}</label>
          <select className="select" value={expiry} onChange={(event) => setExpiry(event.target.value)}>
            <option value="30">{t("30 days")}</option>
            <option value="90">{t("90 days")}</option>
            <option value="365">{t("1 year")}</option>
            <option value="never">{t("Never")}</option>
          </select>
        </div>
        <div className="field">
          <label className="label">{t("Rate limit (optional)")}</label>
          <input className="input" type="number" min={10} placeholder={t("CDN default")} value={rateLimit} onChange={(event) => setRateLimit(event.target.value)} />
        </div>
      </div>
      <div className="notice" style={{ marginTop: 16 }}>
        <AlertTriangle />
        <span>{t("This key only gets the permissions your role ({{role}}) allows. It can be revoked at any time.", { role })}</span>
      </div>
    </Modal>
  );
}

function CreatedKeyModal({ data, onClose }: { data: { key: string; name: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Modal
      title={t("API key created")}
      subtitle={data.name}
      onClose={onClose}
      footer={<Button className="btn-primary" onClick={onClose}>{t("Got it")}</Button>}
    >
      <div className="notice" style={{ background: 'var(--amber-soft)', borderColor: 'transparent', color: 'var(--amber)', marginBottom: 14 }}>
        <AlertTriangle />
        <span>{t("Copy the key now. Once you close this, it can no longer be shown.")}</span>
      </div>
      <div className="code-block" style={{ margin: 0 }}>
        <button
          className="copy-btn"
          onClick={async () => {
            if (await copyText(data.key)) {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            }
          }}
        >
          {copied ? t("Copied") : t("Copy")}
        </button>
        {data.key}
      </div>
      <div className="field" style={{ marginTop: 16 }}>
        <label className="label">{t("Test it now")}</label>
        <div className="code-block" style={{ margin: 0 }}>
          {`curl -H "Authorization: Bearer ${data.key}" \\\n  ${window.location.origin}/api/v1/files`}
        </div>
      </div>
    </Modal>
  );
}

function EditKeyModal({
  apiKey,
  onClose,
  onDone,
}: {
  apiKey: ApiKey;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(apiKey.name);
  const [rateLimit, setRateLimit] = useState(apiKey.rateLimitPerMin ? String(apiKey.rateLimitPerMin) : '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.updateApiKey(apiKey.id, { name: name.trim(), rateLimitPerMin: rateLimit ? Number(rateLimit) : null });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Saving failed."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={t("Edit API key")}
      subtitle={apiKey.maskedKey}
      onClose={onClose}
      size="narrow"
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
          <Button className="btn-primary" onClick={() => void submit()} loading={saving}>{t("Save")}</Button>
        </>
      }
    >
      {error && <ErrorBox message={error} />}
      <div className="field" style={{ marginTop: error ? 14 : 0 }}>
        <label className="label">{t("Name")}</label>
        <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="field">
        <label className="label">{t("Rate limit per minute")}</label>
        <input className="input" type="number" min={10} placeholder={t("CDN default")} value={rateLimit} onChange={(event) => setRateLimit(event.target.value)} />
        <span className="hint">{t("Applies per key and minute. Empty means the value from settings.")}</span>
      </div>
      <div className="notice" style={{ marginTop: 16 }}>
        <ShieldCheck />
        <span>{t("Scopes cannot be changed later. Create a new key if needed.")}</span>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <CopyButton text={apiKey.maskedKey} />
      </div>
    </Modal>
  );
}
