import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  FONT_STACKS,
  moduleBackground,
  useModuleWindow,
  useSettings,
  type Settings,
} from "../../store/settings";
import { dragHandle } from "../../lib/drag";
import { useHitRegion } from "../../lib/hitRegion";
import { useTranslateDom } from "../../lib/useTranslateDom";
import { translate } from "../../lib/i18n";
import { hasTauri, invoke, type MediaInfo } from "../../lib/bridge";
import { listen } from "@tauri-apps/api/event";

/** One lyric row; `ms` is -1 for unsynced (plain) lyrics. */
export interface LyricLine {
  ms: number;
  text: string;
}

interface TrackRef {
  title: string;
  artist: string;
  trackKey: string;
  durationMs: number;
}

const LRCLIB = "https://lrclib.net/api";
/** A failed lookup is not cached; retry the same track after this pause. */
const RETRY_MS = 20_000;

type WordFx =
  | "pulse"
  | "burn"
  | "bounce"
  | "sink"
  | "lift"
  | "glow"
  | "tremble"
  | "shake"
  | "breathe"
  | "explode"
  | "spin"
  | "wave";

/**
 * A handful of words get their own motion when the line becomes active: love
 * beats, fire flickers, falling words drop in, and so on. "The show, not the
 * sentence": only the words listed here animate, in order, and `WORD_FX_GAP`
 * paces the next one so a line never bursts into a dozen competing motions.
 */
const WORD_FX: Record<string, WordFx> = {
  love: "pulse",
  loves: "pulse",
  loved: "pulse",
  heart: "pulse",
  hearts: "pulse",
  kiss: "pulse",
  kissin: "pulse",
  baby: "pulse",
  fire: "burn",
  burn: "burn",
  burns: "burn",
  burning: "burn",
  flame: "burn",
  flames: "burn",
  hot: "burn",
  dance: "bounce",
  dancing: "bounce",
  jump: "bounce",
  jumping: "bounce",
  bounce: "bounce",
  up: "lift",
  fly: "lift",
  flying: "lift",
  high: "lift",
  sky: "lift",
  rise: "lift",
  rising: "lift",
  fall: "sink",
  falling: "sink",
  down: "sink",
  low: "sink",
  drop: "sink",
  broke: "sink",
  broken: "sink",
  cry: "tremble",
  crying: "tremble",
  tears: "tremble",
  rain: "tremble",
  cold: "tremble",
  shiver: "tremble",
  shake: "shake",
  shaking: "shake",
  run: "shake",
  running: "shake",
  fast: "shake",
  quick: "shake",
  shine: "glow",
  shining: "glow",
  light: "glow",
  lights: "glow",
  bright: "glow",
  glow: "glow",
  sun: "glow",
  star: "glow",
  stars: "glow",
  slow: "breathe",
  still: "breathe",
  quiet: "breathe",
  stay: "breathe",
  wait: "breathe",
  breathe: "breathe",
  hold: "breathe",
  boom: "explode",
  bang: "explode",
  crash: "explode",
  loud: "explode",
  scream: "explode",
  shout: "explode",
  spin: "spin",
  spinning: "spin",
  round: "spin",
  around: "spin",
  turn: "spin",
  turning: "spin",
  wave: "wave",
  waves: "wave",
  ocean: "wave",
  sea: "wave",
  sway: "wave",
  swaying: "wave",
};

/** Delay before the first word motion, then the cooldown between each next one. */
const WORD_FX_LEAD = 260;
const WORD_FX_GAP = 700;
/** Words past this count on one line stay still, so a long line cannot pile up. */
const WORD_FX_MAX = 3;

/** Words that earn an emoji in the lyric line (Settings › Lyrics › Word emoji). */
const WORD_EMOJI: Record<string, string> = {
  love: "❤️",
  loves: "❤️",
  loved: "❤️",
  loving: "❤️",
  heart: "💖",
  hearts: "💖",
  kiss: "💋",
  kisses: "💋",
  broken: "💔",
  fire: "🔥",
  burn: "🔥",
  burning: "🔥",
  flames: "🔥",
  rain: "🌧️",
  raining: "🌧️",
  storm: "⛈️",
  thunder: "⚡",
  lightning: "⚡",
  wind: "💨",
  snow: "❄️",
  cold: "🥶",
  winter: "❄️",
  sun: "☀️",
  sunshine: "☀️",
  summer: "🌞",
  moon: "🌙",
  moonlight: "🌙",
  night: "🌙",
  nights: "🌙",
  star: "⭐",
  stars: "✨",
  dream: "💭",
  dreams: "💭",
  dreaming: "💭",
  light: "✨",
  shine: "✨",
  shining: "✨",
  magic: "✨",
  cry: "😢",
  crying: "😢",
  tears: "😭",
  sad: "😢",
  lonely: "😔",
  alone: "😔",
  pain: "😖",
  scared: "😨",
  afraid: "😨",
  happy: "😊",
  smile: "😊",
  smiling: "😊",
  laugh: "😂",
  laughing: "😂",
  dance: "💃",
  dancing: "💃",
  sing: "🎤",
  singing: "🎤",
  song: "🎵",
  music: "🎵",
  melody: "🎶",
  guitar: "🎸",
  eyes: "👀",
  eye: "👁️",
  look: "👀",
  sleep: "😴",
  sleeping: "😴",
  tired: "😴",
  wake: "⏰",
  morning: "🌅",
  dawn: "🌅",
  sunset: "🌇",
  time: "⏳",
  wait: "⏳",
  waiting: "⏳",
  forever: "♾️",
  always: "♾️",
  money: "💰",
  cash: "💰",
  home: "🏠",
  house: "🏠",
  city: "🏙️",
  town: "🏘️",
  ocean: "🌊",
  sea: "🌊",
  wave: "🌊",
  water: "💧",
  river: "🏞️",
  beach: "🏖️",
  sky: "☁️",
  clouds: "☁️",
  heaven: "☁️",
  road: "🛣️",
  drive: "🚗",
  car: "🚗",
  run: "🏃",
  running: "🏃",
  walk: "🚶",
  fall: "🍂",
  falling: "🍂",
  autumn: "🍂",
  spring: "🌱",
  grow: "🌱",
  flower: "🌸",
  flowers: "🌸",
  rose: "🌹",
  roses: "🌹",
  sweet: "🍬",
  sugar: "🍬",
  honey: "🍯",
  wine: "🍷",
  beer: "🍺",
  coffee: "☕",
  fly: "🕊️",
  flying: "🕊️",
  wings: "🕊️",
  free: "🕊️",
  freedom: "🕊️",
  bird: "🐦",
  cat: "🐱",
  dog: "🐶",
  king: "👑",
  queen: "👑",
  crown: "👑",
  angel: "😇",
  devil: "😈",
  god: "🙏",
  pray: "🙏",
  ghost: "👻",
  die: "💀",
  dead: "💀",
  death: "💀",
  fight: "🥊",
  war: "⚔️",
  friend: "🤝",
  friends: "🤝",
  party: "🎉",
  celebrate: "🎉",
  birthday: "🎂",
  cake: "🎂",
  phone: "📱",
  call: "📞",
  talk: "💬",
  baby: "👶",
  girl: "👧",
  boy: "👦",
};

/**
 * Append the matching emoji to each whole word, keeping the lyric text and its
 * punctuation intact. Case-insensitive: "Heart" and "heart" both match, and a
 * word without a mapping is left untouched. With `animate` on, every word is
 * wrapped so the line can ease in word by word.
 */
export function decorateWords(
  text: string,
  emoji: boolean,
  animate = false,
): React.ReactNode {
  if (!animate) {
    if (!emoji) return text;
    const parts: React.ReactNode[] = [];
    let last = 0;
    // A word plus its trailing punctuation, so "heart," keeps the comma before
    // the emoji; everything between matches is passed through untouched.
    for (const match of text.matchAll(/([\p{L}]+)([^\p{L}\s]*)/gu)) {
      const glyph = WORD_EMOJI[match[1].toLowerCase()];
      if (!glyph) continue;
      const at = match.index ?? 0;
      parts.push(
        text.slice(last, at),
        match[0],
        <span key={at} className="lyrics-emoji">
          {glyph}
        </span>,
      );
      last = at + match[0].length;
    }
    if (parts.length === 0) return text;
    parts.push(text.slice(last));
    return parts;
  }

  const parts: React.ReactNode[] = [];
  let wordIndex = 0;
  let fxCount = 0;
  text.split(/(\s+)/).forEach((chunk, index) => {
    if (!chunk) return;
    if (/^\s+$/.test(chunk)) {
      parts.push(chunk);
      return;
    }
    const word = /^[\p{L}]+/u.exec(chunk)?.[0] ?? "";
    const glyph = emoji ? WORD_EMOJI[word.toLowerCase()] : undefined;
    const fx = WORD_FX[word.toLowerCase()];
    const animateFx = Boolean(fx) && fxCount < WORD_FX_MAX;
    if (animateFx) fxCount += 1;
    parts.push(
      <span
        key={index}
        className="lyrics-word"
        data-word-fx={animateFx ? fx : undefined}
        style={
          {
            "--word-index": wordIndex,
            ...(animateFx
              ? {
                  "--word-anim": `lyrics-word-${fx}`,
                  "--word-delay": `${WORD_FX_LEAD + (fxCount - 1) * WORD_FX_GAP}ms`,
                }
              : {}),
          } as CSSProperties
        }
      >
        {chunk}
        {glyph && (
          <span className="lyrics-emoji">
            {glyph}
          </span>
        )}
      </span>,
    );
    wordIndex += 1;
  });
  return parts;
}

/**
 * The text effect presets are plain shadows or a dark outline over the glyphs,
 * built here so the CSS only has to read two variables. `currentColor` keeps
 * neon tied to whichever line colour the user picked.
 */
function textEffectVars(
  effect: Settings["lyrics"]["style"]["textEffect"],
  intensity: number,
): { "--lyrics-shadow"?: string; "--lyrics-stroke"?: string } {
  const s = Math.max(0, Math.min(100, intensity)) / 100;
  switch (effect) {
    case "soft":
      return { "--lyrics-shadow": `0 2px ${10 + 10 * s}px rgba(0, 0, 0, ${0.35 + 0.4 * s})` };
    case "hard":
      return {
        "--lyrics-shadow": `${(1 + 2 * s).toFixed(1)}px ${(1 + 2 * s).toFixed(1)}px 0 rgba(0, 0, 0, ${0.45 + 0.4 * s})`,
      };
    case "outline":
      return {
        "--lyrics-stroke": `${(0.6 + 1.4 * s).toFixed(1)}px rgba(0, 0, 0, ${0.5 + 0.4 * s})`,
        "--lyrics-shadow": "0 1px 3px rgba(0, 0, 0, 0.4)",
      };
    case "neon":
      return {
        "--lyrics-shadow": `0 0 ${(4 + 6 * s).toFixed(0)}px currentColor, 0 0 ${(10 + 16 * s).toFixed(0)}px currentColor, 0 0 ${(18 + 26 * s).toFixed(0)}px color-mix(in srgb, currentColor 55%, transparent)`,
      };
    case "emboss":
      return {
        "--lyrics-shadow": `0 1px 0 rgba(255, 255, 255, ${(0.2 + 0.35 * s).toFixed(2)}), 0 -1px 1px rgba(0, 0, 0, ${(0.3 + 0.4 * s).toFixed(2)}), 0 2px 6px rgba(0, 0, 0, ${(0.25 * s).toFixed(2)})`,
      };
    default:
      return {};
  }
}

/**
 * Successful lookups are reused across tracks, including "no lyrics". A
 * failed request says nothing about the track, so it is never cached: an
 * offline launch must not read as "no lyrics" for the rest of the session.
 */
const cache = new Map<string, LyricLine[] | null>();

/**
 * Parse an LRC document. A line can carry several `[mm:ss.xx]` stamps (a
 * repeated chorus); each one becomes its own row. Metadata tags such as
 * `[ar:…]` carry no timestamps and are dropped.
 */
export function parseLrc(raw: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const stamps = [...rawLine.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (stamps.length === 0) continue;
    const text = rawLine.replace(/\[[^\]]*\]/g, "").trim();
    if (!text) continue;
    for (const stamp of stamps) {
      const minutes = Number(stamp[1]);
      const seconds = Number(stamp[2]);
      const fraction = Number((stamp[3] ?? "0").padEnd(3, "0"));
      out.push({ ms: (minutes * 60 + seconds) * 1000 + fraction, text });
    }
  }
  return out.sort((a, b) => a.ms - b.ms);
}

/** Unsynced lyrics: fixed rows, no highlighting. */
function splitPlain(raw: string): LyricLine[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text) => ({ ms: -1, text }));
}

interface LrclibRecord {
  instrumental?: boolean;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

/** Rows from a record; `[]` marks an instrumental, `null` means unknown. */
function shape(record: LrclibRecord | null): LyricLine[] | null {
  if (!record) return null;
  if (record.instrumental) return [];
  if (record.syncedLyrics?.trim()) {
    const synced = parseLrc(record.syncedLyrics);
    if (synced.length > 0) return synced;
  }
  if (record.plainLyrics?.trim()) {
    const plain = splitPlain(record.plainLyrics);
    if (plain.length > 0) return plain;
  }
  return null;
}

interface JsonResponse<T> {
  data: T | null;
  /** The host was unreachable or answered with a server error. */
  temporary: boolean;
}

async function requestJson<T>(url: string): Promise<JsonResponse<T>> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    // Offline: no answer about this track, only about the network.
    return { data: null, temporary: true };
  }
  // 404 is LRCLIB's definitive "no such track"; anything else may be transient.
  if (response.status === 404) return { data: null, temporary: false };
  if (!response.ok) return { data: null, temporary: true };
  try {
    return { data: (await response.json()) as T, temporary: false };
  } catch {
    return { data: null, temporary: true };
  }
}

/**
 * Look a track up on LRCLIB (CORS-enabled, no key). An exact signature is
 * tried first — the duration narrows it to the right version, but a slightly
 * different album length is the usual 404, so the duration is dropped and a
 * text search is tried before giving up.
 */
interface LyricsLookup {
  lines: LyricLine[] | null;
  /** Nothing definitive was learned: the result must not be cached. */
  temporary: boolean;
}

async function lookupLyrics(track: TrackRef): Promise<LyricsLookup> {
  const key = track.trackKey || `${track.title}||${track.artist}`;
  if (cache.has(key)) return { lines: cache.get(key) ?? null, temporary: false };

  // One failed request makes the whole lookup temporary: the search fallback
  // could otherwise cache "no lyrics" from a partial answer.
  let temporary = false;
  const ask = async <T,>(url: string) => {
    const result = await requestJson<T>(url);
    temporary = temporary || result.temporary;
    return result.data;
  };

  const params = new URLSearchParams({
    track_name: track.title,
    artist_name: track.artist,
  });
  const seconds = Math.round(track.durationMs / 1000);
  if (seconds > 0) params.set("duration", String(seconds));

  let lines = shape(await ask<LrclibRecord>(`${LRCLIB}/get?${params.toString()}`));
  if (!lines) {
    params.delete("duration");
    lines = shape(await ask<LrclibRecord>(`${LRCLIB}/get?${params.toString()}`));
  }
  if (!lines) {
    const query = new URLSearchParams({ q: `${track.title} ${track.artist}`.trim() });
    const records = await ask<LrclibRecord[]>(`${LRCLIB}/search?${query.toString()}`);
    if (Array.isArray(records)) {
      for (const record of records) {
        const candidate = shape(record);
        if (candidate) {
          lines = candidate;
          break;
        }
      }
    }
  }

  if (temporary) return { lines: null, temporary: true };

  cache.set(key, lines);
  if (cache.size > 60) {
    const oldest = cache.keys().next().value;
    if (typeof oldest === "string") cache.delete(oldest);
  }
  return { lines, temporary: false };
}

/** Index of the line currently being sung (-1 before the first stamp). */
function activeIndex(lines: LyricLine[], positionMs: number): number {
  if (lines.length === 0 || lines[0].ms < 0) return -1;
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].ms <= positionMs) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

export function LyricsModule() {
  const lyrics = useSettings((s) => s.settings.lyrics);
  const language = useSettings((s) => s.settings.language);
  useTranslateDom(language);
  const draggable = useSettings((s) => s.settings.lyrics.win.draggable);
  useModuleWindow("lyrics");
  useHitRegion(".lyrics-root", 18, 8);

  // The karaoke wipe and every stage property are written here without React
  // re-renders: one frame loop sets `--line-fill` on the root.
  const rootRef = useRef<HTMLDivElement | null>(null);
  // The row container: its width is the card's width, and each row's width is
  // its text. Fitting compares the two so a long line shrinks instead of being
  // cut at the card edge.
  const linesRef = useRef<HTMLDivElement | null>(null);

  const [track, setTrack] = useState<MediaInfo | null>(null);
  const [art, setArt] = useState<string | null>(null);
  const [lines, setLines] = useState<LyricLine[] | null>(null);
  const [temporary, setTemporary] = useState(false);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // SMTC only refreshes its position every few seconds; remember the last
  // report so the highlight can advance smoothly between polls.
  const anchor = useRef({ positionMs: 0, at: 0, playing: false });

  useEffect(() => {
    let cancelled = false;
    const tick = () =>
      void invoke<MediaInfo>("get_media_info").then((info) => {
        if (cancelled) return;
        setTrack(info ?? null);
        if (info) {
          anchor.current = {
            positionMs: info.positionMs,
            at: Date.now(),
            playing: info.status === "playing",
          };
        } else {
          anchor.current = { positionMs: 0, at: Date.now(), playing: false };
        }
      });
    tick();
    const id = window.setInterval(tick, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // 250ms clock while the window is visible; the OS pauses timers for hidden
  // windows, so this never runs for a module the user turned off.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  const trackKey = track?.trackKey ?? "";
  const title = track?.title ?? "";
  const artist = track?.artist ?? "";
  const durationMs = track?.durationMs ?? 0;

  // The album art arrives from SMTC a moment after the track info, and it is
  // large, so it is asked for once per track (plus one late retry) rather
  // than polled with the position.
  useEffect(() => {
    setArt(null);
    if (!trackKey || !hasTauri()) return;
    let cancelled = false;
    const load = () =>
      void invoke<{ dataUrl?: string } | null>("get_media_art").then((art) => {
        if (!cancelled && art?.dataUrl) setArt(art.dataUrl);
      });
    load();
    const id = window.setTimeout(load, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [trackKey]);

  useEffect(() => {
    if (!title) {
      setLines(null);
      setTemporary(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    let retry = 0;
    setLines(null);
    setTemporary(false);
    setLoading(true);
    const load = () => {
      void lookupLyrics({
        title,
        artist,
        trackKey: trackKey || `${title}||${artist}`,
        durationMs,
      }).then((result) => {
        if (cancelled) return;
        setLines(result.lines);
        setTemporary(result.temporary);
        setLoading(false);
        // Failures are never cached, so keep asking for this track until the
        // host answers instead of leaving "no lyrics" on screen.
        if (result.temporary) retry = window.setTimeout(load, RETRY_MS);
      });
    };
    load();
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
    };
  }, [trackKey, title, artist, durationMs]);

  // The 250ms `now` re-render advances the highlight from the last SMTC
  // position without polling the backend that often.
  const positionMs = useMemo(() => {
    const { positionMs: base, at, playing } = anchor.current;
    const elapsed = playing ? Math.max(0, now - at) : 0;
    return base + elapsed + lyrics.offsetMs;
  }, [now, lyrics.offsetMs]);

  const synced = lines !== null && lines.length > 0 && lines[0].ms >= 0;
  const active = synced ? activeIndex(lines, positionMs) : -1;

  // Karaoke progress for the line being sung: 0 at its stamp, 1 when the next
  // line starts. A frame loop (not the 250ms clock) keeps the wipe smooth.
  // While the media is paused the loop holds the last value instead of
  // clearing it, so a pause keeps the light on the word being sung. The loop
  // keeps reading the position, so a seek while paused still lands correctly.
  const playing = track?.status === "playing";
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!synced || !lyrics.animation || !lines) {
      root.style.setProperty("--line-fill", "0");
      return;
    }
    let frame = 0;
    let written = "";
    const step = () => {
      const { positionMs: base, at, playing: running } = anchor.current;
      const position = base + (running ? Math.max(0, Date.now() - at) : 0) + lyrics.offsetMs;
      const index = activeIndex(lines, position);
      if (index >= 0) {
        const start = lines[index].ms;
        const next = lines[index + 1]?.ms ?? start + 4000;
        const span = Math.max(400, next - start);
        const progress = Math.min(1, Math.max(0, (position - start) / span)).toFixed(4);
        if (progress !== written) {
          written = progress;
          root.style.setProperty("--line-fill", progress);
        }
      }
      frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    // No reset here: a new run (seek, offset change) writes the right value on
    // its first frame, so clearing first would only flash an empty line.
    return () => window.cancelAnimationFrame(frame);
  }, [lines, synced, lyrics.animation, lyrics.offsetMs]);
  const visible = useMemo(() => {
    if (!lines) return [];
    if (!synced) return lines.slice(0, 4).map((line, index) => ({ line, index, active: -1 }));
    const last = lines.length - 1;
    if (lyrics.lines === 1) {
      const index = Math.max(0, active);
      return [{ line: lines[index], index, active: index }];
    }
    const start = Math.min(Math.max(0, active - 1), Math.max(0, last - 2));
    return lines
      .slice(start, start + 3)
      .map((line, offset) => ({ line, index: start + offset, active }));
  }, [lines, synced, active, lyrics.lines]);

  // Fullscreen covers the display chosen in Settings, so it is not a draggable
  // card there; the windowed module keeps its drag handle.
  const fullscreen = lyrics.fullscreen;
  const drag =
    draggable && !fullscreen ? { onPointerDown: dragHandle, title: "Drag to move" } : {};

  // Esc leaves the stage so the Settings window can be reached again. Its key
  // events only reach the page while the stage has focus, so the page handles
  // them itself; the native hook covers the case where another app is focused.
  const update = useSettings((s) => s.update);
  useEffect(() => {
    if (!fullscreen) return;
    const leave = () => update({ lyrics: { fullscreen: false } });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      leave();
    };
    window.addEventListener("keydown", onKey);
    const unlisten = hasTauri() ? listen("aura:lyrics-exit-fullscreen", leave) : null;
    return () => {
      window.removeEventListener("keydown", onKey);
      if (unlisten) void unlisten.then((off) => off());
    };
  }, [fullscreen, update]);
  // Long lines are shrunk to fit the card instead of being cut at the edge.
  // The fit factor is written on the root and multiplies every line's size,
  // so the wipe (a gradient across the whole line) still covers all the words.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const container = linesRef.current;
    if (!root || !container) return;
    if (fullscreen) {
      root.style.setProperty("--lyrics-fit", "1");
      return;
    }
    const fit = () => {
      const lines = Array.from(container.querySelectorAll(".lyrics-line"));
      // Transitions on font-size would make the widths animate while we read
      // them, so measure with transitions off and restore them afterwards.
      const saved = lines.map((el) => (el as HTMLElement).style.transition);
      lines.forEach((el) => ((el as HTMLElement).style.transition = "none"));
      root.style.setProperty("--lyrics-fit", "1");
      void container.clientWidth;
      let max = 0;
      lines.forEach((el) => {
        if (el.scrollWidth > max) max = el.scrollWidth;
      });
      const available = container.clientWidth;
      if (max > available && available > 0) {
        const factor = Math.max(0.55, available / max);
        root.style.setProperty("--lyrics-fit", factor.toFixed(3));
      }
      void container.clientWidth;
      lines.forEach((el, i) => ((el as HTMLElement).style.transition = saved[i]));
    };
    fit();
    const ro = new ResizeObserver(() => fit());
    ro.observe(container);
    return () => ro.disconnect();
  }, [visible, fullscreen, lyrics.fontScale, lyrics.style.activeScale, lyrics.lines]);
  // Words enter across the line's sung time: a short line staggers slowly, a
  // long one tightens up, so the words are always in place before the next line
  // starts. Only the sung row animates, so one value on the root serves it.
  const wordGap = (() => {
    if (!synced || !lines || active < 0) return 45;
    const line = lines[active];
    const count = line.text.split(/\s+/).filter(Boolean).length;
    const lineMs = Math.max(700, (lines[active + 1]?.ms ?? line.ms + 4000) - line.ms);
    return Math.min(70, Math.max(16, Math.round(lineMs / (count + 2))));
  })();

  const bgStyle = { ...moduleBackground(lyrics.bgTransparency), color: lyrics.textColor || undefined };
  // Every text-style value is a CSS custom property, so a change repaints the
  // lines without rebuilding the markup.
  const text = lyrics.style;
  const textStyle = {
    "--lyrics-scale": lyrics.fontScale / 100,
    "--module-font": FONT_STACKS[text.fontFamily] || undefined,
    "--lyrics-weight": String(text.fontWeight),
    "--lyrics-italic": text.italic ? "italic" : undefined,
    "--lyrics-transform": text.uppercase ? "uppercase" : undefined,
    "--lyrics-tracking": `${text.letterSpacing / 100}em`,
    "--lyrics-word-space": `${text.wordSpacing / 100}em`,
    "--lyrics-leading": String(text.lineHeight / 100),
    "--lyrics-active-scale": String(text.activeScale / 100),
    "--word-gap": `${wordGap}ms`,
    ...textEffectVars(text.textEffect, text.effectIntensity),
    "--lyrics-active": text.activeColor || undefined,
    "--lyrics-idle": text.idleColor || undefined,
    // Background glow: 40% maps to the original 12% tint and .55 hairline.
    "--lyrics-glow": text.glowColor || undefined,
    "--lyrics-glow-strength": `${Math.round(text.glowIntensity * 0.3)}%`,
    "--lyrics-glow-line": String(Math.min(1, 0.15 + text.glowIntensity / 100)),
  } as CSSProperties;

  const note = (text: React.ReactNode, glyph = "♪", busy = false) => (
    <p className="lyrics-note">
      <span className={`lyrics-glyph${busy ? " is-loading" : ""}`} aria-hidden="true">
        {glyph}
      </span>
      <span>{text}</span>
    </p>
  );

  let body: React.ReactNode;
  if (!track) {
    body = note(translate(language, "Nothing playing. Start a song in Spotify or any media player."));
  } else if (loading) {
    body = note(translate(language, "Looking up lyrics…"), "♪", true);
  } else if (lines === null) {
    body = temporary
      ? note(translate(language, "Lyrics unavailable right now. Retrying…"))
      : note(
          <>
            {translate(language, "No lyrics found for")} <strong>{track.title}</strong>.
          </>,
        );
  } else if (lines.length === 0) {
    body = note(translate(language, "Instrumental track."));
  } else {
    body = (
      // Each row keeps its slot, so a new line never rerolls the whole sheet:
      // the rows stay put and only their text changes. The sung row carries a
      // second copy of its words that is clipped to the sung part, which is the
      // karaoke wipe.
      <div className="lyrics-lines" ref={linesRef}>
        {visible.map(({ line, index, active: current }, slot) => {
          const tone =
            current < 0
              ? ""
              : index === current
                ? " is-active"
                : index < current
                  ? " is-past"
                  : " is-next";
          const karaoke = index === current && lyrics.animation;
          return (
            <div key={`slot-${slot}`} className={`lyrics-line${tone}`}>
              <span key={`${line.ms}-${index}`} className="lyrics-line-text">
                {decorateWords(line.text, lyrics.wordEmoji, lyrics.animation)}
              </span>
              {karaoke && (
                <span
                  key={`fill-${line.ms}-${index}`}
                  className="lyrics-fill"
                  aria-hidden="true"
                >
                  {decorateWords(line.text, lyrics.wordEmoji, lyrics.animation)}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="lyrics-root"
      data-align={lyrics.align}
      data-glow={text.glow ? "on" : "off"}
      data-motion={lyrics.animation ? "on" : "off"}
      data-fullscreen={fullscreen ? "on" : "off"}
      data-synced={synced ? "on" : "off"}
      data-playing={playing ? "on" : "off"}
      style={{ ...bgStyle, ...textStyle }}
      {...drag}
    >
      {fullscreen && art && (
        // The album's own colours, blurred into the room behind everything
        // else, so every song lights the stage differently.
        <div
          key={track?.trackKey || art}
          className="lyrics-art"
          aria-hidden="true"
          style={{ backgroundImage: `url("${art}")` }}
        />
      )}
      {fullscreen && (
        // The stage lights: auroras drift behind the text and the halo swells
        // with the beat while the track plays. Paused media still shows them,
        // it just stops the motion.
        <div className="lyrics-ambient" aria-hidden="true">
          <span className="lyrics-floor" />
          <span className="lyrics-wash" />
          <span className="lyrics-orb lyrics-orb-a" />
          <span className="lyrics-orb lyrics-orb-b" />
          <span className="lyrics-orb lyrics-orb-c" />
          <span className="lyrics-beam" />
          <span className="lyrics-beat" />
          <span className="lyrics-dust" />
        </div>
      )}
      {track && (lyrics.showTitle || lyrics.showArtist) && (
        <div className="lyrics-head">
          {lyrics.showTitle && <span className="lyrics-title">{track.title}</span>}
          {lyrics.showArtist && track.artist && <span className="lyrics-artist">{track.artist}</span>}
        </div>
      )}
      <div className="lyrics-body">{body}</div>
    </div>
  );
}
