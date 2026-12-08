import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  ExternalLink,
  FileStack,
  FolderOpen,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  ScrollText,
  Settings,
  Sun,
  Terminal,
  Users,
  UserCog,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';
import { formatDateTime, initials } from '../lib/format';
import { BrandMark } from './Brand';
import { PasswordModal } from './PasswordModal';
import { LanguageSwitcher } from './LanguageSwitcher';

const NAV = [
  { to: '/', labelKey: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/dateien', labelKey: 'Files', icon: FolderOpen },
  { to: '/api-keys', labelKey: 'API keys', icon: KeyRound },
  { to: '/aktivitaet', labelKey: 'Activity', icon: ScrollText },
] as const;

const ADMIN_NAV = [
  { to: '/benutzer', labelKey: 'Users', icon: Users },
  { to: '/einstellungen', labelKey: 'Settings', icon: Settings },
] as const;

const BOTTOM_NAV = [{ to: '/doku', labelKey: 'API documentation', icon: Terminal }] as const;

function titleFor(pathname: string, t: (key: string) => string): string {
  const map: Record<string, string> = {
    '/': t('Overview'),
    '/dateien': t('Files'),
    '/api-keys': t('API keys'),
    '/aktivitaet': t('Activity'),
    '/benutzer': t('Users'),
    '/einstellungen': t('Settings'),
    '/doku': t('API documentation'),
    '/setup': t('Setup'),
  };
  return map[pathname] ?? t('Vaultline CDN');
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { user, isAdmin, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const { data: site } = useQuery({ queryKey: ['site'], queryFn: api.site, staleTime: 5 * 60_000 });
  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const response = await fetch('/api/health', { credentials: 'include' });
      if (!response.ok) throw new Error('offline');
      return (await response.json()) as { status: string };
    },
    refetchInterval: 60_000,
    retry: 0,
    staleTime: 30_000,
  });

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!userMenu) return;
    const handler = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setUserMenu(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [userMenu]);

  const title = titleFor(location.pathname, t);

  const navItem = (item: { to: string; labelKey: string; icon: typeof LayoutDashboard; end?: boolean }) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
      >
        <Icon />
        <span>{t(item.labelKey)}</span>
      </NavLink>
    );
  };

  return (
    <div className="shell">
      <div className={`sidebar-backdrop ${mobileOpen ? 'show' : ''}`} onClick={() => setMobileOpen(false)} />
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <BrandMark />
          <div className="grow">
            <div className="brand-name">{site?.siteName ?? 'Vaultline CDN'}</div>
            <div className="brand-sub">{t('Origin Console')}</div>
          </div>
          <button
            className="icon-btn mobile-menu-btn"
            style={{ color: 'var(--sidebar-muted)' }}
            onClick={() => setMobileOpen(false)}
            aria-label={t('Close menu')}
          >
            <X />
          </button>
        </div>

        <nav className="sidebar-nav">
          <div className="nav-section">{t('Management')}</div>
          {NAV.map(navItem)}
          {isAdmin && <div className="nav-section">{t('Administration')}</div>}
          {isAdmin && ADMIN_NAV.map(navItem)}
          <div className="nav-section">{t('Developers')}</div>
          {BOTTOM_NAV.map(navItem)}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-status">
            <span className="status-dot" style={{ background: health ? '#5fd3a8' : '#d98a7e' }} />
            {health ? t('Origin operational') : t('Origin unreachable')}
          </div>
          <div className="sidebar-domain">{site?.cdnDomain ?? '—'}</div>
          <a className="sidebar-source" href="/status" target="_blank" rel="noreferrer">
            <ExternalLink size={11} /> {t('Status page')}
          </a>
          {site?.sourceUrl && (
            <a className="sidebar-source" href={site.sourceUrl} target="_blank" rel="noreferrer">
              <ExternalLink size={11} /> {t('Source code')}
            </a>
          )}
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="icon-btn mobile-menu-btn" onClick={() => setMobileOpen(true)} aria-label={t('Open menu')}>
            <Menu />
          </button>
          <div className="topbar-crumbs">
            <FileStack size={15} strokeWidth={1.8} style={{ color: 'var(--muted)' }} />
            <span>CDN</span>
            <span style={{ opacity: 0.5 }}>/</span>
            <strong>{title}</strong>
          </div>
          <div className="topbar-actions">
            <LanguageSwitcher compact />
            <button
              className="icon-btn"
              onClick={toggle}
              title={theme === 'dark' ? t('Light theme') : t('Dark theme')}
              aria-label={t('Switch theme')}
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </button>
            <div className="popover-anchor" ref={menuRef}>
              <button className="user-chip" onClick={() => setUserMenu((value) => !value)}>
                <span className="avatar">{initials(user?.name ?? 'U')}</span>
                <span className="user-chip-name">{user?.name}</span>
                <ChevronDown size={14} style={{ color: 'var(--muted)' }} />
              </button>
              {userMenu && (
                <div className="menu" style={{ right: 0, top: 44, width: 240 }}>
                  <div style={{ padding: '8px 10px 9px' }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{user?.name}</div>
                    <div className="tiny muted truncate">{user?.email}</div>
                    <div className="row" style={{ marginTop: 7 }}>
                      <span className="badge accent">{t(user?.role === 'admin' ? 'Administrator' : user?.role === 'editor' ? 'Editor' : 'Viewer')}</span>
                      {user?.lastLoginAt && (
                        <span className="tiny muted">{t('Signed in {{time}}', { time: formatDateTime(user.lastLoginAt) })}</span>
                      )}
                    </div>
                  </div>
                  <div className="menu-sep" />
                  <button
                    className="menu-item"
                    onClick={() => {
                      setUserMenu(false);
                      setPasswordOpen(true);
                    }}
                  >
                    <UserCog />
                    {t('Change password')}
                  </button>
                  <button
                    className="menu-item danger"
                    onClick={async () => {
                      setUserMenu(false);
                      await logout();
                      navigate('/login');
                    }}
                  >
                    <LogOut />
                    {t('Sign out')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="page">{children}</main>
      </div>
      {passwordOpen && <PasswordModal onClose={() => setPasswordOpen(false)} />}
    </div>
  );
}
