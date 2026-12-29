import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { LogIn, LogOut, Moon, Sun } from 'lucide-react';
import { getProfileDisplayLabel } from '../lib/resumeGuards.ts';
import type { BaseResume, RegionCode, ScanScheduleHours, UserRole } from '../types.ts';

interface SettingsViewProps {
  user: User | null;
  userRole: UserRole;
  resumes: BaseResume[];
  onSignIn: () => void;
  onSignOut: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  defaultRegionOverride: 'AUTO' | RegionCode;
  onChangeDefaultRegion: (val: 'AUTO' | RegionCode) => void;
  scanScheduleHours: ScanScheduleHours;
  onChangeScanSchedule: (hours: ScanScheduleHours) => void;
  lastScanAtIso: string | null;
}

export function SettingsView({
  user,
  userRole,
  resumes,
  onSignIn,
  onSignOut,
  theme,
  onToggleTheme,
  defaultRegionOverride,
  onChangeDefaultRegion,
  scanScheduleHours,
  onChangeScanSchedule,
  lastScanAtIso,
}: SettingsViewProps) {
  const [serverHealth, setServerHealth] = useState<{
    geminiConfigured: boolean;
    webhookSecretConfigured: boolean;
    authRequired?: boolean;
    ownerAllowlistEnabled?: boolean;
  } | null>(null);

  useEffect(() => {
    if (userRole !== 'admin') {
      setServerHealth(null);
      return;
    }
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setServerHealth(d))
      .catch(() => setServerHealth(null));
  }, [userRole]);

  const webhookEndpoint =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/ingest/webhook`
      : '/api/ingest/webhook';

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Settings & Integrations
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Configure Firestore cloud persistence, theme preference, and external ingestion webhooks.
        </p>
      </div>

      {/* Account & Firestore Persistence */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Firebase Firestore Sync
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {user
                ? `Signed in as ${user.email} (${userRole === 'admin' ? 'Admin' : 'Standard User'}) — all resume profiles, jobs, evaluations, tailored drafts, and interview prep notes save privately to your account.`
                : 'Sign in with Google to access your private workspace.'}
            </p>
          </div>

          {user ? (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign in with Google
            </button>
          )}
        </div>
      </div>

      {/* Appearance & Routing Preferences */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        <div className="p-6 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Interface Theme
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Switch between dark developer mode and light review mode.
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5" />
                Switch to Light
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5" />
                Switch to Dark
              </>
            )}
          </button>
        </div>

        <div className="p-6 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Default Resume Profile Matching
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Auto-match compares incoming jobs against each profile's routing keywords and label.
            </p>
          </div>
          <select
            value={defaultRegionOverride}
            onChange={(e) =>
              onChangeDefaultRegion(e.target.value as 'AUTO' | RegionCode)
            }
            className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200"
          >
            <option value="AUTO">Auto-Match (Recommended)</option>
            {resumes.map((r) => (
              <option key={r.region} value={r.region}>
                Default to {getProfileDisplayLabel(r)}
              </option>
            ))}
          </select>
        </div>

        <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Gmail Alert Scan Schedule
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Reminder cadence checked while the app is open (scans run on demand in Import Jobs).
            </p>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              Last scan: {lastScanAtIso ? new Date(lastScanAtIso).toLocaleString() : 'Never recorded'}
            </p>
          </div>
          <select
            value={scanScheduleHours}
            onChange={(e) =>
              onChangeScanSchedule(Number(e.target.value) as ScanScheduleHours)
            }
            aria-label="Gmail alert scan schedule"
            className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 shrink-0"
          >
            <option value={0}>Manual only</option>
            <option value={24}>Every 24 hours</option>
            <option value={12}>Every 12 hours</option>
            <option value={6}>Every 6 hours</option>
          </select>
        </div>
      </div>

      {/* External Webhook / Apify Sync (Admin only) */}
      {userRole === 'admin' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                External Webhook / Apify Sync
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Admin-only endpoint for pushing scheduled job scraper JSON directly into the webhook queue.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              {serverHealth?.ownerAllowlistEnabled && (
                <span>Restricted Allowlist Active</span>
              )}
              {serverHealth?.ownerAllowlistEnabled && <span aria-hidden="true">·</span>}
              <span>
                {serverHealth?.webhookSecretConfigured
                  ? 'Webhook Secret Configured'
                  : 'Webhook Secret Unset'}
              </span>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-medium text-slate-700 dark:text-slate-300">
              Endpoint URL
            </div>
            <code className="block p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200 break-all">
              POST {webhookEndpoint}
            </code>
            <p className="text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
              Configure <span className="font-mono">INGEST_WEBHOOK_SECRET</span> in AI Studio Settings &gt; Secrets, then pass it in the <span className="font-mono">x-ingest-secret</span> HTTP header from Apify or n8n. Incoming payloads appear in the Import Jobs webhook queue until acknowledged.
            </p>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Account Access
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Your account has <span className="font-medium text-slate-700 dark:text-slate-200">Standard User</span> access. Your resumes, saved jobs, fit scores, tailored drafts, and interview prep notes are completely private to your login. Server webhook and provider settings are restricted to workspace admins.
          </p>
        </div>
      )}
    </div>
  );
}
