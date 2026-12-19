import { CountUp } from "countup.js";

type Glyph = {
  element: HTMLSpanElement;
  original: string;
  row: number;
  column: number;
  noise: number;
  mutable: boolean;
  x: number;
  y: number;
};

type Shockwave = {
  x: number;
  y: number;
  start: number;
};

const themes = ["phosphor", "amber", "cyan", "ghost"] as const;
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
const shockwaves: Shockwave[] = [];

// replacement characters
const glitchChars = "@%&#$*+=-:.!0123456789/\\|<>[]{}~^";
const ambientChars = " .·:;+=xX#%@";
const pointer = { x: 0, y: 0, active: false };
const reducedMotionQuery = window.matchMedia(
  "(prefers-reduced-motion: reduce)",
);

let motionPaused = false;
let bootComplete = false;
let cycleStart = performance.now() + 1200;
let lastGlyphUpdate = 0;
let lastAmbientUpdate = 0;
let glyphCounterStarted = false;

function noiseFor(row: number, column: number) {
  const value = Math.sin(row * 12.9898 + column * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function randomGlitchChar() {
  return glitchChars[Math.floor(Math.random() * glitchChars.length)];
}

function initializeGlyphs() {
  if (!container || lines.length === 0) {
    return;
  }

  glyphs.length = 0;
  maxColumnCount = Math.max(...lines.map((line) => Array.from(line).length));
  container.textContent = "";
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
        x: 0,
        y: 0,
      });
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
    cycleStart = performance.now() + 500;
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
    glyph.element.textContent = glyph.original;
    glyph.element.style.filter = "";
    glyph.element.style.opacity = "";
    glyph.element.style.transform = "";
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
  motionToggle.textContent = motionPaused ? "resume motion" : "pause motion";
}

function setMotionPaused(paused: boolean) {
  motionPaused = paused;
  document.documentElement.classList.toggle("motion-paused", paused);
  syncMotionPreference();
  if (paused) {
    shockwaves.length = 0;
    resetGlyphs();
    drawAmbient(performance.now(), true);
  } else {
    cycleStart = performance.now();
  }
}

function wavePosition(glyph: Glyph, mode: number, maxColumn: number) {
  const x = maxColumn <= 1 ? 0 : glyph.column / maxColumn;
  const y = lines.length <= 1 ? 0 : glyph.row / (lines.length - 1);
  let wave = x;

  if (mode === 1) {
    wave = 1 - x;
  } else if (mode === 2) {
    wave = x * 0.55 + y * 0.45;
  } else if (mode === 3) {
    wave = clamp01(Math.hypot((x - 0.5) * 1.7, (y - 0.5) * 2.4) / 1.1);
  }

  return clamp01(wave + (glyph.noise - 0.5) * 0.14);
}

function shouldScramble(glyph: Glyph, progress: number, mode: number) {
  if (!glyph.mutable || progress < 0.26 || progress >= 0.78) {
    return false;
  }

  const position = wavePosition(glyph, mode, maxColumnCount);
  const fragmentation = asciiMode === "compact" ? 0.68 : 0.84;

  if (progress < 0.44) {
    return position <= ((progress - 0.26) / 0.18) * fragmentation;
  }
  if (progress < 0.56) {
    return position <= fragmentation;
  }
  return position >= ((progress - 0.56) / 0.22) * fragmentation;
}

function strongestShock(glyph: Glyph, now: number) {
  let strongest = 0;
  shockwaves.forEach((shockwave) => {
    const age = now - shockwave.start;
    const radius = age * 0.42;
    const distance = Math.hypot(glyph.x - shockwave.x, glyph.y - shockwave.y);
    const band = Math.max(0, 1 - Math.abs(distance - radius) / 64);
    const decay = Math.max(0, 1 - age / 1300);
    strongest = Math.max(strongest, band * decay);
  });
  return strongest;
}

function updateGlyphs(now: number) {
  if (lines.length === 0) {
    return;
  }

  for (let index = shockwaves.length - 1; index >= 0; index -= 1) {
    if (now - shockwaves[index].start > 1400) {
      shockwaves.splice(index, 1);
    }
  }

  const cycleDuration = 8600;
  const elapsed = now - cycleStart;
  const cycle = Math.max(0, Math.floor(elapsed / cycleDuration));
  const progress = elapsed < 0 ? 0 : (elapsed % cycleDuration) / cycleDuration;
  const mode = cycle % 4;

  glyphs.forEach((glyph) => {
    if (!glyph.mutable) {
      return;
    }

    const disrupted = strongestShock(glyph, now) > 0.16;
    const desired =
      disrupted || shouldScramble(glyph, progress, mode)
        ? randomGlitchChar()
        : glyph.original;
    if (glyph.element.textContent !== desired) {
      glyph.element.textContent = desired;
    }
  });

  if (bootComplete && exhibitStateElement) {
    if (progress < 0.26) {
      exhibitStateElement.textContent = "alive";
    } else if (progress < 0.44) {
      exhibitStateElement.textContent = "decaying";
    } else if (progress < 0.56) {
      exhibitStateElement.textContent = "chaotic";
    } else if (progress < 0.78) {
      exhibitStateElement.textContent = "reweaving";
    } else {
      exhibitStateElement.textContent = "alive";
    }
  }
}

function updateVisuals(now: number) {
  glyphs.forEach((glyph) => {
    if (!glyph.mutable) {
      return;
    }

    let influence = 0;
    let offsetX = 0;
    let offsetY = 0;

    if (pointer.active) {
      const dx = glyph.x - pointer.x;
      const dy = glyph.y - pointer.y;
      const distance = Math.hypot(dx, dy);
      const localInfluence = Math.max(0, 1 - distance / 135) * 0.55;
      if (distance > 0.1 && localInfluence > 0) {
        influence += localInfluence;
        offsetX += (dx / distance) * localInfluence * 7;
        offsetY += (dy / distance) * localInfluence * 7;
      }
    }

    shockwaves.forEach((shockwave) => {
      const age = now - shockwave.start;
      const radius = age * 0.42;
      const dx = glyph.x - shockwave.x;
      const dy = glyph.y - shockwave.y;
      const distance = Math.hypot(dx, dy);
      const band = Math.max(0, 1 - Math.abs(distance - radius) / 64);
      const decay = Math.max(0, 1 - age / 1300);
      const localInfluence = band * decay;
      if (distance > 0.1 && localInfluence > 0) {
        influence += localInfluence * 1.15;
        offsetX += (dx / distance) * localInfluence * 13;
        offsetY += (dy / distance) * localInfluence * 13;
      }
    });

    if (influence > 0.015) {
      const cappedInfluence = Math.min(1.35, influence);
      glyph.element.style.filter = `brightness(${(1 + cappedInfluence * 0.8).toFixed(2)})`;
      glyph.element.style.opacity = `${Math.max(0.42, 1 - cappedInfluence * 0.12).toFixed(2)}`;
      glyph.element.style.transform = `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0) scale(${(1 + cappedInfluence * 0.11).toFixed(3)})`;
    } else if (glyph.element.style.filter) {
      glyph.element.style.filter = "";
      glyph.element.style.opacity = "";
      glyph.element.style.transform = "";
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
    await wait(11 + Math.random() * 14);
  }
}

function completeBoot() {
  bootComplete = true;
  cycleStart = performance.now();
  container?.classList.remove("is-booting");
  bootPanel?.classList.remove("is-active");
  bootPanel?.classList.add("is-complete");
  if (exhibitStateElement) {
    exhibitStateElement.textContent = reducedMotionQuery.matches
      ? "static"
      : "alive";
  }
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
  await wait(260);
  for (const line of bootLines) {
    await typeBootLine(line);
    await wait(150);
  }
  await wait(420);
  completeBoot();
}

function parseRgbVariable() {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--ambient-rgb")
    .trim();
  const parts = value.split(/\s+/).map(Number);
  return parts.length === 3 && parts.every(Number.isFinite)
    ? (parts as [number, number, number])
    : ([110, 255, 168] as const);
}

let ambientContext: CanvasRenderingContext2D | null = null;
let ambientWidth = 0;
let ambientHeight = 0;
let ambientCell = 20;

function ambientHash(x: number, y: number) {
  let value = x * 374761393 + y * 668265263;
  value = (value ^ (value >> 13)) * 1274126177;
  return ((value ^ (value >> 16)) >>> 0) / 4294967295;
}

function resizeAmbient() {
  if (!(canvas instanceof HTMLCanvasElement)) {
    return;
  }

  const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  ambientWidth = window.innerWidth;
  ambientHeight = window.innerHeight;
  ambientCell = Math.max(18, Math.floor(ambientWidth / 72));
  canvas.width = Math.floor(ambientWidth * ratio);
  canvas.height = Math.floor(ambientHeight * ratio);
  ambientContext = canvas.getContext("2d");
  ambientContext?.setTransform(ratio, 0, 0, ratio, 0, 0);
  drawAmbient(performance.now(), true);
}

function drawAmbient(now: number, force = false) {
  if (!ambientContext || (!force && isMotionPaused())) {
    return;
  }

  const [red, green, blue] = parseRgbVariable();
  const context = ambientContext;

  context.clearRect(0, 0, ambientWidth, ambientHeight);
  context.font = `${Math.max(10, ambientCell * 0.58)}px SiteFont, monospace`;
  context.textBaseline = "top";

  const time = isMotionPaused() ? 0 : now * 0.00042;
  const columns = Math.ceil(ambientWidth / ambientCell) + 2;
  const rows = Math.ceil(ambientHeight / ambientCell) + 2;
  const pointerOffsetX = pointer.active
    ? (pointer.x / Math.max(1, ambientWidth) - 0.5) * 10
    : 0;
  const pointerOffsetY = pointer.active
    ? (pointer.y / Math.max(1, ambientHeight) - 0.5) * 7
    : 0;

  for (let row = 0; row < rows; row += 1) {
    const depth = row / rows;
    for (let column = 0; column < columns; column += 1) {
      const noise = ambientHash(column, row);
      const wave = Math.sin(column * 0.29 + row * 0.41 + time * 3.2);
      const density = 0.024 + depth * 0.118;
      if (noise >= density) {
        continue;
      }

      const charIndex =
        (Math.floor((noise / density) * ambientChars.length + wave * 2) +
          ambientChars.length) %
        ambientChars.length;
      const alpha = (0.026 + depth * 0.058) * (0.72 + Math.max(0, wave) * 0.28);
      const x =
        column * ambientCell +
        (row % 2 === 0 ? 0 : ambientCell / 2) +
        pointerOffsetX * (0.35 + depth);
      const y = row * ambientCell + pointerOffsetY * (0.25 + depth * 0.5);
      context.fillStyle = `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(3)})`;
      context.fillText(ambientChars[charIndex], x, y);
    }
  }
}

function animate(now: number) {
  if (!isMotionPaused()) {
    if (now - lastGlyphUpdate > 90) {
      updateGlyphs(now);
      lastGlyphUpdate = now;
    }
    updateVisuals(now);
    if (now - lastAmbientUpdate > 145) {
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
setTheme(isTheme(currentTheme) ? currentTheme : "phosphor", false);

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
  shockwaves.push({ x, y, start: performance.now() });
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
