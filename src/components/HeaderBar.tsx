import React, { useEffect, useRef, useState } from 'react';
import { Moon, Power, Settings, Smartphone, Sun } from 'lucide-react';
import type { DirectoryEntry, RoleType, UserSession } from '../types/swagat';
import { getAppInitial, normalizeAppName } from '../utils/branding';
import { displayIndianMobile, extractUnitName, isSameDirectoryUser } from '../utils/formatters';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderBarProps {
  session: UserSession | null;
  currentRole: RoleType;
  directory: DirectoryEntry[];
  appName: string;
  logoDataUrl: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onSwitchRole: (role: RoleType) => void;
  onRequestLogout: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  session,
  currentRole,
  directory,
  appName,
  logoDataUrl,
  theme,
  onToggleTheme,
  onSwitchRole,
  onRequestLogout,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAvatarFailed(false);
  }, [session?.photoUrl]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const getCategoryDetails = () => {
    if (!session) return { category: 'Guest', unitText: '', flatText: '' };
    if (currentRole === 'superadmin') {
      return { category: 'Super Admin', unitText: 'Director Office', flatText: '' };
    }
    if (currentRole === 'admin') {
      return { category: 'Campus Admin', unitText: 'Management Office', flatText: '' };
    }
    const userRecs = directory.filter((d) => isSameDirectoryUser(d, session));
    if (currentRole === 'guard') {
      const guardRec = userRecs.find((d) => d.zone === 'GUARD');
      return { category: 'Security Guard', unitText: guardRec?.unit || 'Main Gate', flatText: '' };
    }
    const hasOffice = userRecs.some((r) => r.zone === 'OFFICE');
    const hasRes = userRecs.some((r) => r.zone === 'RESIDENTIAL');
    const isFamily = userRecs.some((r) => r.isFamilyMember === true);

    const officeUnits =
      userRecs.length > 0
        ? Array.from(
            new Set(userRecs.filter((r) => r.zone === 'OFFICE').map((r) => r.unit.trim()).filter(Boolean))
          )
        : (session.allowedUnits || [])
            .map(extractUnitName)
            .filter((u) => u && !/^flat\b/i.test(u));

    const resUnits =
      userRecs.length > 0
        ? Array.from(
            new Set(
              userRecs.filter((r) => r.zone === 'RESIDENTIAL').map((r) => r.unit.trim()).filter(Boolean)
            )
          )
        : (session.allowedUnits || [])
            .map(extractUnitName)
            .filter((u) => u && /^flat\b/i.test(u));

    const unitText = officeUnits.join(' · ');
    const flatText = resUnits.join(' · ');

    if (hasOffice && hasRes) return { category: 'Office with Residence', unitText, flatText };
    if (isFamily) return { category: 'Family Member', unitText, flatText };
    if (hasRes || flatText) return { category: 'Resident', unitText, flatText };
    return { category: 'Office Staff', unitText, flatText };
  };

  const details = getCategoryDetails();
  const isDirector = session?.role === 'superadmin';
  const isAdminUser = session?.role === 'admin' || session?.role === 'superadmin';
  const adminHostSwitch: { targetRole: RoleType; label: string; isToHost: boolean } | null =
    isAdminUser && session
      ? (currentRole === 'admin' || currentRole === 'superadmin') &&
        session.availableRoles?.includes('host')
        ? { targetRole: 'host', label: 'Host', isToHost: true }
        : currentRole !== session.role
          ? {
              targetRole: session.role,
              label: isDirector ? 'Super Admin' : 'Admin',
              isToHost: false,
            }
          : null
      : null;

  const canSwitchGuardHost =
    !isAdminUser &&
    Boolean(session?.availableRoles?.includes('guard')) &&
    Boolean(session?.availableRoles?.includes('host'));

  const isDark = theme === 'dark';
  const cleanAppName = normalizeAppName(appName);
  const appInitial = getAppInitial(cleanAppName);

  return (
    <header className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-4 py-3 shrink-0 z-30 border-b border-slate-200 dark:border-slate-800 relative transition-colors duration-200">
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center overflow-hidden shrink-0">
            {logoDataUrl ? (
              <img
                src={logoDataUrl}
                alt={`${cleanAppName} Logo`}
                className="w-full h-full object-contain p-1 bg-white"
              />
            ) : (
              <span className="font-swagat text-lg font-black text-blue-600 dark:text-blue-400">
                {appInitial}
              </span>
            )}
          </div>
          <div className="min-w-0">
            <h1 className="font-swagat text-lg font-black text-slate-900 dark:text-slate-50 tracking-wider truncate whitespace-nowrap leading-tight">
              {cleanAppName}
            </h1>
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400 truncate leading-tight">
              Guest Welcome App
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 relative" ref={menuRef}>
          {canSwitchGuardHost && (
            <button
              type="button"
              onClick={() => onSwitchRole(currentRole === 'guard' ? 'host' : 'guard')}
              className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 dark:text-blue-300 dark:border-blue-800 text-sm font-bold transition whitespace-nowrap shrink-0"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>{currentRole === 'guard' ? 'Host' : 'Gate'}</span>
            </button>
          )}

          <PWAInstallButton appName={cleanAppName} />

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition shrink-0"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {session && (
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Account and Settings"
              className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 transition shrink-0"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}

          {menuOpen && session && (
            <div className="absolute right-0 top-12 w-72 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-4 z-50 space-y-3 font-sans text-sm font-medium text-slate-700 dark:text-slate-200">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                  {session.photoUrl && !avatarFailed ? (
                    <img
                      src={session.photoUrl}
                      alt={session.name}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="font-sans text-sm font-medium text-slate-700 dark:text-slate-200">
                      {(session.name || session.email || 'U').trim().charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-sans text-sm font-medium text-slate-700 dark:text-slate-200 break-words">
                    {session.name}
                  </p>
                  <p className="font-sans text-sm font-medium text-slate-700 dark:text-slate-200">
                    {details.category}
                  </p>
                  {session.email && (
                    <p className="font-sans text-sm font-medium text-slate-700 dark:text-slate-200 break-all">
                      Google ID: {session.email}
                    </p>
                  )}
                  {session.phone && (
                    <p className="font-sans text-sm font-medium text-slate-700 dark:text-slate-200">
                      Mobile: {displayIndianMobile(session.phone)}
                    </p>
                  )}
                  {details.unitText && (
                    <p className="font-sans text-sm font-medium text-slate-700 dark:text-slate-200 break-words">
                      Unit: {details.unitText}
                    </p>
                  )}
                  {details.flatText && (
                    <p className="font-sans text-sm font-medium text-slate-700 dark:text-slate-200 break-words">
                      {details.flatText}
                    </p>
                  )}
                </div>
              </div>
              <div
                className={`pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 ${
                  adminHostSwitch ? 'justify-between' : 'justify-end'
                }`}
              >
                {adminHostSwitch && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onSwitchRole(adminHostSwitch.targetRole);
                    }}
                    className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl text-sm font-bold border transition ${
                      adminHostSwitch.isToHost
                        ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 dark:text-amber-300 dark:border-amber-800'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>{adminHostSwitch.label}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onRequestLogout();
                  }}
                  aria-label="Logout"
                  title="Logout"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 dark:border-rose-800 dark:text-rose-400 transition shrink-0"
                >
                  <Power className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
