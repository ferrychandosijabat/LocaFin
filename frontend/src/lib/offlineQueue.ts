export const OFFLINE_QUEUE_KEY = "lokafin_offline_queue";

export interface OfflineMutationItem {
  idempotencyKey: string;
  path: string;
  method: "POST";
  body: Record<string, unknown>;
  label: string;
  createdAt: string;
}

export function generateIdempotencyKey(prefix = "tx"): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback for plain HTTP LAN contexts where randomUUID may be restricted
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function getOfflineQueue(): OfflineMutationItem[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutationItem[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items: OfflineMutationItem[]): void {
  try {
    if (items.length === 0) {
      localStorage.removeItem(OFFLINE_QUEUE_KEY);
    } else {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
    }
  } catch {
    // ignore storage quota errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("lokafin-offline-queue-updated"));
  }
}

export function enqueueOfflineMutation(item: OfflineMutationItem): void {
  const queue = getOfflineQueue();
  if (queue.some((q) => q.idempotencyKey === item.idempotencyKey)) {
    return;
  }
  queue.push(item);
  saveOfflineQueue(queue);
}

export function removeOfflineMutation(idempotencyKey: string): void {
  saveOfflineQueue(getOfflineQueue().filter((q) => q.idempotencyKey !== idempotencyKey));
}

export async function flushOfflineQueue(): Promise<{
  synced: number;
  remaining: number;
  authRequired: boolean;
}> {
  const queue = getOfflineQueue();
  if (queue.length === 0) {
    return { synced: 0, remaining: 0, authRequired: false };
  }

  let synced = 0;
  const remaining: OfflineMutationItem[] = [];
  let authRequired = false;

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    try {
      const res = await fetch(item.path, {
        method: item.method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": item.idempotencyKey,
        },
        body: JSON.stringify(item.body),
      });

      if (res.ok) {
        synced += 1;
        continue;
      }

      if (res.status === 401) {
        authRequired = true;
        remaining.push(...queue.slice(i));
        break;
      }

      // Drop unrecoverable 4xx validation errors so they don't wedge the queue forever
      if (res.status >= 400 && res.status < 500) {
        continue;
      }

      // 5xx server error: stop and retry later
      remaining.push(...queue.slice(i));
      break;
    } catch {
      // Network still down: keep this and subsequent items
      remaining.push(...queue.slice(i));
      break;
    }
  }

  saveOfflineQueue(remaining);
  return { synced, remaining: remaining.length, authRequired };
}
