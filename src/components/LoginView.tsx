import React from 'react';
import { AlertCircle, Building2, RefreshCw } from 'lucide-react';

interface LoginViewProps {
  logoDataUrl: string;
  googleLoading?: boolean;
  firebaseEmail?: string | null;
  authError?: string | null;
  onGoogleLogin: () => Promise<void> | void;
  onSwitchGoogleAccount?: () => Promise<void> | void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  logoDataUrl,
  googleLoading = false,
  firebaseEmail = null,
  authError = null,
  onGoogleLogin,
  onSwitchGoogleAccount,
}) => {
  return (
    <section className="flex-1 overflow-y-auto no-scrollbar p-6 flex flex-col justify-between bg-gradient-to-br from-amber-50/90 via-indigo-50/75 to-sky-100/80 relative">
      <div className="my-auto flex flex-col items-center text-center space-y-5 relative z-10 max-w-sm w-full mx-auto">
        <div
          className={`w-24 h-24 rounded-3xl bg-white/95 backdrop-blur flex flex-col items-center justify-center overflow-hidden transition-all ${
            logoDataUrl
              ? 'border border-slate-200 shadow-md'
              : 'border-2 border-dashed border-amber-400/80 shadow-lg shadow-indigo-950/10'
          }`}
        >
          {logoDataUrl ? (
            <img src={logoDataUrl} alt="SPM NIWAS Logo" className="w-full h-full object-contain p-1.5" />
          ) : (
            <div className="flex flex-col items-center justify-center text-amber-600 px-2">
              <Building2 className="w-8 h-8 mb-1 text-amber-500" />
              <span className="text-[11px] font-bold tracking-wider">Logo</span>
            </div>
          )}
        </div>

        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-[0.26em] text-indigo-900/75">
            SPM NIWAS
          </p>
          <h2 className="font-swagat text-4xl font-black bg-gradient-to-r from-indigo-950 via-blue-800 to-amber-700 bg-clip-text text-transparent leading-tight">
            Swagat
          </h2>
          <p className="text-sm font-semibold text-slate-600">Guest Welcome App</p>
        </div>

        <div className="w-full bg-white/95 backdrop-blur-md rounded-3xl p-5 shadow-xl shadow-indigo-950/10 border border-white space-y-3.5 text-left">
          <p className="text-xs text-slate-600 text-center leading-relaxed">
            Sign in with your registered Google ID for Host, Guard, or Admin access.
          </p>

          <button
            type="button"
            disabled={googleLoading}
            onClick={onGoogleLogin}
            className="w-full min-h-[50px] bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-800 font-bold text-sm py-3 px-4 rounded-xl border border-slate-200 shadow-sm transition flex items-center justify-center gap-2.5 disabled:opacity-60"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>{googleLoading ? 'Connecting Google...' : 'Continue with Google'}</span>
          </button>

          {authError && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-2">
              <div className="flex items-start gap-2 font-semibold leading-relaxed">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
              {firebaseEmail && onSwitchGoogleAccount && (
                <button
                  type="button"
                  disabled={googleLoading}
                  onClick={onSwitchGoogleAccount}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white hover:bg-rose-100/70 text-rose-900 border border-rose-300 font-bold text-xs transition inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Switch Google Account</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <p className="text-center text-xs text-indigo-950/60 font-semibold pt-4 relative z-10">
        SPM NIWAS Secure Campus Access
      </p>
    </section>
  );
};
