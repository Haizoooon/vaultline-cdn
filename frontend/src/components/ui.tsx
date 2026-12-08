import { useTranslation } from 'react-i18next';
import { copyText } from '../lib/format';
import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Archive,
  Check,
  File as FileIconBase,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
  Type,
  X,
} from 'lucide-react';

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 size={size} className="spin" />;
}

export function Button({
  loading,
  children,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) {
  return (
    <button className={`btn ${className}`} disabled={loading || props.disabled} {...props}>
      {loading ? <span className="spinner" /> : null}
      {children}
    </button>
  );
}

export function Modal({
  title,
  subtitle,
  children,
  footer,
  onClose,
  size = 'default',
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  size?: 'narrow' | 'default' | 'wide';
}) {
  const { t } = useTranslation();
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`modal ${size === 'wide' ? 'wide' : size === 'narrow' ? 'narrow' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h2 className="modal-title">{title}</h2>
            {subtitle && <div className="modal-sub">{subtitle}</div>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label={t('Close')}>
            <X />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  loading = false,
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      title={title}
      onClose={onClose}
      size="narrow"
      footer={
        <>
          <Button onClick={onClose} disabled={loading}>
            {t('Cancel')}
          </Button>
          <Button className={danger ? 'btn-danger' : 'btn-primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel ?? t('Confirm')}
          </Button>
        </>
      }
    >
      <p className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
        {message}
      </p>
    </Modal>
  );
}

export interface MenuAction {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
}

export function ActionMenu({ actions, label }: { actions: MenuAction[]; label?: string }) {
  const { t } = useTranslation();
  const resolvedLabel = label ?? t('Actions');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="popover-anchor" ref={ref}>
      <button
        className="icon-btn"
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        aria-label={resolvedLabel}
        title={resolvedLabel}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="none">
          <circle cx="5" cy="12" r="1.6" />
          <circle cx="12" cy="12" r="1.6" />
          <circle cx="19" cy="12" r="1.6" />
        </svg>
      </button>
      {open && (
        <div className="menu" style={{ right: 0, top: 38 }}>
          {actions.map((action) => (
            <div key={action.label}>
              {action.separatorBefore && <div className="menu-sep" />}
              <button
                className={`menu-item ${action.danger ? 'danger' : ''}`}
                disabled={action.disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  setOpen(false);
                  action.onClick();
                }}
              >
                {action.icon}
                {action.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="error-box">
      <AlertTriangle />
      <span>{message}</span>
    </div>
  );
}

export function Thumb({
  url,
  category,
  size = 24,
  alt = '',
}: {
  url: string | null;
  category: string;
  size?: number;
  alt?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [url]);
  if (!url || failed) return <FileTypeIcon category={category} size={size} />;
  return <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}

export function FileTypeIcon({ category, size = 26 }: { category: string; size?: number }) {
  if (category === 'image') return <ImageIcon size={size} strokeWidth={1.5} className="type-icon" />;
  if (category === 'video') return <Film size={size} strokeWidth={1.5} className="type-icon" />;
  if (category === 'audio') return <Music size={size} strokeWidth={1.5} className="type-icon" />;
  if (category === 'archive') return <Archive size={size} strokeWidth={1.5} className="type-icon" />;
  if (category === 'font') return <Type size={size} strokeWidth={1.5} className="type-icon" />;
  if (category === 'document') return <FileText size={size} strokeWidth={1.5} className="type-icon" />;
  return <FileIconBase size={size} strokeWidth={1.5} className="type-icon" />;
}

export function Toggle({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="switch">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
      />
      <span className="switch-track" />
    </label>
  );
}

export function CopyButton({ text, onCopied, compact = false }: { text: string; onCopied?: () => void; compact?: boolean }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <button
      className={compact ? 'icon-btn' : 'btn btn-sm'}
      title={t('Copy')}
      onClick={async (event) => {
        event.stopPropagation();
        const ok = await copyText(text);
        if (ok) {
          setCopied(true);
          onCopied?.();
          window.setTimeout(() => setCopied(false), 1600);
        }
      }}
    >
      {copied ? <Check size={14} /> : compact ? <CopyIcon /> : <CopyIcon />}
      {!compact && (copied ? t('Copied') : t('Copy'))}
    </button>
  );
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </svg>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <div className="page-subtitle">{subtitle}</div>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
