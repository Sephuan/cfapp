import { useSyncExternalStore } from "react";
import type { Contest } from "../api";

export type ContestTimeDisplay = "off" | "upcoming" | "all";

const STORAGE_KEY = "cfapp:contest-time-display";
const DEFAULT_DISPLAY: ContestTimeDisplay = "upcoming";
const listeners = new Set<() => void>();

function isContestTimeDisplay(value: string | null): value is ContestTimeDisplay {
  return value === "off" || value === "upcoming" || value === "all";
}

export function readContestTimeDisplay(): ContestTimeDisplay {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isContestTimeDisplay(value) ? value : DEFAULT_DISPLAY;
  } catch {
    return DEFAULT_DISPLAY;
  }
}

let current = readContestTimeDisplay();

export function getContestTimeDisplay(): ContestTimeDisplay {
  return current;
}

export function storeContestTimeDisplay(value: ContestTimeDisplay): void {
  current = value;
  try { localStorage.setItem(STORAGE_KEY, value); } catch {}
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useContestTimeDisplay(): ContestTimeDisplay {
  return useSyncExternalStore(subscribe, getContestTimeDisplay, () => DEFAULT_DISPLAY);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Format a contest's Unix start time in the user's local timezone. The compact
 * form intentionally omits the year: upcoming contests include the time of
 * day, while started contests use the date only.
 */
export function formatContestStartTime(
  startTimeSeconds: number,
  display: ContestTimeDisplay,
  nowMs = Date.now(),
): string | null {
  if (display === "off") return null;
  const seconds = Number(startTimeSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const timestamp = seconds * 1000;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  const upcoming = timestamp > nowMs;
  if (display === "upcoming" && !upcoming) return null;
  const dateText = `${date.getMonth() + 1}-${date.getDate()}`;
  if (!upcoming) return dateText;
  return `${dateText} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function contestStartMs(contest: Contest): number | null {
  const seconds = Number(contest.startTimeSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const timestamp = seconds * 1000;
  return Number.isFinite(timestamp) ? timestamp : null;
}

/** Keep upcoming contests together, then show the newest historical contests. */
export function compareContestsForDisplay(a: Contest, b: Contest, nowMs = Date.now()): number {
  const aStart = contestStartMs(a);
  const bStart = contestStartMs(b);
  const aUpcoming = a.phase === "BEFORE" && (aStart === null || aStart > nowMs);
  const bUpcoming = b.phase === "BEFORE" && (bStart === null || bStart > nowMs);
  if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;

  if (aStart !== null && bStart !== null && aStart !== bStart) {
    return aUpcoming ? aStart - bStart : bStart - aStart;
  }
  if (aStart !== null || bStart !== null) return aStart !== null ? -1 : 1;
  return b.id - a.id;
}
