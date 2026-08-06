export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 5;

export const HOST_ZOOM_STORAGE_KEY = "cfapp:zoom:host";

export function frameZoomStorageKey(frameId: string): string {
  return `cfapp:zoom:frame:${frameId}`;
}

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, value)) * 1_000_000) / 1_000_000;
}

export function readStoredZoom(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw.trim() === "") return 1;
    return clampZoom(Number(raw));
  } catch {
    return 1;
  }
}

export function writeStoredZoom(key: string, value: number): number {
  const zoom = clampZoom(value);
  try { localStorage.setItem(key, String(zoom)); } catch {}
  return zoom;
}
