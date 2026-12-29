import { create } from "zustand";
import { useEffect, type CSSProperties } from "react";
import { getWindowLabel, hasTauri, invoke, windowMonitor } from "../lib/bridge";
import { useDisplaysVersion } from "../lib/runtime";

export type ModuleKey = "wallpaper" | "clock" | "notch" | "todo" | "statusbar" | "lyrics";

/** Typeface choice shared by every module's Typography setting. */
export type FontStyle =
  | "theme"
  | "sans"
  | "serif"
  | "rounded"
  | "condensed"
  | "mono"
  | "display"
  | "elegant"
  | "handwritten"
  | "technical";

export const FONT_OPTIONS: { value: FontStyle; label: string }[] = [
  { value: "theme", label: "theme default" },
  { value: "sans", label: "sans (Segoe UI)" },
  { value: "serif", label: "serif (Georgia)" },
  { value: "rounded", label: "rounded (Trebuchet)" },
  { value: "condensed", label: "condensed (Arial Narrow)" },
  { value: "mono", label: "monospace (Cascadia)" },
  { value: "display", label: "display (Impact)" },
  { value: "elegant", label: "elegant serif (Palatino)" },
  { value: "handwritten", label: "handwritten (Segoe Script)" },
  { value: "technical", label: "technical (Cascadia Code)" },
];

/** Installed Windows stacks for each choice; `theme` keeps the app font. */
export const FONT_STACKS: Record<FontStyle, string> = {
  theme: "",
  sans: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  rounded: '"Segoe UI Variable Display", "Trebuchet MS", "Nunito", sans-serif',
  condensed: '"Segoe UI Variable Text", "Arial Narrow", "Roboto Condensed", sans-serif',
  mono: '"Cascadia Mono", Consolas, "Courier New", monospace',
  display: 'Impact, Haettenschweiler, "Arial Black", sans-serif',
  elegant: '"Palatino Linotype", "Book Antiqua", Georgia, serif',
  handwritten: '"Segoe Script", "Comic Sans MS", cursive',
  technical: '"Cascadia Code", Consolas, "Courier New", monospace',
};

/** Inline style carrying a module's chosen typeface as `--module-font`. */
export function moduleFontStyle(font: FontStyle | undefined): CSSProperties {
  const stack = FONT_STACKS[font ?? "theme"];
  return stack ? ({ "--module-font": stack } as CSSProperties) : ({} as CSSProperties);
}

/** Per-module native window behavior. */
export interface WindowConf {
  level: "bottommost" | "normal" | "topmost";
  /** Target display origin (null = primary). */
  monitor: { x: number; y: number } | null;
  /** Additional displays that duplicate this module's window. */
  extraMonitors: { x: number; y: number }[];
  /** Manual position in logical px within the chosen display. */
  x: number | null;
  y: number | null;
  clickThrough: boolean;
  draggable: boolean;
  /** Window size multiplier of the module's default size. */
  capacity: { width: number; height: number };
}

function windowConf(level: WindowConf["level"]): WindowConf {
  return {
    level,
    monitor: null,
    extraMonitors: [],
    x: null,
    y: null,
    clickThrough: false,
    draggable: true,
    capacity: { width: 1, height: 1 },
  };
}

export type NotchWidgetKey =
  | "run"
  | "media"
  | "musicLights"
  | "monitors"
  | "timer"
  | "bluetooth"
  | "clipboard"
  | "shortcuts"
  | "volume"
  | "shelf"
  | "downloads"
  | "cloak"
  | "weather"
  | "forecast"
  | "edgeLight";

export const NOTCH_MODULE_LABELS: Record<NotchWidgetKey, string> = {
  run: "Run launcher",
  media: "Now playing",
  musicLights: "Music lights",
  monitors: "System stats",
  timer: "Focus timer",
  bluetooth: "Bluetooth devices",
  clipboard: "Clipboard history",
  shortcuts: "Quick shortcuts",
  volume: "Volume mixer",
  shelf: "Drop shelf",
  downloads: "Download progress",
  cloak: "Invisibility cloak",
  weather: "Weather",
  forecast: "Weather forecast",
  edgeLight: "Edge light",
};

export const DEFAULT_NOTCH_MODULE_ORDER: NotchWidgetKey[] = [
  "run",
  "media",
  "musicLights",
  "volume",
  "shelf",
  "downloads",
  "monitors",
  "weather",
  "forecast",
  "timer",
  "bluetooth",
  "clipboard",
  "shortcuts",
  "cloak",
  "edgeLight",
];

export interface WallpaperEntry {
  name: string;
  path: string;
  kind: "image" | "video" | "web";
}

/** Per-wallpaper visual and playback adjustments, keyed by source path. */
export interface WallpaperLook {
  /** Color saturation in percent (100 = unchanged). */
  saturation: number;
  /** Gamma exponent (1 = unchanged, lower brightens, higher darkens). */
  gamma: number;
  /** Hue rotation in degrees (0 = unchanged). */
  hue: number;
  /** Playback-speed multiplier for video wallpapers (1 = unchanged). */
  speed: number;
}

export const DEFAULT_WALLPAPER_LOOK: WallpaperLook = {
  saturation: 100,
  gamma: 1,
  hue: 0,
  speed: 1,
};

export function getWallpaperLook(
  looks: Record<string, WallpaperLook> | undefined,
  path: string,
): WallpaperLook {
  return { ...DEFAULT_WALLPAPER_LOOK, ...(looks?.[path] ?? {}) };
}

export interface Settings {
  theme: "dark" | "light";
  language: "en" | "cs";
  accent: string;
  launchOnStartup: boolean;
  modules: Record<ModuleKey, boolean>;
  moduleOrder: ModuleKey[];
  clock: {
    layout: "digital" | "analog" | "minimal";
    format12h: boolean;
    timezone: string | null;
    showDate: boolean;
    showSeconds: boolean;
    showYear: boolean;
    /** Typeface for the clock's text. */
    font: FontStyle;
    /** Background transparency in percent (0 = solid, 100 = invisible). */
    bgTransparency: number;
    /** Main text colour; empty = follow the theme (adapts to the background). */
    textColor: string;
    win: WindowConf;
  };
  wallpaper: {
    kind: "none" | "image" | "video" | "web";
    path: string;
    library: WallpaperEntry[];
    /** Per-wallpaper adjustments keyed by source path. */
    looks: Record<string, WallpaperLook>;
    /** Per-display overrides keyed by that display's origin ("<x>,<y>"). */
    displays: Record<string, { path: string; kind: "image" | "video" | "web" }>;
    win: WindowConf;
    fit: "cover" | "contain" | "fill";
    scale: number;
    offsetX: number;
    offsetY: number;
    playbackRate: number;
    volume: number;
    muted: boolean;
    pauseWhen: "off" | "maximized" | "fullscreen";
    pauseOnBattery: boolean;
    muteWithMedia: boolean;
    /** Loop video wallpapers (off = play once and hold the last frame). */
    loop: boolean;
  };
  notch: {
    widgets: Record<NotchWidgetKey, boolean>;
    moduleOrder: NotchWidgetKey[];
    moduleScale: Record<NotchWidgetKey, number>;
    shortcuts: { name: string; target: string; icon: string }[];
    /** Files and text snippets parked in the drop shelf. */
    shelf: { id: string; name: string; target: string; kind: "file" | "text" }[];
    /** Empty uses approximate network location; otherwise a city or "lat,lon". */
    weatherLocation: string;
    weatherUnit: "c" | "f";
    /** Hide the clock, to-do and status bar until the cloak is lifted. */
    cloakActive: boolean;
    /** Show the full-screen edge glow overlay. */
    edgeLightActive: boolean;
    layout: "notch" | "bar";
    placement:
      | "top-left"
      | "top-center"
      | "top-right"
      | "bottom-left"
      | "bottom-center"
      | "bottom-right";
    length: number;
    thickness: number;
    collapsed: {
      showName: boolean;
      showClock: boolean;
      showTimer: boolean;
      showMem: boolean;
      showNet: boolean;
      showMedia: boolean;
    };
    animation: { hoverDelay: number; closeDelay: number };
    /** Open the panel on hover; off = click the strip instead. */
    openOnHover: boolean;
    /** Hide the strip while a fullscreen app is in front. */
    hideOnFullscreen: boolean;
    /** Focus-timer preset buttons, in minutes. */
    timerPresets: number[];
    /** Typeface for the notch's text. */
    font: FontStyle;
    /** Background transparency in percent (0 = solid, 100 = invisible). */
    bgTransparency: number;
    /** Main text colour; empty = follow the theme (adapts to the background). */
    textColor: string;
    win: WindowConf;
  };
  todo: {
    categories: string[];
    sort: "smart" | "created";
    defaultPriority: "low" | "medium" | "high";
    /** Typeface for the to-do widget's text. */
    font: FontStyle;
    /** Background transparency in percent (0 = solid, 100 = invisible). */
    bgTransparency: number;
    /** Main text colour; empty = follow the theme (adapts to the background). */
    textColor: string;
    win: WindowConf;
  };
  lyrics: {
    /** Show the track title above the lyric lines. */
    showTitle: boolean;
    /** Show the artist name next to the title. */
    showArtist: boolean;
    /** Text alignment of the lyric lines. */
    align: "left" | "center";
    /** Visible lyric lines: 1 = karaoke line, 3 = current with context. */
    lines: 1 | 3;
    /** Fill the display chosen for this module with a fullscreen stage. */
    fullscreen: boolean;
    /** Lyric font size in percent of the default. */
    fontScale: number;
    /** Sync offset in milliseconds (+ = lines appear later). */
    offsetMs: number;
    /** Emoji after evocative words (love ❤️, fire 🔥, rain 🌧️…). */
    wordEmoji: boolean;
    /** Animate the words in and make emoji pop up over the text. */
    animation: boolean;
    /** Colours, font and spacing of the lyric lines. */
    style: {
      /** Highlighted line colour; empty = theme foreground. */
      activeColor: string;
      /** Other lines' colour; empty = faded theme foreground. */
      idleColor: string;
      fontFamily: FontStyle;
      fontWeight: 400 | 500 | 600 | 700 | 800;
      italic: boolean;
      uppercase: boolean;
      /** Soft glow behind the highlighted line. */
      glow: boolean;
      /** Colour of the light behind the card; empty = accent. */
      glowColor: string;
      /** Background glow strength, 0–100. */
      glowIntensity: number;
      /** Letter spacing in 1/100 em (-1 = -0.01em). */
      letterSpacing: number;
      /** Extra space between words in 1/100 em. */
      wordSpacing: number;
      /** Line height in percent (130 = 1.3×). */
      lineHeight: number;
      /** Shadow/outline treatment behind the lyric text. */
      textEffect: "none" | "soft" | "hard" | "outline" | "neon" | "emboss";
      /** Strength of the text effect, 0–100. */
      effectIntensity: number;
      /** Highlighted line size relative to the others, in percent. */
      activeScale: number;
    };
    /** Background transparency in percent (0 = solid, 100 = invisible). */
    bgTransparency: number;
    /** Main text colour; empty = follow the theme (adapts to the background). */
    textColor: string;
    win: WindowConf;
  };
  statusbar: {
    placement: "top" | "bottom";
    thickness: number;
    inset: number;
    /** Typeface for the bar's text. */
    font: FontStyle;
    chips: {
      cpu: boolean;
      ram: boolean;
      disk: boolean;
      temp: boolean;
      net: boolean;
      volume: boolean;
      uptime: boolean;
      battery: boolean;
      window: boolean;
      media: boolean;
      clock: boolean;
      bluetooth: boolean;
      downloads: boolean;
      weather: boolean;
    };
    showDate: boolean;
    showSeconds: boolean;
    weatherLocation: string;
    weatherUnit: "c" | "f";
    /** Hide the bar while a fullscreen app is in front. */
    hideOnFullscreen: boolean;
    /** Background transparency in percent (0 = solid, 100 = invisible). */
    bgTransparency: number;
    /** Main text colour; empty = follow the theme (adapts to the background). */
    textColor: string;
    win: WindowConf;
  };
  hotkey: { enabled: boolean; combo: string };
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "dark",
  language: "en",
  accent: "#6c7bff",
  launchOnStartup: false,
  hotkey: { enabled: true, combo: "" },
  modules: { wallpaper: false, clock: true, notch: true, todo: true, statusbar: false, lyrics: true },
  moduleOrder: ["notch", "statusbar", "clock", "todo", "lyrics", "wallpaper"],
  clock: {
    layout: "digital",
    format12h: false,
    timezone: null,
    showDate: true,
    showSeconds: false,
    showYear: false,
    font: "theme",
    bgTransparency: 22,
    textColor: "",
    win: windowConf("topmost"),
  },
  wallpaper: {
    kind: "none",
    path: "",
    library: [],
    looks: {},
    displays: {},
    win: windowConf("bottommost"),
    fit: "cover",
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    playbackRate: 1,
    volume: 0.6,
    muted: false,
    pauseWhen: "off",
    pauseOnBattery: false,
    muteWithMedia: true,
    loop: true,
  },
  notch: {
    widgets: {
      run: true,
      media: true,
      musicLights: false,
      monitors: true,
      shortcuts: true,
      clipboard: false,
      timer: false,
      bluetooth: false,
      volume: false,
      shelf: false,
      downloads: false,
      cloak: false,
      weather: false,
      forecast: false,
      edgeLight: false,
    },
    moduleOrder: DEFAULT_NOTCH_MODULE_ORDER,
    moduleScale: {
      run: 1,
      media: 1,
      musicLights: 1,
      monitors: 1,
      timer: 1,
      bluetooth: 1,
      clipboard: 1,
      shortcuts: 1,
      volume: 1,
      shelf: 1,
      downloads: 1,
      cloak: 1,
      weather: 1,
      forecast: 1,
      edgeLight: 1,
    },
    shortcuts: [
      { name: "Files", target: "shell:mycomputer", icon: "" },
      { name: "GitHub", target: "https://github.com", icon: "" },
    ],
    shelf: [],
    weatherLocation: "",
    weatherUnit: "c",
    cloakActive: false,
    edgeLightActive: false,
    layout: "notch",
    placement: "top-center",
    length: 240,
    thickness: 44,
    collapsed: {
      showName: true,
      showClock: false,
      showTimer: true,
      showMem: true,
      showNet: true,
      showMedia: true,
    },
    animation: { hoverDelay: 120, closeDelay: 260 },
    openOnHover: true,
    hideOnFullscreen: true,
    timerPresets: [5, 15, 25, 50],
    font: "theme",
    bgTransparency: 2,
    textColor: "",
    win: { ...windowConf("topmost"), draggable: false },
  },
  todo: {
    categories: ["Personal", "Work", "Shopping"],
    sort: "smart",
    defaultPriority: "medium",
    font: "theme",
    bgTransparency: 22,
    textColor: "",
    win: windowConf("topmost"),
  },
  lyrics: {
    showTitle: true,
    showArtist: true,
    align: "left",
    lines: 3,
    fullscreen: false,
    fontScale: 100,
    offsetMs: 0,
    wordEmoji: true,
    animation: true,
    style: {
      activeColor: "",
      idleColor: "",
      fontFamily: "theme",
      fontWeight: 600,
      italic: false,
      uppercase: false,
      glow: false,
      glowColor: "",
      glowIntensity: 40,
      letterSpacing: -1,
      wordSpacing: 0,
      lineHeight: 128,
      textEffect: "none",
      effectIntensity: 60,
      activeScale: 123,
    },
    bgTransparency: 22,
    textColor: "",
    win: windowConf("topmost"),
  },
  statusbar: {
    placement: "top",
    thickness: 40,
    inset: 0,
    chips: {
      cpu: true,
      ram: true,
      disk: true,
      temp: true,
      net: true,
      volume: true,
      uptime: true,
      battery: true,
      window: true,
      media: true,
      clock: true,
      bluetooth: false,
      downloads: false,
      weather: false,
    },
    showDate: true,
    showSeconds: false,
    weatherLocation: "",
    weatherUnit: "c",
    hideOnFullscreen: true,
    font: "theme",
    bgTransparency: 22,
    textColor: "",
    win: { ...windowConf("topmost"), draggable: false },
  },
};

const STORAGE_KEY = "aura.settings.v2";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(patch)) {
    return (patch as T) ?? base;
  }
  const out: Record<string, unknown> = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    const current = (base as Record<string, unknown>)[key];
    out[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
  }
  return out as T;
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return deepMerge(structuredClone(DEFAULT_SETTINGS), JSON.parse(raw));
  } catch {
    /* ignore corrupt settings */
  }
  return structuredClone(DEFAULT_SETTINGS);
}

/** True once this window has tried to load the shared settings file. */
let sharedHydrated = false;

/**
 * The dev server (`http://localhost:5173`) and the packaged app
 * (`http://tauri.localhost`) are different web origins, so each keeps its own
 * localStorage. Writing the settings to one native JSON file as well makes
 * every launch mode — `tauri dev`, the release build and the sign-in launch —
 * render the same theme and layout.
 */
function persistShared(settings: Settings) {
  void invoke("settings_write", { json: JSON.stringify(settings) });
}

/**
 * Load the shared settings file, replacing this origin's localStorage copy.
 * A window that boots before the file exists seeds it from its own settings so
 * the first launch after an update decides the stored appearance.
 */
export async function hydrateSharedSettings() {
  if (sharedHydrated) return;
  sharedHydrated = true;
  if (!hasTauri()) return;
  const raw = await invoke<string>("settings_read");
  if (!raw) {
    persistShared(useSettings.getState().settings);
    return;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return;
    useSettings.getState().applyRemote(deepMerge(structuredClone(DEFAULT_SETTINGS), parsed));
  } catch {
    /* ignore corrupt shared settings */
  }
}

function persist(settings: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable */
  }
  persistShared(settings);
}

interface SettingsStore {
  settings: Settings;
  update: (patch: Record<string, unknown>) => void;
  /** Replace the whole settings object (reset / map deletions). */
  setSettings: (settings: Settings) => void;
  applyRemote: (settings: Settings) => void;
  /** Delete one display's wallpaper override.
   *  Plain `update` deep-merges objects, so a removal cannot be expressed as
   *  a patch — the deleted key would be merged back from the current value. */
  removeWallpaperDisplay: (key: string) => void;
}

export const useSettings = create<SettingsStore>()((set, get) => {
  const commit = (settings: Settings) => {
    set({ settings });
    persist(settings);
    if (hasTauri()) {
      void import("@tauri-apps/api/event").then(
        ({ emit }) => void emit("aura:settings", { settings, from: getWindowLabel() }),
      );
    }
    applyCssTokens(settings);
  };

  return {
    settings: loadSettings(),
    update: (patch) => commit(deepMerge(get().settings, patch)),
    setSettings: (settings) => commit(settings),
    applyRemote: (settings) => {
      set({ settings });
      persist(settings);
      applyCssTokens(settings);
    },
    removeWallpaperDisplay: (key) => {
      const next = structuredClone(get().settings);
      delete next.wallpaper.displays[key];
      get().setSettings(next);
    },
  };
});

/**
 * CSS custom properties carrying one module's custom background transparency.
 * `transparency` runs 0 (solid) … 100 (invisible); the glass tokens keep their
 * existing soft/strong relationship. Modules painted from the solid "island"
 * palette pass `island` and get the same treatment through `--island`.
 */
export function moduleBackground(transparency: number, island = false): CSSProperties {
  const t = Math.min(100, Math.max(0, Number.isFinite(transparency) ? transparency : 0));
  const solid = 100 - t;
  // The "strong" stop sits 10 points above the soft one, but it has to reach
  // zero too, or a fully transparent module keeps a faint gradient tint.
  const strong = solid === 0 ? 0 : Math.min(100, solid + 10);
  return {
    // The notch paints from its solid island palette, everything else from the
    // glass tokens; module chrome (fields, hairlines, shadow) follows these.
    "--island-alpha": (solid / 100).toFixed(3),
    "--module-solid": `${solid}%`,
    "--module-glass": `${solid}%`,
    "--module-glass-strong": `${strong}%`,
    "--module-chrome-fade": `${t}%`,
    // Unitless strength for backdrop-blur radii (calc() needs a number).
    "--module-solid-ratio": (solid / 100).toFixed(3),
  } as CSSProperties;
}

export function applyCssTokens(settings: Settings) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.style.setProperty("--accent", settings.accent);
}

/**
 * Applies a module's persisted window configuration (layer, position,
 * click-through, capacity) to its native window whenever it changes.
 * No-op in the plain browser preview.
 */
export function useModuleWindow(moduleKey: ModuleKey) {
  const win = useSettings((s) => s.settings[moduleKey].win);
  const order = useSettings((s) => s.settings.moduleOrder);
  const enabled = useSettings((s) => s.settings.modules[moduleKey]);
  const displayVersion = useDisplaysVersion();
  // The lyrics module can turn itself into a fullscreen stage on its chosen
  // display; no other module fills the screen.
  const lyricsFullscreen = useSettings((s) => s.settings.lyrics.fullscreen);
  const fullscreen = moduleKey === "lyrics" && lyricsFullscreen;

  useEffect(() => {
    if (!hasTauri() || !win) return;
    const label = getWindowLabel();
    // Per-display duplicates encode their own monitor in the window label.
    const own = windowMonitor(label);
    void invoke("window_apply", {
      label,
      level: win.level,
      monitor: own
        ? [own.x, own.y]
        : win.monitor
          ? [win.monitor.x, win.monitor.y]
          : null,
      x: own ? null : win.x,
      y: own ? null : win.y,
      clickThrough: win.clickThrough,
      capacity:
        win.capacity.width === 1 && win.capacity.height === 1
          ? null
          : [win.capacity.width, win.capacity.height],
      fullscreen,
      order,
    });
    // Only the main window owns the set of duplicate windows; a duplicate
    // must never try to recreate the whole family from inside itself.
    if (!own && moduleKey !== "wallpaper") {
      void invoke("module_sync_displays", {
        module: moduleKey,
        visible: enabled,
        displays: (win.extraMonitors ?? []).map((m) => [m.x, m.y]),
        mainMonitor: win.monitor ? [win.monitor.x, win.monitor.y] : null,
        level: win.level,
        clickThrough: win.clickThrough,
        capacity: [win.capacity.width, win.capacity.height],
      });
    }
    // JSON-serialize to avoid effect churn from fresh object identities.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleKey, JSON.stringify(win), JSON.stringify(order), enabled, displayVersion, fullscreen]);

  // `window_apply` only moves a window when manual X/Y are set, so switching
  // the target display must explicitly re-run the native placement for the
  // already-visible module.
  const monitorKey = win.monitor ? `${win.monitor.x},${win.monitor.y}` : "primary";
  useEffect(() => {
    if (!hasTauri() || !enabled) return;
    // Notch and statusbar rebuild their own geometry from their layout
    // commands on a display change; moving them generically here would race
    // (and overwrite) that exact layout.
    if (moduleKey !== "clock" && moduleKey !== "todo" && moduleKey !== "lyrics") return;
    if (windowMonitor(getWindowLabel())) return; // duplicates follow their label
    void invoke("set_module_visible", {
      label: moduleKey,
      visible: true,
      x: win.x,
      y: win.y,
      monitor: win.monitor ? [win.monitor.x, win.monitor.y] : null,
    });
    // Only a display change (or re-enabling the module) should re-place it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monitorKey, enabled, moduleKey]);
}

/** Debug handle: inspect the live settings from any page. */
if (typeof window !== "undefined") {
  (window as unknown as { __auraSettings: unknown }).__auraSettings = useSettings;
}
