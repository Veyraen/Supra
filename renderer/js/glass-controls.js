const BACKDROP_INTERVAL_MS = 100;

// Starts shortly after launch so the first hover already finds it running.
const INIT_DELAY_MS = 1500;

// Edge and surface of the glass. cornerRadius and zRadius are filled in from the
// size of the controls (see applyConfig).
const GLASS_CONFIG = {
  blurAmount: 0.1,
  refraction: 0.5,
  chromAberration: 0.03,
  edgeHighlight: 0.14,
  specular: 0.1,
  fresnel: 0.5,
  saturation: 0.1,
  brightness: 0.02,
  shadowOpacity: 0.28,
  shadowSpread: 6,
  shadowOffsetY: 2,
};

const overlay = document.getElementById("overlay");
const root = document.getElementById("controls-glass");
const backdrop = document.getElementById("controls-glass-backdrop");
const group = document.getElementById("window-controls");
const settingsPanel = document.getElementById("settings-panel");
const artwork = document.getElementById("track-artwork");

if (overlay && root && backdrop && group) {
  start();
}

function start() {
  let glass = null;
  let initPromise = null;
  let failed = false;
  let timer = null;

  function isVisible() {
    if (document.hidden) return false;
    if (document.body.classList.contains("is-pill")) return false;
    if (overlay.classList.contains("is-click-through")) return false;

    return (
      overlay.classList.contains("controls-visible") ||
      Boolean(settingsPanel?.classList.contains("is-open"))
    );
  }

  function getBackgroundCanvas() {
    const canvas = document.getElementById("kawarp-background");

    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;

    const style = getComputedStyle(canvas);

    if (style.display === "none" || style.visibility === "hidden") return null;

    return { canvas, filter: style.filter };
  }

  function isAnimated() {
    return (
      !overlay.classList.contains("is-low-power") &&
      Boolean(getBackgroundCanvas())
    );
  }

  function paintBackdrop() {
    const rootRect = root.getBoundingClientRect();

    if (rootRect.width < 1 || rootRect.height < 1) return false;

    const overlayRect = overlay.getBoundingClientRect();

    if (overlayRect.width < 1 || overlayRect.height < 1) return false;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(rootRect.width * dpr);
    const height = Math.round(rootRect.height * dpr);

    if (backdrop.width !== width || backdrop.height !== height) {
      backdrop.width = width;
      backdrop.height = height;
    }

    const ctx = backdrop.getContext("2d");

    ctx.save();

    ctx.filter = "none";
    ctx.fillStyle = "#0b0b0d";
    ctx.fillRect(0, 0, width, height);

    const left = rootRect.left - overlayRect.left;
    const top = rootRect.top - overlayRect.top;

    const source = getBackgroundCanvas();

    if (source) {
      const scaleX = source.canvas.width / overlayRect.width;
      const scaleY = source.canvas.height / overlayRect.height;

      ctx.filter = source.filter;
      ctx.drawImage(
        source.canvas,
        left * scaleX,
        top * scaleY,
        rootRect.width * scaleX,
        rootRect.height * scaleY,
        0,
        0,
        width,
        height,
      );
    } else if (artwork?.complete && artwork.naturalWidth > 0) {
      const scale = Math.max(
        overlayRect.width / artwork.naturalWidth,
        overlayRect.height / artwork.naturalHeight,
      );

      const offsetX = (overlayRect.width - artwork.naturalWidth * scale) / 2;
      const offsetY = (overlayRect.height - artwork.naturalHeight * scale) / 2;

      ctx.filter = `blur(${8 * dpr}px) brightness(0.4) saturate(1.3)`;
      ctx.drawImage(
        artwork,
        (left - offsetX) / scale,
        (top - offsetY) / scale,
        rootRect.width / scale,
        rootRect.height / scale,
        0,
        0,
        width,
        height,
      );
    }

    ctx.restore();

    return true;
  }

  function refresh() {
    if (!glass) return;

    if (paintBackdrop()) glass.markChanged(backdrop);
  }

  function applyConfig() {
    const height = group.getBoundingClientRect().height;

    if (height < 1) return;

    const radius = height / 2;

    const config = JSON.stringify({
      ...GLASS_CONFIG,
      cornerRadius: Math.round(radius * 10) / 10,
      zRadius:
        Math.round(Math.max(3, Math.min(radius, height * 0.4)) * 10) / 10,
    });

    if (group.dataset.config !== config) group.dataset.config = config;
  }

  function stopLoop() {
    clearInterval(timer);
    timer = null;
  }

  function sync() {
    if (!isVisible()) {
      stopLoop();
      return;
    }

    ensureInit();

    refresh();

    if (isAnimated() && !timer) {
      timer = setInterval(() => {
        if (!isVisible()) {
          stopLoop();
          return;
        }
        refresh();
      }, BACKDROP_INTERVAL_MS);
    } else if (!isAnimated()) {
      stopLoop();
    }
  }

  function ensureInit() {
    if (glass || initPromise || failed) return;

    initPromise = (async () => {
      try {
        const { LiquidGlass } =
          await import("../../node_modules/@ybouane/liquidglass/dist/index.js");

        applyConfig();
        paintBackdrop();

        glass = await LiquidGlass.init({
          root,
          glassElements: [group],
        });

        overlay.classList.add("glass-controls");

        sync();
      } catch (error) {
        failed = true;
        console.warn("Liquid glass controls are unavailable:", error);
      }
    })();
  }

  const observer = new MutationObserver(sync);

  observer.observe(overlay, { attributes: true, attributeFilter: ["class"] });
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["class"],
  });

  if (settingsPanel) {
    observer.observe(settingsPanel, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }

  new ResizeObserver(() => {
    applyConfig();
    refresh();
  }).observe(group);

  // The new artwork is read when the controls are next shown.
  artwork?.addEventListener("load", () => {
    if (isVisible()) refresh();
  });

  document.addEventListener("visibilitychange", sync);

  window.addEventListener("pagehide", () => {
    stopLoop();
    glass?.destroy();
  });

  setTimeout(ensureInit, INIT_DELAY_MS);
}
