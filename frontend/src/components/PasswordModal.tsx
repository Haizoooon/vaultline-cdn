import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { Button, ErrorBox, Modal } from './ui';

export function PasswordModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    if (newPassword.length < 10) {
      setError(t('The new password must be at least 10 characters long.'));
      return;
    }
    if (newPassword !== repeat) {
      setError(t('The passwords do not match.'));
      return;
    }
    setSaving(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      toast.success(t('Password changed'), t('Other sessions have been signed out.'));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not change the password.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={t('Change password')}
      subtitle={t('After the change, all other sessions are signed out.')}
      onClose={onClose}
      size="narrow"
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            {t('Cancel')}
          </Button>
          <Button className="btn-primary" onClick={submit} loading={saving}>
            {t('Save password')}
          </Button>
        </>
      }
    >
      {error && <ErrorBox message={error} />}
      <div className="field" style={{ marginTop: error ? 14 : 0 }}>
        <label className="label" htmlFor="old-pw">
          {t('Current password')}
        </label>
        <input
          id="old-pw"
          className="input"
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor="new-pw">
          {t('New password')}
        </label>
        <input
          id="new-pw"
          className="input"
          type="password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
          placeholder={t('At least 10 characters')}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor="repeat-pw">
          {t('Repeat new password')}
        </label>
        <input
          id="repeat-pw"
          className="input"
          type="password"
          autoComplete="new-password"
          value={repeat}
          onChange={(event) => setRepeat(event.target.value)}
        />
      </div>
    </Modal>
  );
}
