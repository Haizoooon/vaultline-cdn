import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Activity, ChevronLeft, ChevronRight, ScrollText } from 'lucide-react';
import { api } from '../lib/api';
import { formatDateTime, relativeTime } from '../lib/format';
import { EmptyState, ErrorBox, PageHeader, Spinner } from '../components/ui';

const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.login.failed': 'Failed sign-in',
  'auth.logout': 'Signed out',
  'auth.password.changed': 'Password changed',
  'file.upload': 'File uploaded',
  'file.update': 'File updated',
  'file.delete': 'File deleted',
  'file.purge': 'Cache purge',
  'folder.create': 'Folder created',
  'folder.update': 'Folder updated',
  'folder.delete': 'Folder deleted',
  'api_key.create': 'API key created',
  'api_key.update': 'API key updated',
  'api_key.revoke': 'API key revoked',
  'user.create': 'User created',
  'user.update': 'User updated',
  'user.delete': 'User deleted',
  'settings.update': 'Settings updated',
  'user.bootstrap': 'Admin initialized',
};

function actionTone(action: string): string {
  if (action.includes('failed') || action.endsWith('.delete') || action.includes('revoke')) return 'danger';
  if (action.startsWith('auth')) return 'neutral';
  if (action.includes('upload') || action.includes('create')) return 'accent';
  if (action.includes('settings') || action.includes('update') || action.includes('purge')) return 'warn';
  return 'neutral';
}

const FILTERS = [
  { value: '', label: 'All actions' },
  { value: 'file.', label: 'Files' },
  { value: 'folder.', label: 'Folders' },
  { value: 'auth.', label: 'Sign-ins' },
  { value: 'api_key.', label: 'API keys' },
  { value: 'user.', label: 'Users' },
  { value: 'settings.', label: 'Settings' },
];

export function AuditPage() {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState('');
  const limit = 50;
  const audit = useQuery({
    queryKey: ['audit', offset, filter],
    queryFn: () => api.audit({ limit, offset, action: filter }),
  });

  const entries = audit.data?.entries ?? [];
  const total = audit.data?.total ?? 0;

  return (
    <div className="page-fade">
      <PageHeader
        title={t("Activity")}
        subtitle={t("Audit log of all security-relevant actions. Entries are kept even after files are deleted.")}
        actions={
          <select className="select" style={{ width: 180, height: 34 }} value={filter} onChange={(event) => { setFilter(event.target.value); setOffset(0); }}>
            {FILTERS.map((entry) => (
              <option key={entry.value} value={entry.value}>{t(entry.label)}</option>
            ))}
          </select>
        }
      />

      {audit.isLoading ? (
        <div className="center" style={{ height: 300 }}><Spinner size={22} /></div>
      ) : audit.isError ? (
        <ErrorBox message={audit.error instanceof Error ? audit.error.message : t("Activity could not be loaded.")} />
      ) : entries.length === 0 ? (
        <div className="panel">
          <EmptyState icon={<ScrollText />} title={t("No entries")} description={t("Actions will appear here once they are performed.")} />
        </div>
      ) : (
        <div className="panel">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("Time")}</th>
                  <th>{t("Actor")}</th>
                  <th>{t("Action")}</th>
                  <th>{t("Target")}</th>
                  <th className="hide-md">{t("IP")}</th>
                  <th className="hide-md">{t("Details")}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <div className="small nowrap">{relativeTime(entry.createdAt)}</div>
                      <div className="tiny muted nowrap">{formatDateTime(entry.createdAt)}</div>
                    </td>
                    <td><span className="small">{entry.actor}</span></td>
                    <td>
                      <span className={`badge ${actionTone(entry.action)}`}>
                        {ACTION_LABELS[entry.action] ? t(ACTION_LABELS[entry.action]) : entry.action}
                      </span>
                    </td>
                    <td>
                      {entry.targetType ? (
                        <span className="tiny muted">
                          {entry.targetType}
                          {entry.targetId ? <code> {entry.targetId.slice(0, 8)}…</code> : null}
                        </span>
                      ) : (
                        <span className="tiny muted">—</span>
                      )}
                    </td>
                    <td className="hide-md"><code className="tiny muted">{entry.ip ?? '—'}</code></td>
                    <td className="hide-md">
                      <span className="tiny muted" style={{ display: 'inline-block', maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={JSON.stringify(entry.meta)}>
                        {Object.keys(entry.meta ?? {}).length > 0 ? JSON.stringify(entry.meta) : '—'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <span>
              {t("{{from}}–{{to}} of {{total}}", { from: offset + 1, to: Math.min(offset + limit, total), total })}
            </span>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
                <ChevronLeft /> {t("Back")}
              </button>
              <button className="btn btn-sm" disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>
                {t("Next")} <ChevronRight />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="row" style={{ marginTop: 12, gap: 7 }}>
        <Activity size={13} style={{ color: 'var(--muted)' }} />
        <span className="tiny muted">{t("Admins see all entries; other users only see their own actions.")}</span>
      </div>
    </div>
  );
}
