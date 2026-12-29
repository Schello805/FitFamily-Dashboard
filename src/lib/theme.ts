import { DEFAULT_DISPLAY_SETTINGS, type DisplaySettings } from "./display-settings-shared";
import { isWithinNightWindow } from "./display-time";
import { getTimes } from "suncalc";

export type ThemeSetting = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";
export const THEME_STORAGE_KEY = "fitfamily-theme";

// Representative locations for the time zones in the display settings.
const locations: Record<string, [number, number]> = {
  "Europe/Berlin": [49.153, 10.552], // Bechhofen, same as the weather display
  "Europe/London": [51.51, -0.13], "Europe/Paris": [48.86, 2.35],
  "Europe/Vienna": [48.21, 16.37], "Europe/Zurich": [47.38, 8.54],
  "Europe/Istanbul": [41.01, 28.98], UTC: [51.48, 0],
  "America/New_York": [40.71, -74.01], "America/Los_Angeles": [34.05, -118.24],
  "Asia/Tokyo": [35.68, 139.69], "Australia/Sydney": [-33.87, 151.21]
};

export function automaticTheme(clock: Date, settings = DEFAULT_DISPLAY_SETTINGS): ResolvedTheme {
  const place = locations[settings.timeZone];
  if (place) {
    const { sunrise, sunset } = getTimes(clock, ...place);
    if (Number.isFinite(+sunrise) && Number.isFinite(+sunset)) {
      return clock >= sunrise && clock < sunset ? "light" : "dark";
    }
  }
  return isWithinNightWindow(clock, settings.nightStartTime, settings.nightEndTime, settings.timeZone) ? "dark" : "light";
}

function cachedDisplaySettings(): DisplaySettings {
  try { return { ...DEFAULT_DISPLAY_SETTINGS, ...JSON.parse(localStorage.getItem("fitfamily_display_settings") || "{}") }; }
  catch { return DEFAULT_DISPLAY_SETTINGS; }
}

export function cacheDisplaySettings(settings: DisplaySettings) {
  try { localStorage.setItem("fitfamily_display_settings", JSON.stringify(settings)); } catch {}
  applyTheme(getStoredThemeSetting());
}

export function getSystemPreference(): ResolvedTheme {
  if (typeof window === "undefined") return automaticTheme(new Date());
  try { return automaticTheme(new Date(), cachedDisplaySettings()); } catch { return automaticTheme(new Date()); }
}

export function getStoredThemeSetting(): ThemeSetting {
  if (typeof window === "undefined") return "system";
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === "light" || val === "dark" || val === "system") return val;
  } catch {}
  return "system";
}

export function resolveTheme(setting: ThemeSetting): ResolvedTheme {
  if (setting === "system") {
    return getSystemPreference();
  }
  return setting;
}

export function applyTheme(setting: ThemeSetting): ResolvedTheme {
  const resolved = resolveTheme(setting);
  if (typeof document !== "undefined") {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, setting);
    } catch {}

    document.documentElement.setAttribute("data-theme", resolved);
    document.documentElement.setAttribute("data-theme-setting", setting);

    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("fitfamily-theme-change", {
          detail: { setting, resolved }
        })
      );
    }
  }
  return resolved;
}

export function getNextThemeSetting(current: ThemeSetting): ThemeSetting {
  const cycle: ThemeSetting[] = ["system", "light", "dark"];
  const idx = cycle.indexOf(current);
  return cycle[(idx + 1) % cycle.length];
}

export function subscribeTheme(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  const handleCustom = () => callback();
  const handleStorage = (e: StorageEvent) => {
    if (e.key === THEME_STORAGE_KEY) {
      applyTheme(getStoredThemeSetting());
      callback();
    }
  };

  window.addEventListener("fitfamily-theme-change", handleCustom);
  window.addEventListener("storage", handleStorage);

  const refresh = () => {
    if (getStoredThemeSetting() === "system") {
      applyTheme("system");
      callback();
    }
  };

  const timer = window.setInterval(refresh, 30_000);

  return () => {
    window.removeEventListener("fitfamily-theme-change", handleCustom);
    window.removeEventListener("storage", handleStorage);
    window.clearInterval(timer);
  };
}
