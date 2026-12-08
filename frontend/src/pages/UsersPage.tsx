import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Shield, Trash2, UserCog, Users as UsersIcon } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatBytes, formatDateTime, formatPercent, initials, relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';
import type { Role, User } from '../lib/types';
import { Button, ConfirmDialog, EmptyState, ErrorBox, Modal, PageHeader, Spinner, Toggle } from '../components/ui';

const ROLE_LABEL: Record<Role, string> = { admin: 'Administrator', editor: 'Editor', viewer: 'Viewer' };
const ROLE_DESC: Record<Role, string> = {
  admin: 'Full access including users, settings and all API keys',
  editor: 'Manage files and folders, read statistics',
  viewer: 'Read and download only',
};

function generatePassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const array = new Uint32Array(18);
  crypto.getRandomValues(array);
  return [...array].map((value) => alphabet[value % alphabet.length]).join('');
}

export function UsersPage() {
  const { t } = useTranslation();
  const { user: currentUser, isAdmin } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<User | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);

  const users = useQuery({ queryKey: ['users'], queryFn: api.users });
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['users'] });

  const fileCount = (count: number) =>
    count === 1 ? t("{{count}} file", { count }) : t("{{count}} files", { count });

  if (!isAdmin) {
    return (
      <EmptyState icon={<Shield />} title={t("No permission")} description={t("Only administrators can manage users.")} />
    );
  }

  const toggleActive = async (target: User, active: boolean) => {
    try {
      await api.updateUser(target.id, { isActive: active });
      invalidate();
      toast.success(active ? t("User activated") : t("User deactivated"), target.name);
    } catch (error) {
      toast.error(t("Update failed"), error instanceof Error ? error.message : undefined);
    }
  };

  return (
    <div className="page-fade">
      <PageHeader
        title={t("Users")}
        subtitle={t("Team access with roles, individual storage quotas and forced session sign-out on changes.")}
        actions={
          <Button className="btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
            <Plus /> {t("Invite user")}
          </Button>
        }
      />

      {users.isLoading ? (
        <div className="center" style={{ height: 300 }}><Spinner size={22} /></div>
      ) : users.isError ? (
        <ErrorBox message={users.error instanceof Error ? users.error.message : t("Users could not be loaded.")} />
      ) : !users.data?.users.length ? (
        <div className="panel">
          <EmptyState icon={<UsersIcon />} title={t("No users")} />
        </div>
      ) : (
        <div className="panel">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("User")}</th>
                  <th>{t("Role")}</th>
                  <th>{t("Storage")}</th>
                  <th className="hide-md">{t("Last login")}</th>
                  <th>{t("Status")}</th>
                  <th className="actions">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {users.data.users.map((user) => {
                  const percent = user.storageQuotaBytes ? ((user.usedBytes ?? 0) / user.storageQuotaBytes) * 100 : null;
                  return (
                    <tr key={user.id}>
                      <td>
                        <div className="row" style={{ gap: 10 }}>
                          <span className="avatar">{initials(user.name)}</span>
                          <span>
                            <span style={{ fontWeight: 550, display: 'block' }}>{user.name}{user.id === currentUser?.id ? ` ${t("(you)")}` : ''}</span>
                            <span className="tiny muted">{user.email}</span>
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${user.role === 'admin' ? 'accent' : 'neutral'}`}>{t(ROLE_LABEL[user.role])}</span>
                      </td>
                      <td style={{ minWidth: 180 }}>
                        <div className="small tabular">{formatBytes(user.usedBytes ?? 0)}{user.storageQuotaBytes ? ` / ${formatBytes(user.storageQuotaBytes)}` : ''}</div>
                        {percent !== null ? (
                          <>
                            <div className={`progress ${percent > 90 ? 'critical' : percent > 75 ? 'warn' : ''}`} style={{ height: 4, marginTop: 5 }}>
                              <span style={{ width: `${Math.min(100, percent)}%` }} />
                            </div>
                            <div className="tiny muted" style={{ marginTop: 3 }}>{formatPercent(percent, 0)} · {fileCount(user.fileCount ?? 0)}</div>
                          </>
                        ) : (
                          <div className="tiny muted" style={{ marginTop: 3 }}>{t("No limit")} · {fileCount(user.fileCount ?? 0)}</div>
                        )}
                      </td>
                      <td className="hide-md">
                        <div className="small">{relativeTime(user.lastLoginAt)}</div>
                        {user.lastLoginAt && <div className="tiny muted">{formatDateTime(user.lastLoginAt)}</div>}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 7 }}>
                          <Toggle checked={user.isActive} onChange={(value) => void toggleActive(user, value)} disabled={user.id === currentUser?.id} />
                          <span className={`status-pill ${user.isActive ? '' : 'off'}`}>{user.isActive ? t("Active") : t("Inactive")}</span>
                        </div>
                      </td>
                      <td className="actions">
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                          <button className="icon-btn" title={t("Edit")} onClick={() => setEditTarget(user)}>
                            <Pencil />
                          </button>
                          <button
                            className="icon-btn"
                            title={t("Delete")}
                            style={{ color: 'var(--danger)' }}
                            onClick={() => setDeleteTarget(user)}
                            disabled={user.id === currentUser?.id}
                          >
                            <Trash2 />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="panel-foot">
            <span className="tiny muted">
              {users.data.users.length === 1
                ? t("{{count}} user", { count: users.data.users.length })
                : t("{{count}} users", { count: users.data.users.length })}
            </span>
            <span className="tiny muted">{t("Files are kept when a user is deleted (ownership is reset).")}</span>
          </div>
        </div>
      )}

      {createOpen && (
        <CreateUserModal
          onClose={() => setCreateOpen(false)}
          onDone={() => {
            setCreateOpen(false);
            invalidate();
            toast.success(t("User created"));
          }}
        />
      )}

      {editTarget && (
        <EditUserModal
          user={editTarget}
          self={editTarget.id === currentUser?.id}
          onClose={() => setEditTarget(null)}
          onDone={() => {
            setEditTarget(null);
            invalidate();
            toast.success(t("User updated"));
          }}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={t("Delete user?")}
          message={
            <>
              <strong>{deleteTarget.name}</strong> ({deleteTarget.email}) {t("loses access immediately. API keys and sessions will be revoked. Uploaded files are kept.")}
            </>
          }
          confirmLabel={t("Delete user")}
          danger
          onConfirm={async () => {
            try {
              await api.deleteUser(deleteTarget.id);
              invalidate();
              toast.success(t("User deleted"));
            } catch (error) {
              toast.error(t("Deletion failed"), error instanceof Error ? error.message : undefined);
            } finally {
              setDeleteTarget(null);
            }
          }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

function CreateUserModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState(generatePassword);
  const [role, setRole] = useState<Role>('editor');
  const [quota, setQuota] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    if (!name.trim() || !email.trim()) {
      setError(t("Name and email are required."));
      return;
    }
    if (password.length < 10) {
      setError(t("The password must be at least 10 characters long."));
      return;
    }
    setSaving(true);
    try {
      await api.createUser({
        name: name.trim(),
        email: email.trim(),
        password,
        role,
        storageQuotaBytes: quota ? Math.round(Number(quota) * 1024 ** 3) : null,
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The user could not be created."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={t("Invite user")}
      subtitle={t("No email is sent automatically – share the credentials yourself.")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
          <Button className="btn-primary" onClick={() => void submit()} loading={saving}>{t("Create user")}</Button>
        </>
      }
    >
      {error && <ErrorBox message={error} />}
      <div className="field-row" style={{ marginTop: error ? 14 : 0 }}>
        <div className="field">
          <label className="label">{t("Name")}</label>
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder={t("e.g. Alex Meyer")} />
        </div>
        <div className="field">
          <label className="label">{t("Email")}</label>
          <input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={t("e.g. alex@example.com")} />
        </div>
      </div>
      <div className="field">
        <label className="label">{t("Initial password")}</label>
        <div className="row" style={{ gap: 6 }}>
          <input className="input mono" value={password} onChange={(event) => setPassword(event.target.value)} />
          <Button onClick={() => setPassword(generatePassword())} type="button" title={t("Generate a random password")}>
            <UserCog />
          </Button>
        </div>
        <span className="hint">{t("At least 10 characters. The user should change it after their first login.")}</span>
      </div>
      <div className="field">
        <label className="label">{t("Role")}</label>
        <select className="select" value={role} onChange={(event) => setRole(event.target.value as Role)}>
          {(Object.keys(ROLE_LABEL) as Role[]).map((value) => (
            <option key={value} value={value}>{t(ROLE_LABEL[value])}</option>
          ))}
        </select>
        <span className="hint">{t(ROLE_DESC[role])}</span>
      </div>
      <div className="field">
        <label className="label">{t("Storage limit (GB, optional)")}</label>
        <input className="input" type="number" min={0} step={1} placeholder={t("No individual limit")} value={quota} onChange={(event) => setQuota(event.target.value)} />
      </div>
    </Modal>
  );
}

function EditUserModal({
  user,
  self,
  onClose,
  onDone,
}: {
  user: User;
  self: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState<Role>(user.role);
  const [quota, setQuota] = useState(user.storageQuotaBytes ? String(user.storageQuotaBytes / 1024 ** 3) : '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.updateUser(user.id, {
        name: name.trim(),
        role,
        storageQuotaBytes: quota ? Math.round(Number(quota) * 1024 ** 3) : null,
        ...(password ? { password } : {}),
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Saving failed."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={t("Edit user")}
      subtitle={user.email}
      onClose={onClose}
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
        <label className="label">{t("Role")}</label>
        <select className="select" value={role} onChange={(event) => setRole(event.target.value as Role)} disabled={self}>
          {(Object.keys(ROLE_LABEL) as Role[]).map((value) => (
            <option key={value} value={value}>{t(ROLE_LABEL[value])}</option>
          ))}
        </select>
        {self && <span className="hint">{t("You cannot change your own role.")}</span>}
      </div>
      <div className="field">
        <label className="label">{t("Storage limit (GB, optional)")}</label>
        <input className="input" type="number" min={0} value={quota} onChange={(event) => setQuota(event.target.value)} placeholder={t("No individual limit")} />
      </div>
      <div className="field">
        <label className="label">{t("New password (optional)")}</label>
        <input className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t("Leave empty to keep it unchanged")} autoComplete="new-password" />
        <span className="hint">{t("Sets the password and signs out all of this user's sessions.")}</span>
      </div>
    </Modal>
  );
}
