// Double-click timing and tolerance rect matching (#179).

export type DoubleClickSettings = { intervalMs: number; width: number; height: number };

export const DEFAULT_DOUBLE_CLICK: DoubleClickSettings = { intervalMs: 500, width: 4, height: 4 };

let current = DEFAULT_DOUBLE_CLICK;
let loading: Promise<void> | null = null;
let settingsLoader: (() => Promise<DoubleClickSettings | null>) | null = null;

/** Register a host loader for system double-click settings without coupling core to IPC. */
export function registerDoubleClickLoader(loader: () => Promise<DoubleClickSettings | null>) {
  settingsLoader = loader;
}

export const doubleClickSettings = () => current;

export function loadDoubleClickSettings(): Promise<void> {
  if (!settingsLoader) return Promise.resolve();
  loading ??= settingsLoader().then(
    (settings) => {
      current = settings ?? DEFAULT_DOUBLE_CLICK;
    },
    () => {
      current = DEFAULT_DOUBLE_CLICK;
    },
  );
  return loading;
}

/** Reset cached settings for tests while keeping any registered loader. */
export function resetDoubleClickSettings() {
  current = DEFAULT_DOUBLE_CLICK;
  loading = null;
}

export type Press = { at: number; x: number; y: number };

/**
 * Determine whether `press` is the second click of a double-click starting at `first`
 * within the system interval and physical-pixel bounding box.
 */
export function isSecondPress(first: Press, press: Press, settings: DoubleClickSettings, dpr: number): boolean {
  return (
    press.at - first.at <= settings.intervalMs &&
    Math.abs(press.x - first.x) * dpr <= settings.width / 2 &&
    Math.abs(press.y - first.y) * dpr <= settings.height / 2
  );
}
