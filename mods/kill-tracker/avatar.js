/**
 * Bonkverse — skin pictures for the panel (RFC-0007: Game tab)
 *
 * Draws a player's bonk.io skin as a small round picture. The skin comes
 * from bonk's player list (each player sends it when they join: a base
 * color and up to 16 layers), and the shapes are bonk's own white SVG
 * pictures (GameResources.svgStrings in the game frame). Each layer is
 * drawn white, then recolored in one step ("source-in"), the same way the
 * Bonkverse replay renderer and skin gallery do it.
 *
 *   BonkverseAvatar.dataUrl(skin, shapes, size) → Promise<string | null>
 *
 * Results are cached by skin, so redrawing the panel twice a second costs
 * nothing. A bad layer is skipped instead of failing the whole picture.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BonkverseAvatar = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const DEFAULT_BC = 4492031;     // bonk's default skin background
  const SHAPE_UNITS = 15;         // skins are authored on a 15-unit radius
  const MAX_LAYERS = 16;

  const shapeImages = new Map();  // data URI → Promise<HTMLImageElement | null>
  const results = new Map();      // cache key → Promise<string | null>

  const toHex = (n) => '#' + ((Number(n) >>> 0) & 0xffffff).toString(16).padStart(6, '0');

  function loadShape(src) {
    if (!shapeImages.has(src)) {
      shapeImages.set(src, new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      }));
    }
    return shapeImages.get(src);
  }

  /** Only the fields bonk itself accepts (it skips the same bad layers). */
  function cleanLayers(skin, shapes) {
    const out = [];
    for (const raw of (skin?.layers || []).slice(0, MAX_LAYERS)) {
      if (!raw) continue;
      const id = raw.id | 0;
      if (id < 1 || id >= shapes.length || typeof shapes[id] !== 'string') continue;
      const scale = Math.abs(Number(raw.scale));
      if (!Number.isFinite(scale) || scale > 999 || scale * 1 < 0.002) continue;
      const x = Number(raw.x), y = Number(raw.y), angle = Number(raw.angle);
      if (![x, y, angle].every(Number.isFinite) || Math.abs(x) > 9999 || Math.abs(y) > 9999) continue;
      out.push({ id, scale, angle, x, y, flipX: !!raw.flipX, flipY: !!raw.flipY, color: Number(raw.color) || 0 });
    }
    return out;
  }

  async function draw(skin, shapes, size) {
    const ratio = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const px = Math.round(size * ratio);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d');
    const scratch = document.createElement('canvas');
    scratch.width = scratch.height = px;
    const g = scratch.getContext('2d');
    const r = px / 2;

    const layers = cleanLayers(skin, shapes);
    const images = await Promise.all(layers.map((l) => loadShape(shapes[l.id])));

    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = toHex(Number.isFinite(skin?.bc) ? skin.bc : DEFAULT_BC);
    ctx.fillRect(0, 0, px, px);

    // Layer 0 is on top, so paint from the last layer to the first.
    for (let i = layers.length - 1; i >= 0; i--) {
      const L = layers[i];
      const img = images[i];
      if (!img) continue;
      const w = img.width * L.scale;
      const h = img.height * L.scale;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, px, px);
      g.translate(r, r);
      g.scale(r / SHAPE_UNITS, r / SHAPE_UNITS);
      g.translate(L.x, L.y);
      g.rotate(L.angle * Math.PI / 180);
      g.scale(L.flipX ? -1 : 1, L.flipY ? -1 : 1);
      g.globalCompositeOperation = 'source-over';
      g.drawImage(img, -w / 2, -h / 2, w, h);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = toHex(L.color);
      g.fillRect(-w / 2, -h / 2, w, h);
      g.globalCompositeOperation = 'source-over';
      ctx.drawImage(scratch, 0, 0);
    }
    ctx.restore();
    return canvas.toDataURL('image/png');
  }

  function dataUrl(skin, shapes, size = 28) {
    if (!skin || !Array.isArray(shapes) || typeof document === 'undefined') return Promise.resolve(null);
    const key = size + '|' + JSON.stringify(skin);
    if (!results.has(key)) {
      results.set(key, draw(skin, shapes, size).catch(() => null));
      if (results.size > 300) results.delete(results.keys().next().value);
    }
    return results.get(key);
  }

  /** The finished picture if it's ready now, else null (and starts drawing). */
  function ready(skin, shapes, size, onReady) {
    if (!skin || !Array.isArray(shapes)) return null;
    const key = size + '|' + JSON.stringify(skin);
    const done = readyCache.get(key);
    if (done !== undefined) return done;
    if (!pending.has(key)) {
      pending.add(key);
      dataUrl(skin, shapes, size).then((url) => {
        readyCache.set(key, url);
        pending.delete(key);
        if (url && onReady) onReady();
      });
    }
    return null;
  }
  const readyCache = new Map();
  const pending = new Set();

  return { dataUrl, ready, cleanLayers };
});
