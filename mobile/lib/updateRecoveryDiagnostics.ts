import { sanitizeErrorReport } from './sanitizeErrorReport';

export const RECOVERY_LOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RECOVERY_CODES = new Set(['JSRuntimeError', 'UpdateFailedToLoad', 'InitializationError', 'AssetsFailedToLoad']);

type NativeLog = {
  timestamp: number;
  message: string;
  level: string;
  code: string;
  updateId?: string;
  stacktrace?: string[];
};

/** Native recovery logs survive the JS crash; never retain their raw text. */
export function selectRecoveryDiagnostics(entries: NativeLog[], now: number, seen: Set<string>) {
  const selected = new Set<string>();
  return entries
    .filter(e => Number.isFinite(e.timestamp) && e.timestamp <= now && now - e.timestamp <= RECOVERY_LOG_MAX_AGE_MS)
    .filter(e => (e.level === 'fatal' || e.level === 'error') && RECOVERY_CODES.has(e.code))
    .sort((a, b) => b.timestamp - a.timestamp)
    .flatMap(e => {
      const updateId = /^[0-9a-f-]{36}$/i.test(e.updateId ?? '') ? e.updateId! : null;
      const key = `${e.timestamp}:${e.code}:${updateId ?? 'unknown'}`;
      if (seen.has(key) || selected.has(key)) return [];
      selected.add(key);
      return [{
        key,
        occurred_at: new Date(e.timestamp).toISOString(),
        ota_update_id: updateId,
        ...sanitizeErrorReport({
          error_name: 'ExpoUpdatesRecoveryError',
          message: `[${e.code}] ${e.message}`,
          stack: e.stacktrace?.join('\n') ?? null,
        }),
      }];
    })
    .slice(0, 3);
}
