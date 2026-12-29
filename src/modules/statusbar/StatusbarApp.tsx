import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { moduleBackground, moduleFontStyle, useModuleWindow, useSettings } from "../../store/settings";
import {
  formatRate,
  getWindowLabel,
  hasTauri,
  invoke,
  windowMonitor,
  type BtDevice,
  type MediaInfo,
  type SystemSnapshot,
} from "../../lib/bridge";
import { useDisplaysVersion, useFullscreen } from "../../lib/runtime";
import { translate } from "../../lib/i18n";

interface PowerStatus {
  percent: number | null;
  charging: boolean;
  hasBattery: boolean;
}

interface ActiveWindowInfo {
  title: string;
  className: string;
}

interface MasterVolume {
  volume: number;
  muted: boolean;
}

interface DownloadInfo {
  name: string;
  path: string;
  bytes: number;
  modifiedMs: number;
}

interface WeatherNow {
  city: string;
  tempC: number;
  code: number;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* Hours always show and minutes always take two digits, so the chip keeps one
   width from the first reading on (and while it waits for that reading). */
function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const mm = String(minutes).padStart(2, "0");
  if (days > 0) return `${days}d ${String(hours).padStart(2, "0")}h`;
  return `${hours}h ${mm}m`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(1)} GB`;
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1_024) return `${(bytes / 1_024).toFixed(0)} KB`;
  return `${bytes} B`;
}

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return (await response.json()) as T;
}

async function fetchWeather(location: string, language: "en" | "cs", signal: AbortSignal): Promise<WeatherNow> {
  const typed = location.trim();
  let place: { lat: number; lon: number; city: string };
  const coords = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(typed);
  if (coords) {
    place = { lat: Number(coords[1]), lon: Number(coords[2]), city: "Pinned location" };
  } else if (typed) {
    const geo = await fetchJson<{
      results?: { name: string; latitude: number; longitude: number }[];
    }>(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(typed)}&count=1&language=${language === "cs" ? "cs" : "en"}&format=json`,
      signal,
    );
    const hit = geo.results?.[0];
    if (!hit) throw new Error(`No weather location named “${typed}”`);
    place = { lat: hit.latitude, lon: hit.longitude, city: hit.name };
  } else {
    const providers: (() => Promise<{ lat: number; lon: number; city: string }>)[] = [
      async () => {
        const ip = await fetchJson<{ city?: string; latitude?: number; longitude?: number }>(
          "https://geolocation-db.com/json/",
          signal,
        );
        if (ip.latitude == null || ip.longitude == null) throw new Error("No coordinates");
        return { lat: ip.latitude, lon: ip.longitude, city: ip.city || "My location" };
      },
      async () => {
        const ip = await fetchJson<{ city?: string; latitude?: number; longitude?: number }>(
          "https://ipapi.co/json/",
          signal,
        );
        if (ip.latitude == null || ip.longitude == null) throw new Error("No coordinates");
        return { lat: ip.latitude, lon: ip.longitude, city: ip.city || "My location" };
      },
      async () => {
        const ip = await fetchJson<{ city?: string; loc?: string }>("https://ipinfo.io/json", signal);
        const [lat, lon] = (ip.loc ?? "").split(",").map(Number);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error("No coordinates");
        return { lat, lon, city: ip.city || "My location" };
      },
    ];
    let lastError: unknown = null;
    let detected: { lat: number; lon: number; city: string } | null = null;
    for (const provider of providers) {
      try {
        detected = await provider();
        break;
      } catch (error) {
        if (signal.aborted) throw error;
        lastError = error;
      }
    }
    if (!detected) {
      throw new Error(
        `Could not detect a location${lastError instanceof Error ? `: ${lastError.message}` : ""}. Set one in Settings → Status Bar.`,
      );
    }
    place = detected;
  }
  const data = await fetchJson<{
    current: { temperature_2m: number; weather_code: number };
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
      "&current=temperature_2m,weather_code&timezone=auto",
    signal,
  );
  return { city: place.city, tempC: data.current.temperature_2m, code: data.current.weather_code };
}

function weatherSymbol(code: number): string {
  if (code === 0) return "☀";
  if (code <= 3) return "⛅";
  if (code === 45 || code === 48) return "☁";
  if (code >= 51 && code <= 67) return "☂";
  if (code >= 71 && code <= 86) return "❄";
  if (code >= 95) return "⛈";
  return "☁";
}

function weatherLabel(code: number, language: "en" | "cs" = "en"): string {
  if (language === "cs") {
    if (code === 0) return "Jasno";
    if (code <= 3) return "Polojasno";
    if (code === 45 || code === 48) return "Mlha";
    if (code >= 51 && code <= 57) return "Mrholení";
    if (code >= 61 && code <= 67) return "Déšť";
    if (code >= 71 && code <= 77) return "Sníh";
    if (code >= 80 && code <= 82) return "Přeháňky";
    if (code === 85 || code === 86) return "Sněhové přeháňky";
    if (code >= 95) return "Bouřka";
    return "Oblačno";
  }
  if (code === 0) return "Clear";
  if (code <= 3) return "Partly cloudy";
  if (code === 45 || code === 48) return "Fog";
  if (code >= 51 && code <= 57) return "Drizzle";
  if (code >= 61 && code <= 67) return "Rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return "Showers";
  if (code === 85 || code === 86) return "Snow showers";
  if (code >= 95) return "Thunderstorm";
  return "Cloudy";
}

export function StatusbarApp() {
  const bar = useSettings((s) => s.settings.statusbar);
  const moduleOn = useSettings((s) => s.settings.modules.statusbar);
  const format12h = useSettings((s) => s.settings.clock.format12h);
  const language = useSettings((s) => s.settings.language);
  const t = (value: string, params?: Record<string, string | number>) => translate(language, value, params);
  const winConf = bar.win;
  const windowLabel = getWindowLabel();
  const ownMonitor = windowMonitor(windowLabel);
  useModuleWindow("statusbar");

  const [sys, setSys] = useState<SystemSnapshot | null>(null);
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [power, setPower] = useState<PowerStatus | null>(null);
  const [volume, setVolume] = useState<MasterVolume | null>(null);
  const [active, setActive] = useState<ActiveWindowInfo | null>(null);
  const [devices, setDevices] = useState<BtDevice[]>([]);
  const [downloads, setDownloads] = useState<DownloadInfo[]>([]);
  const [weather, setWeather] = useState<WeatherNow | null>(null);
  const [weatherError, setWeatherError] = useState("");
  const [cloaked, setCloaked] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const fullscreen = useFullscreen(ownMonitor ?? winConf.monitor ?? null);
  const hidden = bar.hideOnFullscreen && fullscreen;
  const displayVersion = useDisplaysVersion();

  const clearBarSelection = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("input, textarea, select")) return;
    window.getSelection()?.removeAllRanges();
  };

  // The cloak hides this native window and releases its AppBar edge. When the
  // cloak lifts, re-run the layout so Explorer reserves the strip again.
  useEffect(() => {
    if (!hasTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ active: boolean }>("aura:cloak", ({ payload }) => setCloaked(payload.active)),
      )
      .then((un) => {
        if (cancelled) un?.();
        else unlisten = un ?? undefined;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const needsSystem =
    bar.chips.cpu || bar.chips.ram || bar.chips.disk || bar.chips.temp || bar.chips.net || bar.chips.uptime;

  useEffect(() => {
    if (!needsSystem) return;
    const tick = () => void invoke<SystemSnapshot>("get_system_info").then(setSys);
    tick();
    const id = window.setInterval(tick, 1500);
    return () => window.clearInterval(id);
  }, [needsSystem]);

  useEffect(() => {
    if (!bar.chips.media) return;
    const tick = () => void invoke<MediaInfo>("get_media_info").then(setMedia);
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [bar.chips.media]);

  // YASB-style battery chip (AC-only desktops report no battery).
  useEffect(() => {
    if (!bar.chips.battery) {
      setPower(null);
      return;
    }
    const tick = () => void invoke<PowerStatus>("get_power_status").then(setPower);
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [bar.chips.battery]);

  // Master output volume chip.
  useEffect(() => {
    if (!bar.chips.volume) {
      setVolume(null);
      return;
    }
    const tick = () => void invoke<MasterVolume>("get_master_volume").then(setVolume);
    tick();
    const id = window.setInterval(tick, 2000);
    return () => window.clearInterval(id);
  }, [bar.chips.volume]);

  // YASB-style active-window chip.
  useEffect(() => {
    if (!bar.chips.window) {
      setActive(null);
      return;
    }
    const tick = () => void invoke<ActiveWindowInfo>("get_active_window").then(setActive);
    tick();
    const id = window.setInterval(tick, 2000);
    return () => window.clearInterval(id);
  }, [bar.chips.window]);

  // Connected Bluetooth device batteries.
  useEffect(() => {
    if (!bar.chips.bluetooth) {
      setDevices([]);
      return;
    }
    const tick = () => void invoke<BtDevice[]>("get_bluetooth_battery").then((v) => setDevices(v ?? []));
    tick();
    const id = window.setInterval(tick, 15_000);
    return () => window.clearInterval(id);
  }, [bar.chips.bluetooth]);

  // Browser partial downloads in the user's Downloads folder.
  useEffect(() => {
    if (!bar.chips.downloads) {
      setDownloads([]);
      return;
    }
    const tick = () => void invoke<DownloadInfo[]>("get_downloads").then((v) => setDownloads(v ?? []));
    tick();
    const id = window.setInterval(tick, 2000);
    return () => window.clearInterval(id);
  }, [bar.chips.downloads]);

  // Current conditions for the weather chip, refreshed every 15 minutes.
  useEffect(() => {
    if (!bar.chips.weather) {
      setWeather(null);
      setWeatherError("");
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const load = async () => {
      try {
        const next = await fetchWeather(bar.weatherLocation, language, controller.signal);
        if (!cancelled) {
          setWeather(next);
          setWeatherError("");
        }
      } catch (error) {
        if (!cancelled && !controller.signal.aborted) {
          setWeatherError(error instanceof Error ? error.message : String(error));
        }
      }
    };
    void load();
    const id = window.setInterval(load, 15 * 60_000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(id);
    };
  }, [bar.chips.weather, bar.weatherLocation, language]);

  // Geometry: edge placement, thickness and side inset. A configured manual
  // position is re-applied after the bar lays itself out. The display version
  // re-runs this after a monitor hotplug.
  const manualPos = winConf.x != null && winConf.y != null && !ownMonitor;
  // Remember the last thickness so a thickness change can keep the bar flush
  // on its edge instead of re-applying a stale manual Y.
  const prevThicknessRef = useRef<number | null>(null);
  /* The native window is revealed before this page measures itself, so paint
   * nothing until the bar has been placed on its configured edge. Painting
   * first showed the bar at the window's default spot and then dropped it into
   * place, which read as the bar jumping up and back down at boot. */
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    let cancelled = false;
    // A thickness change must keep the bar flush on its edge: re-applying the
    // saved manual Y would hang the bar off the bottom of the screen.
    const thicknessChanged =
      prevThicknessRef.current !== null && prevThicknessRef.current !== bar.thickness;
    prevThicknessRef.current = bar.thickness;
    void invoke("statusbar_apply_layout", {
      placement: bar.placement,
      thickness: bar.thickness,
      inset: bar.inset,
      label: windowLabel,
      reserveEdge: moduleOn && !hidden && !cloaked,
      monitor: ownMonitor
        ? [ownMonitor.x, ownMonitor.y]
        : winConf.monitor
          ? [winConf.monitor.x, winConf.monitor.y]
          : null,
    }).then(() => {
      if (cancelled) return;
      setPlaced(true);
      if (!manualPos) return;
      if (thicknessChanged) return;
      void invoke("window_apply", {
        label: windowLabel,
        x: winConf.x,
        y: winConf.y,
        monitor: winConf.monitor ? [winConf.monitor.x, winConf.monitor.y] : null,
      });
    }).catch(() => {
      // Never leave the bar invisible because a placement call failed.
      if (!cancelled) setPlaced(true);
    });
    return () => {
      cancelled = true;
    };
  }, [
    bar.placement,
    bar.thickness,
    bar.inset,
    winConf.monitor?.x,
    winConf.monitor?.y,
    manualPos,
    winConf.x,
    winConf.y,
    moduleOn,
    hidden,
    cloaked,
    displayVersion,
  ]);

  const h = now.getHours();
  const hh = format12h
    ? String(h % 12 === 0 ? 12 : h % 12).padStart(2, "0")
    : String(h).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const ampm = format12h ? (h < 12 ? "AM" : "PM") : "";
  const time = `${hh}:${mm}${bar.showSeconds ? ":" + ss : ""}${ampm ? " " + ampm : ""}`;
  const date =
    language === "cs"
      ? now.toLocaleDateString("cs-CZ", { weekday: "short", month: "short", day: "numeric" })
      : `${WEEKDAYS[now.getDay()]} ${MONTHS[now.getMonth()]} ${now.getDate()}`;

  const cpu = sys?.cpuPercent ?? 0;
  const memPct = sys && sys.memTotalGb > 0 ? Math.min(100, (sys.memUsedGb / sys.memTotalGb) * 100) : 0;
  const diskPct =
    sys && sys.diskTotalGb > 0 ? Math.min(100, (sys.diskUsedGb / sys.diskTotalGb) * 100) : 0;
  const uptime = sys?.uptimeSecs ?? 0;
  const playing = media?.status === "playing";
  const progress = media && media.durationMs > 0 ? (media.positionMs / media.durationMs) * 100 : null;
  const bluetooth = devices[0];
  const batteryValue = power?.hasBattery ? `${power.percent ?? "?"}%` : t("AC");
  const btValue = !bluetooth
    ? "0"
    : bluetooth.battery_percent != null
      ? `${bluetooth.battery_percent}%`
      : devices.length;
  // Every percentage sits in one fixed column, sized for "100%", so a value
  // that gains a digit never pushes the bar.
  const pct = (value: number | null | undefined) => (
    <span className="sb-num w4">{value == null ? "—" : `${Math.round(value)}%`}</span>
  );
  const splitRate = (bps: number) => {
    const text = formatRate(bps);
    const cut = text.indexOf(" ");
    return [text.slice(0, cut), text.slice(cut + 1)];
  };
  const netDown = splitRate(sys?.netDownBps ?? 0);
  const netUp = splitRate(sys?.netUpBps ?? 0);
  // CPU sensor when the driver exposes one, otherwise the GPU (AMD ADL).
  const tempC = sys?.cpuTempC ?? sys?.gpuTempC ?? null;
  const tempTitle =
    tempC == null
      ? undefined
      : t(`${sys?.cpuTempC != null ? "CPU" : "GPU"} temperature {temp} °C`, {
          temp: Math.round(tempC),
        });
  const weatherTemp = weather
    ? Math.round(bar.weatherUnit === "f" ? (weather.tempC * 9) / 5 + 32 : weather.tempC)
    : null;

  // Hiding the webview content is not enough: the native topmost strip still
  // intercepts pointer input over a fullscreen app. Let clicks pass through
  // while hidden, then restore the configured interaction state.
  useEffect(() => {
    if (!hasTauri()) return;
    void import("@tauri-apps/api/webviewWindow")
      .then(({ getCurrentWebviewWindow }) =>
        getCurrentWebviewWindow()
          .setIgnoreCursorEvents(hidden || winConf.clickThrough)
          .catch(() => {}),
      )
      .catch(() => {});
  }, [hidden, winConf.clickThrough]);

  if (!placed) return null;

  return (
    <div
      className={`sb-root ${bar.placement}${hidden ? " module-hidden" : ""}`}
      style={
        {
          "--sb-thick": `${bar.thickness}px`,
          ...moduleBackground(bar.bgTransparency),
          ...moduleFontStyle(bar.font),
          color: bar.textColor || undefined,
        } as CSSProperties
      }
    >
      <div className="sb-bar" onPointerDown={clearBarSelection} onPointerUp={clearBarSelection}>
        <span
          className="sb-handle"
          title={winConf.draggable ? t("Drag to move") : undefined}
          onPointerDown={
            winConf.draggable
              ? (e) => {
                  if (!hasTauri()) return;
                  e.preventDefault();
                  void import("@tauri-apps/api/webviewWindow").then(({ getCurrentWebviewWindow }) =>
                    getCurrentWebviewWindow().startDragging(),
                  );
                }
              : undefined
          }
        >
          ⋮⋮
        </span>

        <div className="sb-zone">
          {bar.chips.cpu && (
            <span className="sb-chip" title={t("CPU load {value}%", { value: cpu.toFixed(1) })}>
              <span className="sb-label">{t("CPU")}</span>
              {pct(sys ? cpu : null)}
            </span>
          )}
          {bar.chips.ram && (
            <span
              className="sb-chip"
              title={t("Memory {used} / {total} GB", { used: sys?.memUsedGb.toFixed(1) ?? "?", total: sys?.memTotalGb.toFixed(1) ?? "?" })}
            >
              <span className="sb-label">{t("RAM")}</span>
              {pct(sys ? memPct : null)}
            </span>
          )}
          {bar.chips.disk && (
            <span
              className="sb-chip"
              title={
                (sys?.diskTotalGb ?? 0) > 0
                  ? t("System disk {used} / {total} GB used", { used: sys?.diskUsedGb?.toFixed(1) ?? "?", total: sys?.diskTotalGb?.toFixed(1) ?? "?" })
                  : undefined
              }
            >
              <span className="sb-label">{t("DISK")}</span>
              {pct((sys?.diskTotalGb ?? 0) > 0 ? diskPct : null)}
            </span>
          )}
          {bar.chips.temp && (
            <span className="sb-chip" title={tempTitle}>
              <span className="sb-label">{t("TEMP")}</span>
              <span className="sb-slot sb-temp">{tempC != null ? `${Math.round(tempC)}°C` : "—"}</span>
            </span>
          )}
          {bar.chips.net && (
            <span
              className="sb-chip"
              title={t("Down {down} · Up {up}", { down: formatRate(sys?.netDownBps ?? 0), up: formatRate(sys?.netUpBps ?? 0) })}
            >
              <span className="sb-label">{t("NET")}</span>
              <span>
                ↓{" "}
                <span className="sb-num sb-rate">{netDown[0]}</span>{" "}
                <span className="sb-slot">{netDown[1]}</span>
              </span>
              <span>
                ↑{" "}
                <span className="sb-num sb-rate">{netUp[0]}</span>{" "}
                <span className="sb-slot">{netUp[1]}</span>
              </span>
            </span>
          )}
          {bar.chips.volume && volume && (
            <span
              className="sb-chip"
              title={t("Output volume {value}%", { value: Math.round(volume.volume * 100) }) + (volume.muted ? t(" (muted)") : "")}
            >
              <span className="sb-label">{t("VOL")}</span>
              <span className="sb-num w6">
                {volume.muted ? t("MUTE") : `${Math.round(volume.volume * 100)}%`}
              </span>
            </span>
          )}
          {bar.chips.battery && (
            <span
              className="sb-chip"
              title={
                power
                  ? power.hasBattery
                    ? `${t("Battery {percent}%", { percent: power.percent ?? "?" })}${power.charging ? t(" (charging)") : ""}`
                    : t("No battery (AC power)")
                  : undefined
              }
            >
              <span className="sb-label">{t("BAT")}</span>
              {power?.hasBattery && (
                // The bolt keeps its slot in both states and only changes
                // opacity, so plugging in the charger never shifts the bar.
                <span
                  className="sb-batt-bolt"
                  data-charging={power.charging ? "on" : "off"}
                  aria-hidden="true"
                />
              )}
              {/* The box fits "100%" only on a machine that has a battery, so
                  an AC-only desktop shows a snug "BAT AC" without a hole. */}
              <span className={power?.hasBattery ? "sb-num w4" : undefined}>{batteryValue}</span>
            </span>
          )}
          {bar.chips.window && (
            <span
              className="sb-chip"
              title={active?.title ? `${active.title} — ${active.className}` : undefined}
            >
              <span className="sb-label">{t("WINDOW")}</span>
              <span className="sb-track">{active?.title || "—"}</span>
            </span>
          )}
          {bar.chips.bluetooth && (
            <span
              className="sb-chip"
              title={
                bluetooth
                  ? devices
                      .map(
                        (d) =>
                          `${d.name}: ${d.battery_percent != null ? `${d.battery_percent}%` : t("battery unknown")}`,
                      )
                      .join(" · ")
                  : undefined
              }
            >
              <span className="sb-label">{t("BT")}</span>
              <span className="sb-num w4">{btValue}</span>
            </span>
          )}
          {bar.chips.downloads && (
            <span
              className="sb-chip"
              title={
                downloads.length > 0
                  ? `${downloads[0].name} — ${formatBytes(downloads[0].bytes)} ${t("downloaded")}${
                      downloads.length > 1 ? ` · ${t("{count} active", { count: downloads.length })}` : ""
                    }`
                  : undefined
              }
            >
              <span className="sb-label">{t("DL")}</span>
              <span className="sb-num">{downloads.length}</span>
            </span>
          )}
        </div>

        <div className="sb-zone">
          {bar.chips.media && media?.title && (
            <button
              className="sb-chip"
              title={`${media.title} — ${media.artist} (${t(playing ? "Pause" : "Play").toLowerCase()})`}
              onClick={() => void invoke("toggle_media_playback")}
            >
              <span className="sb-label sb-action">{t(playing ? "Pause" : "Play")}</span>
              <span className="sb-track sb-song">{media.title}</span>
              {/* The column stays even when the player reports no duration yet,
                  so a track change cannot resize the chip. */}
              <span className="sb-num w4">{progress != null ? `${Math.round(progress)}%` : ""}</span>
            </button>
          )}
          {bar.chips.weather && (
            <span
              className="sb-chip"
              title={
                weather
                  ? `${weather.city} · ${weatherLabel(weather.code, language)}`
                  : weatherError || t("Loading weather…")
              }
            >
              <span className="sb-label">{t("WX")}</span>
              {weather && weatherTemp != null ? (
                <span className="sb-slot sb-wx">{weatherSymbol(weather.code)} {weatherTemp}°</span>
              ) : weatherError ? (
                <span className="sb-slot sb-wx">{t("—")}</span>
              ) : (
                <span className="sb-slot sb-wx">{t("…")}</span>
              )}
            </span>
          )}
          {bar.chips.uptime && (
            <span className="sb-chip" title={sys ? `System uptime ${formatUptime(uptime)}` : undefined}>
              <span className="sb-label">{t("UPTIME")}</span>
              <span className="sb-slot sb-uptime">{sys ? formatUptime(uptime) : "0h 00m"}</span>
            </span>
          )}
          {bar.chips.clock && (
            <span className="sb-chip" title={date}>
              {bar.showDate && <span className="sb-label sb-date">{date}</span>}{" "}
              <span className="sb-slot sb-time">{time}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
