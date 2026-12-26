import { SEED_STATE } from '../data/seedData';
import { RESOURCE_KEYS } from '../types';
import type { AppState } from '../types';

const STORAGE_KEY = 'reliefflow_ai_state_v1';

export function loadAppState(): AppState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(SEED_STATE);

    const parsed = JSON.parse(raw) as Partial<AppState>;
    if (
      !parsed ||
      !Array.isArray(parsed.locations) ||
      !Array.isArray(parsed.centers) ||
      !parsed.inventory
    ) {
      return structuredClone(SEED_STATE);
    }

    for (const key of RESOURCE_KEYS) {
      const item = parsed.inventory[key];
      if (
        !item ||
        typeof item.available !== 'number' ||
        typeof item.distributed !== 'number'
      ) {
        return structuredClone(SEED_STATE);
      }
    }

    return {
      locations: parsed.locations,
      centers: parsed.centers,
      facilities: Array.isArray(parsed.facilities)
        ? parsed.facilities
        : structuredClone(SEED_STATE.facilities),
      inventory: parsed.inventory,
      dispatchHistory: Array.isArray(parsed.dispatchHistory)
        ? parsed.dispatchHistory
        : [],
    };
  } catch {
    return structuredClone(SEED_STATE);
  }
}

export function saveAppState(state: AppState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function clearAppState(): AppState {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  return structuredClone(SEED_STATE);
}
