import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Power, Settings, Smartphone } from 'lucide-react';
import type { DirectoryEntry, RoleType, UserSession } from '../types/swagat';
import { displayIndianMobile, extractUnitName, isSameDirectoryUser } from '../utils/formatters';

interface HeaderBarProps {
  session: UserSession | null;
  currentRole: RoleType;
  directory: DirectoryEntry[];
  logoDataUrl: string;
  onSwitchRole: (role: RoleType) => void;
  onRequestLogout: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  session,
  currentRole,
  directory,
  logoDataUrl,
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
  const showBackToAdmin = isAdminUser && currentRole !== session?.role;
  const canSwitchToHostFromAdmin =
    isAdminUser &&
    (currentRole === 'admin' || currentRole === 'superadmin') &&
    Boolean(session?.availableRoles?.includes('host'));
  const canSwitchGuardHost =
    !isAdminUser &&
    Boolean(session?.availableRoles?.includes('guard')) &&
    Boolean(session?.availableRoles?.includes('host'));

  return (
    <header className="bg-slate-900 text-white px-4 py-3 shrink-0 z-30 shadow-md relative">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
            {logoDataUrl ? (
              <img src={logoDataUrl} alt="SPM NIWAS Logo" className="w-full h-full object-contain p-1 bg-white" />
            ) : (
              <span className="font-swagat text-lg font-black text-amber-400">S</span>
            )}
          </div>
          <div className="min-w-0">
            <h1 className="font-swagat text-base font-black text-white tracking-wider truncate whitespace-nowrap">
              Swagat
            </h1>
            <p className="text-xs font-medium text-amber-300/90 truncate">SPM NIWAS · Guest Welcome</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 relative" ref={menuRef}>
          {showBackToAdmin && (
            <button
              type="button"
              onClick={() => onSwitchRole(isDirector ? 'superadmin' : 'admin')}
              className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-xs font-bold transition whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isDirector ? 'Super Admin' : 'Admin'}</span>
            </button>
          )}

          {canSwitchToHostFromAdmin && (
            <button
              type="button"
              onClick={() => onSwitchRole('host')}
              className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/30 text-xs font-bold transition whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>My Host</span>
            </button>
          )}

          {canSwitchGuardHost && (
            <button
              type="button"
              onClick={() => onSwitchRole(currentRole === 'guard' ? 'host' : 'guard')}
              className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-indigo-500/25 hover:bg-indigo-500/35 text-indigo-100 border border-indigo-400/30 text-xs font-bold transition whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>{currentRole === 'guard' ? 'My Host' : 'Gate'}</span>
            </button>
          )}

          {session && (
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Account and Settings"
              className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 transition"
            >
              <Settings className="w-5 h-5" />
            </button>
          )}

          {menuOpen && session && (
            <div className="absolute right-0 top-13 w-64 bg-white rounded-2xl shadow-2xl border border-slate-200 p-4 z-50 space-y-3 font-sans text-xs font-medium text-slate-700">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                  {session.photoUrl && !avatarFailed ? (
                    <img
                      src={session.photoUrl}
                      alt={session.name}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="font-sans text-xs font-medium text-slate-700">
                      {(session.name || session.email || 'U').trim().charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-sans text-xs font-medium text-slate-700 break-words">
                    {session.name}
                  </p>
                  <p className="font-sans text-xs font-medium text-slate-700">
                    {details.category}
                  </p>
                  {session.email && (
                    <p className="font-sans text-xs font-medium text-slate-700 break-all">
                      {session.email}
                    </p>
                  )}
                  {session.phone && (
                    <p className="font-sans text-xs font-medium text-slate-700">
                      Mobile: {displayIndianMobile(session.phone)}
                    </p>
                  )}
                  {details.unitText && (
                    <p className="font-sans text-xs font-medium text-slate-700 break-words">
                      Unit: {details.unitText}
                    </p>
                  )}
                  {details.flatText && (
                    <p className="font-sans text-xs font-medium text-slate-700 break-words">
                      {details.flatText}
                    </p>
                  )}
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onRequestLogout();
                  }}
                  aria-label="Logout"
                  title="Logout"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 transition"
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
