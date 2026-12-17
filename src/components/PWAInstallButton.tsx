import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { normalizeAppName } from '../utils/branding';

interface PWAInstallButtonProps {
  appName?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ appName = 'Swagat' }) => {
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [iosHelpOpen, setIosHelpOpen] = useState(false);
  const cleanName = normalizeAppName(appName);

  if (isInstalled || (!canInstall && !isIOS)) return null;

  const handleClick = async () => {
    if (canInstall) {
      await promptInstall();
    } else if (isIOS) {
      setIosHelpOpen((prev) => !prev);
    }
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={handleClick}
        aria-label={`Install ${cleanName} App`}
        title={`Install ${cleanName} on Phone`}
        className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-xs transition whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install</span>
      </button>

      {iosHelpOpen && (
        <div className="absolute right-0 top-12 w-72 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-4 z-50 space-y-2 text-sm text-slate-700 dark:text-slate-200">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900 dark:text-slate-100">
              Install on iPhone
            </span>
            <button
              type="button"
              onClick={() => setIosHelpOpen(false)}
              aria-label="Close install instructions"
              className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="leading-relaxed">
            Tap the Safari <Share className="inline w-4 h-4 text-blue-600 dark:text-blue-400 mx-0.5" />{' '}
            <strong>Share</strong> button, then tap <strong>Add to Home Screen</strong> to enable
            background gate notifications.
          </p>
        </div>
      )}
    </div>
  );
};
