import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 px-4 py-2 text-sm font-semibold text-amber-900 dark:text-amber-200 flex items-center justify-center gap-2 shrink-0"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Offline mode — showing cached gate data until reconnected.</span>
    </div>
  );
};
