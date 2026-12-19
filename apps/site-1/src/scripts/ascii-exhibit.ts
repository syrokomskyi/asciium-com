import { CountUp } from "countup.js";

type Glyph = {
  element: HTMLSpanElement;
  original: string;
  row: number;
  column: number;
  noise: number;
  mutable: boolean;
  index: number;
  x: number;
  y: number;
  lastBrightness: number;
  lastScale: number;
};

type Pulse = {
  x: number;
  y: number;
  start: number;
};

type Flicker = {
  glyphIndex: number;
  start: number;
  duration: number;
};

type Ember = {
  x0: number;
  y0: number;
  speed: number;
  swayAmplitude: number;
  swaySpeed: number;
  phase: number;
  twinkle: number;
  size: number;
  alpha: number;
  char: string;
};

const themes = ["lamp", "candle", "sepia", "hearth"] as const;
type Theme = (typeof themes)[number];

const container = document.getElementById("ascii-text");
const asciiWindow = document.querySelector<HTMLElement>(".ascii-window");
const mainElement = document.getElementById("exhibit-main");
const bootPanel = document.getElementById("boot-panel");
const bootLines = Array.from(
  document.querySelectorAll<HTMLElement>("[data-boot-line]"),
);
const glyphCountElement = document.getElementById("glyph-count");
const exhibitStateElement = document.getElementById("exhibit-state");
const themeNameElement =
  document.querySelector<HTMLElement>("[data-theme-name]");
const themeButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-theme-option]"),
);
const motionToggle = document.getElementById("motion-toggle");
const canvas = document.getElementById("ascii-ambient");

const staticAscii = container?.querySelector(".ascii-static");
const asciiText = (staticAscii?.textContent ?? "")
  .replace(/^\n/, "")
  .replace(/\n$/, "");
const fullLines = asciiText.split("\n").filter((line) => line.length > 0);
const compactLines = [
  "  █    ███   ███  █████ █████ █   █ █   █",
  " █ █  █     █       █     █   █   █ ██ ██",
  "█████  ██   █       █     █   █   █ █ █ █",
  "█   █    █  █       █     █   █   █ █   █",
  "█   █ ███    ███  █████ █████  ███  █   █",
];
let lines = fullLines;
let asciiMode: "full" | "compact" = "full";
let maxColumnCount = 0;
const glyphs: Glyph[] = [];
const pulses: Pulse[] = [];
const flickers: Flicker[] = [];
const embers: Ember[] = [];

const emberChars = ["·", "·", "·", ".", "*"] as const;
const pointer = { x: 0, y: 0, active: false };
const reducedMotionQuery = window.matchMedia(
  "(prefers-reduced-motion: reduce)",
);

let motionPaused = false;
let bootComplete = false;
let lastSlowTick = 0;
let lastAmbientUpdate = 0;
let glyphCounterStarted = false;
let nextFlickerAt = 0;
let draftStart = 0;
let draftDirection = 1;
let nextDraftAt = 0;
const draftDuration = 8000;

function noiseFor(row: number, column: number) {
  const value = Math.sin(row * 12.9898 + column * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function initializeGlyphs() {
  if (!container || lines.length === 0) {
    return;
  }

  glyphs.length = 0;
  maxColumnCount = Math.max(...lines.map((line) => Array.from(line).length));
  container.textContent = "";
  let index = 0;
  lines.forEach((line, row) => {
    const linePre = document.createElement("pre");
    linePre.className = "ascii-line";
    linePre.setAttribute("aria-hidden", "true");
    Array.from(line).forEach((char, column) => {
      const span = document.createElement("span");
      span.textContent = char;
      linePre.appendChild(span);
      glyphs.push({
        element: span,
        original: char,
        row,
        column,
        noise: noiseFor(row, column),
        mutable: char.trim().length > 0,
        index,
        x: 0,
        y: 0,
        lastBrightness: 1,
        lastScale: 1,
      });
      index += 1;
    });
    container.appendChild(linePre);
  });
}

function cacheGlyphMetrics() {
  glyphs.forEach((glyph) => {
    const rect = glyph.element.getBoundingClientRect();
    glyph.x = rect.left + rect.width / 2;
    glyph.y = rect.top + rect.height / 2;
  });
}

function mutableGlyphCount() {
  return glyphs.filter((glyph) => glyph.mutable).length;
}

function preferredAsciiMode() {
  const width = asciiWindow?.clientWidth ?? window.innerWidth;
  return width < 420 ? "compact" : "full";
}

function fitAsciiToWindow() {
  if (!container || !asciiWindow || lines.length === 0) {
    return;
  }

  const nextMode = preferredAsciiMode();
  if (nextMode !== asciiMode) {
    asciiMode = nextMode;
    lines = asciiMode === "compact" ? compactLines : fullLines;
    initializeGlyphs();
    if (glyphCounterStarted && glyphCountElement) {
      glyphCountElement.textContent = String(mutableGlyphCount());
    }
  }

  const availableWidth = Math.max(180, asciiWindow.clientWidth - 28);
  const fontSize = Math.min(
    12.5,
    Math.max(4.5, availableWidth / (maxColumnCount * 0.57)),
  );
  container.style.fontSize = `${fontSize.toFixed(2)}px`;
  window.requestAnimationFrame(cacheGlyphMetrics);
}

function isTheme(value: string | null): value is Theme {
  return themes.includes(value as Theme);
}

function setTheme(theme: Theme, persist = true) {
  document.documentElement.dataset.theme = theme;
  if (persist) {
    try {
      window.localStorage.setItem("asciium.theme", theme);
    } catch {}
  }

  themeButtons.forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.themeOption === theme),
    );
  });
  if (themeNameElement) {
    themeNameElement.textContent = theme;
  }
  document.dispatchEvent(new CustomEvent("asciium:themechange"));
}

function resetGlyphs() {
  glyphs.forEach((glyph) => {
    glyph.element.style.filter = "";
    glyph.element.style.opacity = "";
    glyph.element.style.transform = "";
    glyph.lastBrightness = 1;
    glyph.lastScale = 1;
  });
}

function isMotionPaused() {
  return motionPaused || reducedMotionQuery.matches;
}

function syncMotionPreference() {
  if (!(motionToggle instanceof HTMLButtonElement)) {
    return;
  }

  if (reducedMotionQuery.matches) {
    motionToggle.disabled = true;
    motionToggle.setAttribute("aria-pressed", "true");
    motionToggle.textContent = "motion reduced";
    return;
  }

  motionToggle.disabled = false;
  motionToggle.setAttribute("aria-pressed", String(motionPaused));
  motionToggle.textContent = motionPaused ? "wake the room" : "pause motion";
}

function setStateText(text: string) {
  if (exhibitStateElement && exhibitStateElement.textContent !== text) {
    exhibitStateElement.textContent = text;
  }
}

function setMotionPaused(paused: boolean) {
  motionPaused = paused;
  document.documentElement.classList.toggle("motion-paused", paused);
  syncMotionPreference();
  if (paused) {
    pulses.length = 0;
    flickers.length = 0;
    draftStart = 0;
    resetGlyphs();
    drawAmbient(performance.now(), true);
    if (bootComplete) {
      setStateText("resting");
    }
  } else {
    nextDraftAt = performance.now() + 12000 + Math.random() * 8000;
    if (bootComplete) {
      setStateText("glowing");
    }
  }
}

function isDraftActive(now: number) {
  return draftStart > 0 && now - draftStart < draftDuration;
}

function draftBoost(glyph: Glyph, now: number) {
  const progress = (now - draftStart) / draftDuration;
  if (progress < 0 || progress >= 1) {
    return 0;
  }

  const envelope = clamp01(progress / 0.14) * clamp01((1 - progress) / 0.18);
  const front = -0.2 + progress * 1.4;
  let position = maxColumnCount <= 1 ? 0 : glyph.column / maxColumnCount;
  if (draftDirection < 0) {
    position = 1 - position;
  }
  position = clamp01(position + (glyph.noise - 0.5) * 0.08);

  const distance = position - front;
  const gaussian = Math.exp(-(distance * distance) / (2 * 0.075 * 0.075));
  return gaussian * envelope * (0.55 + glyph.noise * 0.25);
}

function updateSlowTick(now: number) {
  for (let index = pulses.length - 1; index >= 0; index -= 1) {
    if (now - pulses[index].start > 1500) {
      pulses.splice(index, 1);
    }
  }
  for (let index = flickers.length - 1; index >= 0; index -= 1) {
    if (now - flickers[index].start > flickers[index].duration) {
      flickers.splice(index, 1);
    }
  }

  if (!bootComplete) {
    return;
  }

  if (now >= nextFlickerAt) {
    const mutableGlyphs = glyphs.filter((glyph) => glyph.mutable);
    if (mutableGlyphs.length > 0 && flickers.length < 2) {
      const glyph =
        mutableGlyphs[Math.floor(Math.random() * mutableGlyphs.length)];
      flickers.push({
        glyphIndex: glyph.index,
        start: now,
        duration: 260 + Math.random() * 240,
      });
    }
    nextFlickerAt = now + 1400 + Math.random() * 2400;
  }

  if (!isDraftActive(now) && now >= nextDraftAt) {
    draftStart = now;
    draftDirection = Math.random() < 0.5 ? 1 : -1;
    nextDraftAt = now + 45000 + Math.random() * 30000;
  }

  if (!motionPaused && !reducedMotionQuery.matches) {
    setStateText(isDraftActive(now) ? "a draft passes" : "glowing");
  }
}

function updateVisuals(now: number) {
  const flickerDepths: number[] = [];
  flickers.forEach((flicker) => {
    const progress = (now - flicker.start) / flicker.duration;
    if (progress >= 0 && progress <= 1) {
      flickerDepths[flicker.glyphIndex] = Math.sin(Math.PI * progress) * 0.42;
    }
  });

  const draftActive = isDraftActive(now);
  const timeSec = now / 1000;

  glyphs.forEach((glyph) => {
    if (!glyph.mutable) {
      return;
    }

    const shimmer =
      Math.sin(timeSec * (0.9 + glyph.noise * 0.8) + glyph.noise * 31.4) *
      0.045;
    let brightness = 1 + shimmer - (flickerDepths[glyph.index] ?? 0);
    let scale = 1;

    if (draftActive) {
      const boost = draftBoost(glyph, now);
      brightness += boost * 0.75;
      scale += boost * 0.05;
    }

    if (pointer.active) {
      const dx = glyph.x - pointer.x;
      const dy = glyph.y - pointer.y;
      const distance = Math.hypot(dx, dy);
      const proximity = Math.max(0, 1 - distance / 130);
      if (proximity > 0) {
        brightness += proximity * 0.5;
        scale += proximity * 0.03;
      }
    }

    pulses.forEach((pulse) => {
      const age = now - pulse.start;
      const radius = age * 0.38;
      const distance = Math.hypot(glyph.x - pulse.x, glyph.y - pulse.y);
      const band = Math.max(0, 1 - Math.abs(distance - radius) / 72);
      const decay = Math.max(0, 1 - age / 1400);
      const warmth = band * decay;
      if (warmth > 0) {
        brightness += warmth * 0.85;
        scale += warmth * 0.05;
      }
    });

    const changed =
      Math.abs(brightness - glyph.lastBrightness) > 0.008 ||
      Math.abs(scale - glyph.lastScale) > 0.004;
    if (changed) {
      glyph.lastBrightness = brightness;
      glyph.lastScale = scale;
      glyph.element.style.filter = `brightness(${brightness.toFixed(3)})`;
      glyph.element.style.transform =
        scale > 1.004 ? `scale(${scale.toFixed(3)})` : "";
    }
  });
}

function startGlyphCounter() {
  if (!glyphCountElement || glyphCounterStarted) {
    return;
  }
  glyphCounterStarted = true;

  const glyphCount = mutableGlyphCount();
  if (reducedMotionQuery.matches) {
    glyphCountElement.textContent = String(glyphCount);
    return;
  }

  const counter = new CountUp(glyphCountElement, glyphCount, {
    duration: 1.35,
    startVal: 0,
    useGrouping: false,
  });
  counter.start();
}

function wait(duration: number) {
  return new Promise((resolve) => window.setTimeout(resolve, duration));
}

async function typeBootLine(line: HTMLElement) {
  const text = line.textContent?.trim() ?? "";
  line.textContent = "";
  line.classList.add("is-visible");

  for (const char of text) {
    line.textContent += char;
    await wait(16 + Math.random() * 18);
  }
}

function completeBoot() {
  bootComplete = true;
  container?.classList.remove("is-booting");
  bootPanel?.classList.remove("is-active");
  bootPanel?.classList.add("is-complete");
  setStateText(reducedMotionQuery.matches ? "still" : "glowing");
  nextFlickerAt = performance.now() + 1200;
  nextDraftAt = performance.now() + 16000 + Math.random() * 10000;
  try {
    window.sessionStorage.setItem("asciium.booted", "true");
  } catch {}
  startGlyphCounter();
}

async function runBootSequence() {
  let bootWasShown = false;
  try {
    bootWasShown = window.sessionStorage.getItem("asciium.booted") === "true";
  } catch {}

  if (bootWasShown || reducedMotionQuery.matches) {
    completeBoot();
    return;
  }

  container?.classList.add("is-booting");
  bootPanel?.classList.add("is-active");
  await wait(320);
  for (const line of bootLines) {
    await typeBootLine(line);
    await wait(220);
  }
  await wait(500);
  completeBoot();
}

function parseRgbVariable() {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--ambient-rgb")
    .trim();
  const parts = value.split(/\s+/).map(Number);
  return parts.length === 3 && parts.every(Number.isFinite)
    ? (parts as [number, number, number])
    : ([255, 178, 92] as const);
}

let ambientContext: CanvasRenderingContext2D | null = null;
let ambientWidth = 0;
let ambientHeight = 0;

function seedEmbers() {
  embers.length = 0;
  const count = Math.max(
    22,
    Math.min(64, Math.floor((ambientWidth * ambientHeight) / 26000)),
  );
  for (let index = 0; index < count; index += 1) {
    embers.push({
      x0: Math.random() * ambientWidth,
      y0: Math.random() * ambientHeight,
      speed: 3.5 + Math.random() * 6.5,
      swayAmplitude: 5 + Math.random() * 11,
      swaySpeed: 0.06 + Math.random() * 0.12,
      phase: Math.random() * Math.PI * 2,
      twinkle: 0.4 + Math.random() * 0.9,
      size: 9 + Math.random() * 5,
      alpha: 0.08 + Math.random() * 0.14,
      char: emberChars[Math.floor(Math.random() * emberChars.length)],
    });
  }
}

function resizeAmbient() {
  if (!(canvas instanceof HTMLCanvasElement)) {
    return;
  }

  const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  ambientWidth = window.innerWidth;
  ambientHeight = window.innerHeight;
  canvas.width = Math.floor(ambientWidth * ratio);
  canvas.height = Math.floor(ambientHeight * ratio);
  ambientContext = canvas.getContext("2d");
  ambientContext?.setTransform(ratio, 0, 0, ratio, 0, 0);
  seedEmbers();
  drawAmbient(performance.now(), true);
}

function drawAmbient(now: number, force = false) {
  if (!ambientContext || (!force && isMotionPaused())) {
    return;
  }

  const [red, green, blue] = parseRgbVariable();
  const context = ambientContext;

  context.clearRect(0, 0, ambientWidth, ambientHeight);
  context.textBaseline = "middle";
  context.textAlign = "center";

  const timeSec = now / 1000;
  const pointerOffsetX = pointer.active
    ? (pointer.x / Math.max(1, ambientWidth) - 0.5) * 9
    : 0;
  const pointerOffsetY = pointer.active
    ? (pointer.y / Math.max(1, ambientHeight) - 0.5) * 6
    : 0;
  const wrapHeight = ambientHeight + 48;

  embers.forEach((ember) => {
    const travelled = (ember.y0 - ember.speed * timeSec) % wrapHeight;
    const y = ((travelled + wrapHeight) % wrapHeight) - 24;
    const x =
      ember.x0 +
      Math.sin(timeSec * ember.swaySpeed * 6 + ember.phase) *
        ember.swayAmplitude +
      pointerOffsetX;
    const twinkle =
      0.62 + 0.38 * Math.sin(timeSec * ember.twinkle * 2 + ember.phase * 3);
    const alpha = ember.alpha * twinkle;

    context.font = `${ember.size}px SiteFont, monospace`;
    context.fillStyle = `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(3)})`;
    context.fillText(ember.char, x, y + pointerOffsetY);
  });
}

function animate(now: number) {
  if (!isMotionPaused()) {
    if (now - lastSlowTick > 90) {
      updateSlowTick(now);
      lastSlowTick = now;
    }
    if (bootComplete) {
      updateVisuals(now);
    }
    if (now - lastAmbientUpdate > 50) {
      drawAmbient(now);
      lastAmbientUpdate = now;
    }
  }
  window.requestAnimationFrame(animate);
}

asciiMode = preferredAsciiMode();
lines = asciiMode === "compact" ? compactLines : fullLines;
initializeGlyphs();
fitAsciiToWindow();
cacheGlyphMetrics();
resizeAmbient();

const currentTheme = document.documentElement.dataset.theme ?? null;
setTheme(isTheme(currentTheme) ? currentTheme : "lamp", false);

themeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const theme = button.dataset.themeOption ?? null;
    if (isTheme(theme)) {
      setTheme(theme);
    }
  });
});

function triggerPulse(x: number, y: number) {
  if (isMotionPaused()) {
    return;
  }
  pulses.push({ x, y, start: performance.now() });
}

window.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
    return;
  }
  const themeIndex = Number(event.key) - 1;
  if (themeIndex >= 0 && themeIndex < themes.length) {
    setTheme(themes[themeIndex]);
    return;
  }
  if (event.key.toLowerCase() === "p" && asciiWindow) {
    const rect = asciiWindow.getBoundingClientRect();
    triggerPulse(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }
});

motionToggle?.addEventListener("click", () => {
  setMotionPaused(!motionPaused);
});

mainElement?.addEventListener("pointermove", (event) => {
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  pointer.active = true;
});

mainElement?.addEventListener("pointerleave", () => {
  pointer.active = false;
});

mainElement?.addEventListener("pointerdown", (event) => {
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  pointer.active = true;

  const target = event.target;
  if (target instanceof HTMLElement && target.closest("button, a") === null) {
    triggerPulse(event.clientX, event.clientY);
  }
});

document.addEventListener("asciium:themechange", () => {
  drawAmbient(performance.now(), true);
});

window.addEventListener("resize", () => {
  fitAsciiToWindow();
  resizeAmbient();
});
window.addEventListener("scroll", cacheGlyphMetrics, { passive: true });
reducedMotionQuery.addEventListener("change", () => {
  syncMotionPreference();
  resetGlyphs();
  drawAmbient(performance.now(), true);
});
document.fonts.ready.then(() => {
  fitAsciiToWindow();
  drawAmbient(performance.now(), true);
});

if ("ResizeObserver" in window && asciiWindow) {
  new ResizeObserver(fitAsciiToWindow).observe(asciiWindow);
}

syncMotionPreference();
resetGlyphs();
void runBootSequence();
window.requestAnimationFrame(animate);
