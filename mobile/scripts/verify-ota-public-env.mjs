#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/** Validate only public client settings; never print their values. */
export function validateOtaPublicEnv(env) {
  const errors = [];
  const url = String(env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim();
  const key = String(env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
  if (!url) errors.push('EXPO_PUBLIC_SUPABASE_URL is missing');
  else {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) errors.push('EXPO_PUBLIC_SUPABASE_URL must be an HTTPS service URL');
    } catch { errors.push('EXPO_PUBLIC_SUPABASE_URL is invalid'); }
  }
  if (!key) errors.push('EXPO_PUBLIC_SUPABASE_ANON_KEY is missing');
  else if (!key.startsWith('sb_publishable_')) {
    try {
      const parts = key.split('.');
      const payload = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString());
      if (parts.length !== 3 || payload.role !== 'anon') throw Error('not an anon token');
    } catch { errors.push('EXPO_PUBLIC_SUPABASE_ANON_KEY must be a public anon/publishable key'); }
  }
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = validateOtaPublicEnv(process.env);
  if (errors.length) {
    console.error('[ota-env] Refusing publish: ' + errors.join('; '));
    process.exitCode = 1;
  } else console.log('[ota-env] Required public Supabase settings passed presence/format checks (values hidden).');
}
