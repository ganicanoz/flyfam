import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

/** Approved crew-to-crew roster links hydrated from the server. */

export type DemoCrewPeer = {
  id: string;
  peerCrewId: string;
  name: string;
  airline: string;
  icao: string;
};

const PEERS_CACHE_PREFIX = 'flyfam.approved_crew_peers.v1.';
const cacheLoads = new Map<string, Promise<void>>();
const refreshes = new Map<string, Promise<void>>();
const generations = new Map<string, number>();

const DISMISSED_PEERS_KEY = 'flyfam.dismissed_crew_peers.v1';

let dismissedPeerIds = new Set<string>();
const dismissedListeners = new Set<() => void>();
/** userId → approved peers from DB */
let dbPeersByUserId = new Map<string, DemoCrewPeer[]>();
const peersListeners = new Set<() => void>();

function notifyDismissedPeersChanged() {
  dismissedListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  });
}

function notifyPeersChanged() {
  peersListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore
    }
  });
  notifyDismissedPeersChanged();
}

export function subscribeDismissedPeers(listener: () => void): () => void {
  dismissedListeners.add(listener);
  return () => {
    dismissedListeners.delete(listener);
  };
}

export function subscribeCrewPeers(listener: () => void): () => void {
  peersListeners.add(listener);
  return () => {
    peersListeners.delete(listener);
  };
}

let dismissedHydration: Promise<void> | null = null;

export function hydrateDismissedPeers(): Promise<void> {
  if (!dismissedHydration) dismissedHydration = loadDismissedPeers();
  return dismissedHydration;
}

async function persistDismissedPeers(): Promise<void> {
  try {
    await AsyncStorage.setItem(DISMISSED_PEERS_KEY, JSON.stringify([...dismissedPeerIds]));
  } catch {
    // ignore persist errors; in-memory state still applies this session
  }
}

async function loadDismissedPeers(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(DISMISSED_PEERS_KEY);
    if (!raw) {
      dismissedPeerIds = new Set();
      return;
    }
    const parsed = JSON.parse(raw) as unknown;
    dismissedPeerIds = new Set(
      Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [],
    );
  } catch {
    dismissedPeerIds = new Set();
  }
}

function generation(userId: string): number {
  return generations.get(userId) ?? 0;
}

function isPeer(value: unknown): value is DemoCrewPeer {
  if (!value || typeof value !== 'object') return false;
  const peer = value as Record<string, unknown>;
  return ['id', 'peerCrewId', 'name', 'airline', 'icao'].every((key) => typeof peer[key] === 'string');
}

async function loadCachedPeers(userId: string): Promise<void> {
  let pending = cacheLoads.get(userId);
  if (!pending) {
    const started = generation(userId);
    pending = (async () => {
      try {
        const raw = await AsyncStorage.getItem(PEERS_CACHE_PREFIX + userId);
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        if (generation(userId) === started && !dbPeersByUserId.has(userId) && Array.isArray(parsed)) {
          dbPeersByUserId.set(userId, parsed.filter(isPeer));
          notifyPeersChanged();
        }
      } catch { /* Cache failure must not block the server refresh. */ }
    })();
    cacheLoads.set(userId, pending);
  }
  await pending;
}

export async function clearCrewPeerCacheForUser(userId: string): Promise<void> {
  generations.set(userId, generation(userId) + 1);
  dbPeersByUserId.delete(userId);
  cacheLoads.delete(userId);
  notifyPeersChanged();
  await refreshes.get(userId);
  try { await AsyncStorage.removeItem(PEERS_CACHE_PREFIX + userId); } catch { /* best effort */ }
}

export async function hydrateCrewPeersFromServer(userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  const existing = refreshes.get(userId);
  if (existing) return existing;
  const started = generation(userId);
  const pending = refreshCrewPeers(userId, started).catch(() => {
    // Failed refresh retains the approved list, rather than interpreting failure as empty.
  });
  refreshes.set(userId, pending);
  try { await pending; } finally {
    if (refreshes.get(userId) === pending) refreshes.delete(userId);
  }
}

async function refreshCrewPeers(userId: string, started: number): Promise<void> {
  await hydrateDismissedPeers();
  await loadCachedPeers(userId);
  if (generation(userId) !== started) return;
  const { data: auth } = await supabase.auth.getSession();
  if (auth.session?.user.id !== userId) return;
  const { data, error } = await supabase.rpc('get_my_approved_crew_peers');
  if (error || generation(userId) !== started) return;
  const { data: currentAuth } = await supabase.auth.getSession();
  if (currentAuth.session?.user.id !== userId) return;
  let rows = (data ?? []) as Array<{
    link_id: string;
    peer_crew_id: string;
    peer_user_id: string | null;
    peer_full_name: string | null;
    company_name: string | null;
    airline_icao: string | null;
  }>;
  // Older builds only hid unlinked peers locally; the server link kept sending push.
  const staleDismissed = rows.filter((r) => dismissedPeerIds.has(`db-peer-${r.link_id}`));
  if (staleDismissed.length > 0) {
    const revoked = new Set<string>();
    for (const r of staleDismissed) {
      if (await revokeCrewPeerOnServer(r.peer_crew_id)) revoked.add(r.link_id);
    }
    if (revoked.size > 0) {
      dismissedPeerIds = new Set([...dismissedPeerIds].filter((id) => !revoked.has(id.replace(/^db-peer-/, ''))));
      await persistDismissedPeers();
      rows = rows.filter((r) => !revoked.has(r.link_id));
    }
  }
  const mapped: DemoCrewPeer[] = rows.map((r) => ({
    id: `db-peer-${r.link_id}`,
    peerCrewId: r.peer_crew_id,
    name: (r.peer_full_name || r.company_name || r.airline_icao || 'Crew').trim(),
    airline: (r.company_name || r.airline_icao || '').trim() || '—',
    icao: (r.airline_icao || '').trim().toUpperCase(),
  }));
  if (generation(userId) !== started) return;
  dbPeersByUserId.set(userId, mapped);
  notifyPeersChanged();
  try { await AsyncStorage.setItem(PEERS_CACHE_PREFIX + userId, JSON.stringify(mapped)); } catch { /* memory remains usable */ }
}

export async function dismissDemoPeer(peerId: string): Promise<void> {
  if (!peerId || dismissedPeerIds.has(peerId)) return;
  dismissedPeerIds = new Set(dismissedPeerIds);
  dismissedPeerIds.add(peerId);
  notifyDismissedPeersChanged();
  await persistDismissedPeers();
}

async function revokeCrewPeerOnServer(peerCrewId: string): Promise<boolean> {
  const { error } = await supabase.rpc('unfollow_crew_peer', { p_peer_crew_id: peerCrewId });
  if (error) {
    console.warn('[crewPeers] unfollow failed', error.message);
    return false;
  }
  return true;
}

/**
 * Stop following a crew peer on the server (roster access + push). Offline / RPC failure:
 * hide locally; the next hydrate retries the server revoke.
 */
export async function unfollowCrewPeer(
  userId: string | null | undefined,
  peer: Pick<DemoCrewPeer, 'id' | 'peerCrewId'>,
): Promise<void> {
  if (!(await revokeCrewPeerOnServer(peer.peerCrewId))) {
    await dismissDemoPeer(peer.id);
    return;
  }
  if (userId) {
    const current = dbPeersByUserId.get(userId) ?? [];
    const remaining = current.filter((p) => p.id !== peer.id);
    dbPeersByUserId.set(userId, remaining);
    try { await AsyncStorage.setItem(PEERS_CACHE_PREFIX + userId, JSON.stringify(remaining)); } catch { /* best effort */ }
  }
  notifyPeersChanged();
}

export function demoPeersForUser(userId: string | null | undefined): DemoCrewPeer[] {
  if (!userId) return [];
  const fromDb = dbPeersByUserId.get(userId) ?? [];
  return fromDb.filter((p) => !dismissedPeerIds.has(p.id));
}

/** Avatar/chip initials derived from the approved peer display name. */
export function peerInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase();
}

/** Compact tab label derived from the approved peer display name. */
export function peerTabShortLabel(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) {
    const one = parts[0]!;
    return one.length > 8 ? `${one.slice(0, 7)}.` : one;
  }
  return `${parts[0]} ${parts[parts.length - 1]!.charAt(0)}.`;
}

/** Tab badge: tek kelime kısaysa isim, değilse baş harf. */
export function peerTabBadgeLabel(fullName: string): { initial: string; shortName: string } {
  return {
    initial: peerInitials(fullName),
    shortName: peerTabShortLabel(fullName),
  };
}
