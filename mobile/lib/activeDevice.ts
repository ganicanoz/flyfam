import { Alert } from 'react-native';
import { FunctionsHttpError } from '@supabase/supabase-js';
import i18n from './i18n';
import { getOrCreateInstallId } from './installId';
import { supabase } from './supabase';

export type ActiveDeviceAssertResult =
  | { ok: true; active: true; pending_register?: boolean }
  | { ok: false; code: 'other_device_active' | 'error' };

type DeviceContext = { userId: string; installId: string; generation: number };
let generation = 0;
let registerInFlight: { context: DeviceContext; promise: Promise<boolean> } | null = null;
let lastRegistered: DeviceContext | null = null;

function sameContext(a: DeviceContext | null, b: DeviceContext): boolean {
  return !!a && a.userId === b.userId && a.installId === b.installId && a.generation === b.generation;
}

async function deviceContext(expectedUserId?: string): Promise<DeviceContext | null> {
  const started = generation;
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId || (expectedUserId && userId !== expectedUserId)) return null;
  const installId = await getOrCreateInstallId();
  if (started !== generation) return null;
  return { userId, installId, generation: started };
}

async function stillCurrent(context: DeviceContext): Promise<boolean> {
  if (context.generation !== generation) return false;
  const { data } = await supabase.auth.getSession();
  return context.generation === generation && data.session?.user.id === context.userId;
}

async function readFunctionsErrorBody(error: unknown): Promise<{ status?: number; code?: string }> {
  if (!(error instanceof FunctionsHttpError)) return {};
  const context = error.context as Response | undefined;
  const status = context?.status;
  try {
    const body = (await context?.clone?.().json?.()) as { code?: string } | undefined;
    return { status, code: body?.code };
  } catch {
    return { status };
  }
}

export async function registerActiveDevice(expectedUserId?: string): Promise<boolean> {
  try {
    const context = await deviceContext(expectedUserId);
    if (!context) return false;
    if (sameContext(registerInFlight?.context ?? null, context)) return registerInFlight!.promise;
    if (sameContext(lastRegistered, context)) return true;
    const attempt = { context, promise: Promise.resolve(false) };
    attempt.promise = (async () => {
      try {
        if (!(await stillCurrent(context))) return false;
        const { data, error } = await supabase.functions.invoke('register-active-device', {
          body: { action: 'register', install_id: context.installId },
        });
        if (error || data?.ok !== true || !(await stillCurrent(context))) return false;
        lastRegistered = context;
        return true;
      } catch {
        return false;
      } finally {
        if (registerInFlight === attempt) registerInFlight = null;
      }
    })();
    registerInFlight = attempt;
    return attempt.promise;
  } catch {
    return false;
  }
}

export async function assertActiveDevice(expectedUserId?: string): Promise<ActiveDeviceAssertResult> {
  try {
    const context = await deviceContext(expectedUserId);
    if (!context) return { ok: false, code: 'error' };
    const pending = registerInFlight;
    if (sameContext(pending?.context ?? null, context) && !(await pending!.promise)) {
      return { ok: false, code: 'error' };
    }
    if (!(await stillCurrent(context))) return { ok: false, code: 'error' };
    const { data, error } = await supabase.functions.invoke('register-active-device', {
      body: { action: 'assert', install_id: context.installId },
    });
    if (!(await stillCurrent(context))) return { ok: false, code: 'error' };
    if (error) {
      const parsed = await readFunctionsErrorBody(error);
      if (!(await stillCurrent(context))) return { ok: false, code: 'error' };
      if (parsed.status === 409 || parsed.code === 'other_device_active') {
        return { ok: false, code: 'other_device_active' };
      }
      // Network / function missing: do not kick user offline.
      console.warn('[activeDevice] assert', error.message);
      return { ok: true, active: true };
    }
    const body = (data ?? {}) as {
      ok?: boolean;
      code?: string;
      pending_register?: boolean;
    };
    if (body.code === 'other_device_active') {
      return { ok: false, code: 'other_device_active' };
    }
    if (body.ok === false) {
      return { ok: false, code: 'error' };
    }
    if (body.pending_register) {
      void registerActiveDevice(context.userId);
    }
    return { ok: true, active: true, pending_register: !!body.pending_register };
  } catch (e) {
    console.warn('[activeDevice] assert', e);
    return { ok: true, active: true };
  }
}

/** Sign out locally and show the other-device message (caller supplies signOut). */
export async function kickForOtherDevice(signOut: () => Promise<void>): Promise<void> {
  resetActiveDeviceCache();
  await signOut();
  Alert.alert(i18n.t('auth.otherDeviceTitle'), i18n.t('auth.otherDeviceMessage'));
}

export function resetActiveDeviceCache(): void {
  generation += 1;
  lastRegistered = null;
  registerInFlight = null;
}
