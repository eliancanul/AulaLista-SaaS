import { useEffect, useState } from "react";

export type AppearancePreference = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export const APPEARANCE_STORAGE_KEY = "acenta:appearance";

const listeners = new Set<() => void>();

function readStoredPreference(): AppearancePreference {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw === "dark" || raw === "light" || raw === "system") return raw;
  } catch {
    // Ignore storage unavailability (private contexts or SSR)
  }
  return "dark";
}

let currentPreference: AppearancePreference =
  typeof window !== "undefined" ? readStoredPreference() : "dark";

export function resolveTheme(
  preference: AppearancePreference,
  prefersDark: boolean,
): ResolvedTheme {
  if (preference === "system") {
    return prefersDark ? "dark" : "light";
  }
  return preference;
}

function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function applyThemeToDocument(preference: AppearancePreference): ResolvedTheme {
  const resolved = resolveTheme(preference, systemPrefersDark());
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.appearance = preference;
    root.classList.toggle("dark", resolved === "dark");
    root.classList.toggle("light", resolved === "light");
    root.style.colorScheme = resolved;
  }
  return resolved;
}

export function getAppearancePreference(): AppearancePreference {
  return currentPreference;
}

export function setAppearancePreference(next: AppearancePreference): ResolvedTheme {
  currentPreference = next;
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, next);
  } catch {
    // Non-private preference; ignore if storage is disabled
  }
  const resolved = applyThemeToDocument(next);
  for (const listener of listeners) listener();
  return resolved;
}

export function initAppearance(): ResolvedTheme {
  currentPreference =
    typeof window !== "undefined" ? readStoredPreference() : "dark";
  return applyThemeToDocument(currentPreference);
}

export function useAppearance(): {
  preference: AppearancePreference;
  resolved: ResolvedTheme;
  setPreference: (next: AppearancePreference) => void;
} {
  const [preference, setPrefState] = useState<AppearancePreference>(() => {
    const pref = getAppearancePreference();
    applyThemeToDocument(pref);
    return pref;
  });
  const [resolved, setResolved] = useState<ResolvedTheme>(() =>
    resolveTheme(preference, systemPrefersDark()),
  );

  useEffect(() => {
    const sync = () => {
      const pref = getAppearancePreference();
      setPrefState(pref);
      setResolved(applyThemeToDocument(pref));
    };
    listeners.add(sync);
    sync();

    const mq =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    const onMediaChange = () => {
      if (getAppearancePreference() === "system") {
        setResolved(applyThemeToDocument("system"));
      }
    };
    mq?.addEventListener?.("change", onMediaChange);
    return () => {
      listeners.delete(sync);
      mq?.removeEventListener?.("change", onMediaChange);
    };
  }, []);

  return {
    preference,
    resolved,
    setPreference: (next: AppearancePreference) => {
      setAppearancePreference(next);
    },
  };
}

export const APPEARANCE_LABELS: Record<AppearancePreference, string> = {
  dark: "Oscuro",
  light: "Claro",
  system: "Según el sistema",
};
