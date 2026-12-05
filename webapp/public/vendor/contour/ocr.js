'use strict';
/**
 * On-device OCR for Coffee "Snap poster / slide" (#263); one shared loader for the badge scan later (#259).
 * Tesseract.js is self-hosted under /vendor/tesseract/ (no CDN) and loaded only on first use; recognition runs
 * in its Web Worker. The photo, the crop and the text never leave the device: the only requests are the
 * vendor files (worker, wasm core, eng traineddata), which the worker caches in IndexedDB.
 * Preprocessing (canvas): EXIF orientation, crop, scale to ≤1600 px long edge, grayscale,
 * contrast stretch (2nd–98th percentile), Otsu threshold with dark-background inversion.
 * Phone-photo hardening (readSmart, #263): huge photos (12 MP+) are scaled down at decode; low light gets a
 * gamma lift + light denoise; small skew is measured (projection profile) and rotated out; a weak first read is
 * retried sideways (when the row/column profile suggests it), with an adaptive (Sauvola) threshold for uneven
 * light, and upside down, keeping the read the caller's matcher likes best.
 * suggestCrop proposes the crop box on the largest text block near the top (the title).
 * UMD: window.PapersClawOcr in the browser; pure pixel helpers via module.exports in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PapersClawOcr = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // MoCHI: the app can live under a sub-path, so the vendor base is configurable (default unchanged).
  const VENDOR = (typeof self !== 'undefined' && self.MOCHI_OCR_VENDOR) || '/vendor/tesseract';
  const MAX_EDGE = 1600;

  // ---- pure helpers (unit tested) ----
  /** Normalised crop {x,y,w,h} (0–1) → integer source rect inside w×h, at least 16 px. */
  function cropRect(crop, width, height) {
    const c = crop || { x: 0, y: 0, w: 1, h: 1 };
    const clamp = (v) => Math.max(0, Math.min(1, Number(v) || 0));
    const x0 = clamp(c.x); const y0 = clamp(c.y);
    const x1 = Math.max(x0, clamp(c.x + c.w)); const y1 = Math.max(y0, clamp(c.y + c.h));
    const sx = Math.floor(x0 * width); const sy = Math.floor(y0 * height);
    const sw = Math.max(Math.min(16, width - sx), Math.round((x1 - x0) * width));
    const sh = Math.max(Math.min(16, height - sy), Math.round((y1 - y0) * height));
    return { sx, sy, sw: Math.min(sw, width - sx), sh: Math.min(sh, height - sy) };
  }

  /** Output size: long edge ≤ maxEdge; small crops are enlarged up to 2× (Tesseract likes ~30 px text). */
  function fitSize(w, h, maxEdge = MAX_EDGE) {
    const long = Math.max(w, h) || 1;
    let s = Math.min(1, maxEdge / long);
    if (long < 1000) s = Math.min(2, maxEdge / long, 1000 / long);
    return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)), scale: s };
  }

  /** RGBA → luminance (Rec. 601). */
  function toGray(rgba) {
    const n = rgba.length >> 2;
    const g = new Uint8ClampedArray(n);
    for (let i = 0, j = 0; i < n; i += 1, j += 4) g[i] = (rgba[j] * 299 + rgba[j + 1] * 587 + rgba[j + 2] * 114) / 1000;
    return g;
  }

  function histogram(gray) {
    const h = new Uint32Array(256);
    for (let i = 0; i < gray.length; i += 1) h[gray[i]] += 1;
    return h;
  }

  function percentile(hist, total, p) {
    const target = total * p;
    let acc = 0;
    for (let v = 0; v < 256; v += 1) { acc += hist[v]; if (acc >= target) return v; }
    return 255;
  }

  /** In place: map [p2, p98] to [0, 255] (clips glare and deep shadow). Returns the bounds. */
  function contrastStretch(gray, lowP = 0.02, highP = 0.98) {
    const hist = histogram(gray);
    const lo = percentile(hist, gray.length, lowP);
    const hi = percentile(hist, gray.length, highP);
    if (hi - lo < 8) return { lo, hi, applied: false };
    const k = 255 / (hi - lo);
    for (let i = 0; i < gray.length; i += 1) gray[i] = (gray[i] - lo) * k;
    return { lo, hi, applied: true };
  }

  /** Otsu's threshold on a grayscale buffer. */
  function otsuThreshold(gray) {
    const hist = histogram(gray);
    const total = gray.length;
    let sum = 0;
    for (let v = 0; v < 256; v += 1) sum += v * hist[v];
    let sumB = 0; let wB = 0; let best = 0; let t = 127;
    for (let v = 0; v < 256; v += 1) {
      wB += hist[v];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += v * hist[v];
      const mB = sumB / wB; const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; t = v; }
    }
    return t;
  }

  /** In place: black text on white. If most pixels end up dark (light text on a dark slide), invert. */
  function binarize(gray, t = otsuThreshold(gray)) {
    let dark = 0;
    for (let i = 0; i < gray.length; i += 1) { const d = gray[i] <= t; gray[i] = d ? 0 : 255; if (d) dark += 1; }
    const inverted = dark > gray.length / 2;
    if (inverted) for (let i = 0; i < gray.length; i += 1) gray[i] = 255 - gray[i];
    return { threshold: t, inverted };
  }

  function grayToRgba(gray, out) {
    for (let i = 0, j = 0; i < gray.length; i += 1, j += 4) { out[j] = gray[i]; out[j + 1] = gray[i]; out[j + 2] = gray[i]; out[j + 3] = 255; }
    return out;
  }

  /** The whole pixel pipeline on RGBA bytes (in place): grayscale → stretch → threshold. */
  function preprocessPixels(rgba, { threshold = true } = {}) {
    const gray = toGray(rgba);
    const stretch = contrastStretch(gray);
    const bin = threshold ? binarize(gray) : null;
    grayToRgba(gray, rgba);
    return { stretch, bin };
  }

  // ---- phone-photo helpers (pure, unit tested) ----
  /** Long edge the decoder keeps: phone photos (4000×3000 and up) are scaled to ≤ maxEdge at decode. */
  function decodeTarget(w, h, maxEdge = 3200) {
    const long = Math.max(w, h) || 1;
    if (long <= maxEdge) return { width: w, height: h, scale: 1 };
    const s = maxEdge / long;
    return { width: Math.round(w * s), height: Math.round(h * s), scale: s };
  }

  /** HEIC/HEIF by MIME type, file name, or the ISO-BMFF brand in the first bytes. */
  function looksHeic({ type = '', name = '', head = null } = {}) {
    if (/image\/hei[cf]/i.test(type) || /\.hei[cf]$/i.test(name)) return true;
    if (head && head.length >= 12) {
      const brand = String.fromCharCode(...head.slice(4, 12));
      return /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(brand);
    }
    return false;
  }

  /** Median and mean of a grayscale buffer. */
  function grayStats(gray) {
    const hist = histogram(gray);
    let sum = 0;
    for (let v = 0; v < 256; v += 1) sum += v * hist[v];
    return { median: percentile(hist, gray.length, 0.5), mean: sum / (gray.length || 1), hist };
  }

  /** In place: brighten dark photos (gamma < 1). */
  function gammaLift(gray, gamma = 0.6) {
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v += 1) lut[v] = 255 * Math.pow(v / 255, gamma);
    for (let i = 0; i < gray.length; i += 1) gray[i] = lut[gray[i]];
  }

  /** 3×3 box blur (sensor noise in low light, moiré from a projected slide). Returns a new buffer. */
  function boxBlur3(gray, w, h) {
    const out = new Uint8ClampedArray(gray.length);
    for (let y = 0; y < h; y += 1) {
      const y0 = y > 0 ? y - 1 : 0; const y1 = y < h - 1 ? y + 1 : h - 1;
      for (let x = 0; x < w; x += 1) {
        const x0 = x > 0 ? x - 1 : 0; const x1 = x < w - 1 ? x + 1 : w - 1;
        let s = 0; let n = 0;
        for (let yy = y0; yy <= y1; yy += 1) for (let xx = x0; xx <= x1; xx += 1) { s += gray[yy * w + xx]; n += 1; }
        out[y * w + x] = s / n;
      }
    }
    return out;
  }

  /**
   * Uneven light: the paper/screen brightness (75th percentile per tile, 6×6 tiles) varies by more than
   * `spread` grey levels across the photo.
   */
  function unevenLight(gray, w, h, spread = 48) {
    const tiles = 6; const vals = [];
    for (let ty = 0; ty < tiles; ty += 1) {
      for (let tx = 0; tx < tiles; tx += 1) {
        const hist = new Uint32Array(256); let n = 0;
        const xs = Math.floor((tx * w) / tiles); const xe = Math.floor(((tx + 1) * w) / tiles);
        const ys = Math.floor((ty * h) / tiles); const ye = Math.floor(((ty + 1) * h) / tiles);
        for (let y = ys; y < ye; y += 2) for (let x = xs; x < xe; x += 2) { hist[gray[y * w + x]] += 1; n += 1; }
        if (n) vals.push(percentile(hist, n, 0.75));
      }
    }
    vals.sort((a, b) => a - b);
    const lo = vals[Math.floor(vals.length * 0.15)] || 0; const hi = vals[Math.floor(vals.length * 0.85)] || 0;
    return hi - lo > spread;
  }

  /**
   * In place: Sauvola threshold (local mean m and deviation s over a window; dark if v < m·(1 + k(s/R − 1))),
   * with integral images so it is O(n). Light-on-dark (most pixels dark after Otsu) is inverted first.
   */
  function sauvola(gray, w, h, { window = 0, k = 0.2, R = 128, invert = 'auto' } = {}) {
    let inverted = invert === true;
    if (invert === 'auto') {
      const t = otsuThreshold(gray);
      let dark = 0;
      for (let i = 0; i < gray.length; i += 1) if (gray[i] <= t) dark += 1;
      inverted = dark > gray.length / 2;
    }
    if (inverted) for (let i = 0; i < gray.length; i += 1) gray[i] = 255 - gray[i];
    const r = Math.max(7, Math.round((window || Math.max(w, h) / 24) / 2));
    const W = w + 1;
    const sum = new Float64Array(W * (h + 1)); const sq = new Float64Array(W * (h + 1));
    for (let y = 1; y <= h; y += 1) {
      let rs = 0; let rq = 0;
      for (let x = 1; x <= w; x += 1) {
        const v = gray[(y - 1) * w + (x - 1)];
        rs += v; rq += v * v;
        sum[y * W + x] = sum[(y - 1) * W + x] + rs;
        sq[y * W + x] = sq[(y - 1) * W + x] + rq;
      }
    }
    const out = new Uint8ClampedArray(gray.length);
    for (let y = 0; y < h; y += 1) {
      const y0 = Math.max(0, y - r); const y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x += 1) {
        const x0 = Math.max(0, x - r); const x1 = Math.min(w, x + r + 1);
        const n = (x1 - x0) * (y1 - y0);
        const s1 = sum[y1 * W + x1] - sum[y0 * W + x1] - sum[y1 * W + x0] + sum[y0 * W + x0];
        const s2 = sq[y1 * W + x1] - sq[y0 * W + x1] - sq[y1 * W + x0] + sq[y0 * W + x0];
        const m = s1 / n;
        const sd = Math.sqrt(Math.max(0, s2 / n - m * m));
        out[y * w + x] = gray[y * w + x] < m * (1 + k * (sd / R - 1)) ? 0 : 255;
      }
    }
    gray.set(out);
    return { inverted, radius: r };
  }

  /** Dark-pixel coordinates of a binary buffer, sampled to at most `max` points. */
  function inkPoints(bin, w, h, max = 40000) {
    let n = 0;
    for (let i = 0; i < bin.length; i += 1) if (bin[i] === 0) n += 1;
    const step = Math.max(1, Math.ceil(n / max));
    const xs = []; const ys = [];
    let k = 0;
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (bin[y * w + x] === 0 && (k++ % step) === 0) { xs.push(x); ys.push(y); }
    return { xs, ys };
  }

  /** Variance of the projection of ink points onto the axis at `deg` (higher = text lines line up). */
  function profileScore(pts, w, h, deg, transpose = false) {
    const a = (deg * Math.PI) / 180; const sin = Math.sin(a); const cos = Math.cos(a);
    const size = Math.ceil(Math.hypot(w, h)) + 2;
    const bins = new Float64Array(size);
    const off = size / 2;
    for (let i = 0; i < pts.xs.length; i += 1) {
      const x = pts.xs[i] - w / 2; const y = pts.ys[i] - h / 2;
      const p = transpose ? x * cos + y * sin : -x * sin + y * cos;
      const b = Math.floor(p + off);
      if (b >= 0 && b < size) bins[b] += 1;
    }
    let s = 0; let q = 0;
    for (let i = 0; i < size; i += 1) { s += bins[i]; q += bins[i] * bins[i]; }
    return q / size - (s / size) * (s / size);
  }

  /**
   * Skew and quarter turn of a binary (0 = ink) image: the angle in [−maxDeg, maxDeg] whose horizontal projection
   * is sharpest, and whether the vertical projection is clearly sharper (text runs top-to-bottom → sideways).
   */
  function estimateOrientation(bin, w, h, { maxDeg = 12 } = {}) {
    const pts = inkPoints(bin, w, h);
    if (pts.xs.length < 200) return { skew: 0, sideways: false, confidence: 0 };
    const scan = (transpose) => {
      let best = { deg: 0, score: -1 };
      for (let d = -maxDeg; d <= maxDeg; d += 1) { const sc = profileScore(pts, w, h, d, transpose); if (sc > best.score) best = { deg: d, score: sc }; }
      for (let d = best.deg - 0.75; d <= best.deg + 0.75; d += 0.25) { const sc = profileScore(pts, w, h, d, transpose); if (sc > best.score) best = { deg: d, score: sc }; }
      return best;
    };
    const rows = scan(false); const cols = scan(true);
    const sideways = cols.score > rows.score * 1.35;
    const pick = sideways ? cols : rows;
    return { skew: Math.round(pick.deg * 100) / 100, sideways, confidence: Math.min(rows.score, cols.score) ? Math.max(rows.score, cols.score) / Math.min(rows.score, cols.score) : 0 };
  }

  /**
   * Text-line boxes of a binary image (0 = ink): run-length smoothing joins the letters of a line (horizontal gaps
   * < ~2% of the width), then 4-connected components. Kept: line-shaped boxes (width ≥ 2.5 × height, height
   * 4 px – 14% of the image) with a plausible ink share. Each box has the ink centroid (cy, 0 = top … 1 = bottom).
   */
  function textLines(bin, w, h, { gap = 0 } = {}) {
    const g = gap || Math.max(3, Math.round(w * 0.02));
    const sm = new Uint8Array(w * h); // 1 = smoothed ink
    for (let y = 0; y < h; y += 1) {
      let last = -1;
      for (let x = 0; x < w; x += 1) {
        if (bin[y * w + x] !== 0) continue;
        if (last >= 0 && x - last <= g) for (let k = last + 1; k < x; k += 1) sm[y * w + k] = 1;
        sm[y * w + x] = 1;
        last = x;
      }
    }
    const label = new Int32Array(w * h).fill(-1);
    const boxes = [];
    const stack = [];
    for (let i = 0; i < w * h; i += 1) {
      if (!sm[i] || label[i] >= 0) continue;
      const id = boxes.length;
      let x0 = w; let x1 = 0; let y0 = h; let y1 = 0; let area = 0;
      label[i] = id; stack.push(i);
      while (stack.length) {
        const j = stack.pop();
        const x = j % w; const y = (j - x) / w;
        area += 1;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && sm[j - 1] && label[j - 1] < 0) { label[j - 1] = id; stack.push(j - 1); }
        if (x < w - 1 && sm[j + 1] && label[j + 1] < 0) { label[j + 1] = id; stack.push(j + 1); }
        if (y > 0 && sm[j - w] && label[j - w] < 0) { label[j - w] = id; stack.push(j - w); }
        if (y < h - 1 && sm[j + w] && label[j + w] < 0) { label[j + w] = id; stack.push(j + w); }
      }
      boxes.push({ x0, x1, y0, y1, area });
    }
    const out = [];
    for (const b of boxes) {
      const bw = b.x1 - b.x0 + 1; const bh = b.y1 - b.y0 + 1;
      if (bh < 4 || bh > h * 0.14 || bw < bh * 2.5 || bw < 12) continue;
      let ink = 0; let ys = 0;
      for (let y = b.y0; y <= b.y1; y += 1) for (let x = b.x0; x <= b.x1; x += 1) if (bin[y * w + x] === 0) { ink += 1; ys += y - b.y0; }
      const fill = ink / (bw * bh);
      if (fill < 0.08 || fill > 0.75) continue;
      out.push({ x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, w: bw, h: bh, ink, cy: bh > 1 ? ys / ink / (bh - 1) : 0.5 });
    }
    return out;
  }

  /** Transpose a w×h buffer (→ h×w), i.e. turn it 90° (used to test the sideways reading). */
  function transpose(buf, w, h) {
    const out = new Uint8ClampedArray(buf.length);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) out[x * h + y] = buf[y * w + x];
    return out;
  }

  /**
   * Upright-ness from text lines: lower-case text has its ink low in the line (x-height band at the bottom,
   * thinner ascenders on top), so the mean ink centroid of upright lines sits below 0.5. Returns the weighted
   * mean centroid (0.5 = no evidence) and how much line evidence there was.
   */
  function lineCentroid(lines) {
    let wsum = 0; let c = 0;
    for (const l of lines) { const wt = l.w; wsum += wt; c += l.cy * wt; }
    return { cy: wsum ? c / wsum : 0.5, weight: wsum, count: lines.length };
  }

  /**
   * Is the photo sideways? Text lines run across (normal) or down (turned 90°): compare the total length of
   * line boxes in the image and in its transpose. Which way round (90 vs 270, or 0 vs 180) needs letters, so
   * the caller settles that with a quick OCR probe (orientationProbe).
   */
  function photoOrientationFromBinary(bin, w, h) {
    const across = textLines(bin, w, h);
    const down = textLines(transpose(bin, w, h), h, w);
    const len = (ls) => ls.reduce((s, l) => s + l.w, 0);
    const a = len(across); const d = len(down);
    const sideways = d > a * 1.8 && down.length >= 4;
    return { sideways, candidates: sideways ? [270, 90] : [0, 180], across: a, down: d };
  }

  /**
   * Crop suggestion (normalised {x,y,w,h}) on the title: text-line boxes; the tallest line in the top 70% seeds
   * the title, lines of similar height stacked under it (same column) join, then up to two smaller lines (the
   * authors). Null when no line stands out.
   */
  /** Pieces of one text row (large type has word gaps wider than the smoothing gap) joined into one line box. */
  function mergeRows(lines) {
    const out = [...lines].sort((a, b) => a.x0 - b.x0).map((l) => ({ ...l }));
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = 0; i < out.length && !merged; i += 1) {
        for (let j = i + 1; j < out.length && !merged; j += 1) {
          const a = out[i]; const b = out[j];
          const ov = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
          const ratio = a.h / b.h;
          const gapX = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
          if (ov >= 0.5 * Math.min(a.h, b.h) && ratio >= 0.6 && ratio <= 1.6 && gapX <= 1.5 * Math.max(a.h, b.h)) {
            const x0 = Math.min(a.x0, b.x0); const x1 = Math.max(a.x1, b.x1); const y0 = Math.min(a.y0, b.y0); const y1 = Math.max(a.y1, b.y1);
            out[i] = { ...a, x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, cy: (a.cy * a.w + b.cy * b.w) / (a.w + b.w) };
            out.splice(j, 1);
            merged = true;
          }
        }
      }
    }
    return out;
  }

  function suggestCrop(bin, w, h) {
    const lines = mergeRows(textLines(bin, w, h)).filter((l) => l.w >= w * 0.08);
    const top = lines.filter((l) => (l.y0 + l.y1) / 2 <= h * 0.7);
    if (!top.length) return null;
    const seed = top.reduce((m, l) => (l.h * Math.sqrt(l.w) > m.h * Math.sqrt(m.w) ? l : m), top[0]);
    const overlapX = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) / Math.min(a.w, b.w);
    const sel = [seed];
    const box = () => ({ x0: Math.min(...sel.map((l) => l.x0)), x1: Math.max(...sel.map((l) => l.x1)), y0: Math.min(...sel.map((l) => l.y0)), y1: Math.max(...sel.map((l) => l.y1)) });
    const near = (l, maxGap) => { const b = box(); const bb = { ...b, w: b.x1 - b.x0 + 1 }; const gapY = l.y0 > b.y1 ? l.y0 - b.y1 : (b.y0 > l.y1 ? b.y0 - l.y1 : 0); return gapY <= maxGap && overlapX(l, bb) >= 0.3; };
    let grew = true;
    while (grew) {
      grew = false;
      for (const l of lines) if (!sel.includes(l) && l.h >= seed.h * 0.6 && l.h <= seed.h * 1.6 && near(l, seed.h * 1.4)) { sel.push(l); grew = true; }
    }
    const titleBottom = box().y1;
    const below = lines.filter((l) => !sel.includes(l) && l.y0 > titleBottom && l.h < seed.h * 0.9).sort((p, q) => p.y0 - q.y0);
    for (const l of below.slice(0, 2)) if (near(l, seed.h * 2.2)) sel.push(l);
    const b = box();
    const padX = Math.max(w * 0.02, seed.h * 0.8); const padY = seed.h * 0.7;
    const x = Math.max(0, (b.x0 - padX) / w); const y = Math.max(0, (b.y0 - padY) / h);
    const r = Math.min(1, (b.x1 + padX) / w); const bt = Math.min(1, (b.y1 + padY) / h);
    return { x, y, w: Math.max(0.08, r - x), h: Math.max(0.08, bt - y) };
  }

  /**
   * Which pipeline a photo needs, from its grayscale statistics: low light (median < 70) → gamma + blur;
   * uneven light → adaptive threshold; else the plain Otsu path.
   */
  function choosePipeline(gray, w, h) {
    const st = grayStats(gray);
    const lowLight = st.median < 70;
    return { lowLight, uneven: unevenLight(gray, w, h), median: st.median };
  }

  /** Tesseract.js page blocks → flat lines [{text, height, y, confidence, words: [{text, confidence}]}]. */
  function flattenLines(data) {
    const lines = [];
    for (const b of (data && data.blocks) || []) {
      for (const p of b.paragraphs || []) {
        for (const l of p.lines || []) {
          const box = l.bbox || {};
          const words = (l.words || []).map((w) => ({ text: String(w.text || ''), confidence: Number(w.confidence) || 0 }));
          lines.push({ text: String(l.text || '').trim(), height: (box.y1 || 0) - (box.y0 || 0), y: box.y0 || 0, confidence: l.confidence || 0, ...(words.length ? { words } : {}) });
        }
      }
    }
    if (!lines.length && data && data.text) for (const t of String(data.text).split('\n')) if (t.trim()) lines.push({ text: t.trim(), height: 1, y: lines.length, confidence: 0 });
    return lines;
  }

  // ---- deadlines (pure; unit tested with fake workers) ----
  const LOAD_MS = 60000; // first use: script + wasm + language data (~11 MB) on a slow connection
  const READ_MS = 10000; // everything after the engine is ready: parameters, preprocessing, every attempt
  const realClock = {
    now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (t) => clearTimeout(t),
  };
  /** An Error that says a budget ran out (err.code === 'timeout', err.phase 'load' | 'read'). */
  const timeoutError = (message, phase) => Object.assign(new Error(message), { code: 'timeout', phase });
  const isTimeout = (err) => Boolean(err && err.code === 'timeout');

  /**
   * A fixed point in time. race(p) settles with p, or rejects with a timeout error when the time is up; a
   * promise that never settles (a hung worker job) can't hold the caller past the deadline.
   */
  function deadlineAfter(ms, { clock = realClock, message = 'Reading took too long.', phase = 'read' } = {}) {
    const at = clock.now() + ms;
    const left = () => at - clock.now();
    const race = (p, msg = message) => new Promise((resolve, reject) => {
      const ms2 = left();
      if (ms2 <= 0) { reject(timeoutError(msg, phase)); return; }
      const t = clock.setTimeout(() => reject(timeoutError(msg, phase)), ms2);
      Promise.resolve(p).then((v) => { clock.clearTimeout(t); resolve(v); }, (e) => { clock.clearTimeout(t); reject(e); });
    });
    return { at, left, expired: () => left() <= 0, race };
  }
  const nextTick = (clock = realClock) => new Promise((r) => clock.setTimeout(r, 0));

  /**
   * The OCR ladder under one budget, independent of the browser (the engine and preprocessing come in as
   * functions, so tests can pass hanging or slow fakes):
   *   engine()        → worker; bounded by loadMs when the engine still has to load, else by the read budget;
   *   setup(worker)   → e.g. setParameters; inside the read budget (readMs);
   *   steps[i].prepare(state) → {canvas, release?, meta?} | null (skip); runs between attempts, and the
   *                     deadline is checked before and after it (it is synchronous work on the main thread);
   *   worker.recognize(canvas, …) per attempt, raced against what is left of the read budget;
   *   judge(res)      → {score, done}.
   * Any timeout calls reset() (terminate the worker, so an abandoned job can't block the next read) and the
   * run ends with the best read so far or a rejection with code 'timeout'. It never waits past the deadline.
   */
  async function runLadder({
    engine, engineReady = false, setup = null, steps = [], judge = null, maxTries = 5, recognizeOpts = {},
    loadMs = LOAD_MS, readMs = READ_MS, reset = () => {}, clock = realClock, onAttempt = null,
  }) {
    const t0 = clock.now();
    let timedOut = false;
    const fireReset = () => { try { Promise.resolve(reset()).catch(() => {}); } catch (_) { /* gone */ } };
    let worker;
    try {
      const dl = deadlineAfter(engineReady ? readMs : loadMs, { clock, message: 'The reader took too long to load.', phase: 'load' });
      worker = await dl.race(engine());
    } catch (err) {
      if (isTimeout(err)) fireReset();
      throw err;
    }
    const dl = deadlineAfter(readMs, { clock });
    const state = { best: null, bestScore: -Infinity, bestStep: null, tries: 0, attempts: [] };
    let lastMs = 0;
    try {
      if (setup) await dl.race(setup(worker));
      for (const step of steps) {
        if (state.tries >= maxTries) break;
        await nextTick(clock); // let the page paint and timers run between attempts
        const left = dl.left();
        if (state.best && left < Math.max(1500, lastMs * 1.3)) break;
        if (left < 400) { if (!state.best) throw timeoutError('Reading took too long.', 'read'); break; }
        const input = step.prepare ? step.prepare(state) : null;
        if (!input) continue;
        const ts = clock.now();
        let res;
        try {
          if (dl.expired()) throw timeoutError('Reading took too long.', 'read');
          const raw = await dl.race(worker.recognize(input.canvas, {}, recognizeOpts));
          const data = (raw && raw.data) || {};
          res = { text: data.text || '', lines: flattenLines(data), confidence: Number(data.confidence) || 0, data };
        } catch (err) {
          if (isTimeout(err)) timedOut = true;
          if (!state.best) throw err;
          break;
        } finally { if (input.release) input.release(); }
        state.tries += 1;
        lastMs = clock.now() - ts;
        let j = { score: res.confidence, done: res.confidence >= 70 };
        if (judge) { try { j = judge(res) || { score: 0, done: false }; } catch (_) { j = { score: 0, done: false }; } }
        const total = j.score + res.confidence / 1000; // ties: the more confident read
        const rec = { ...(input.meta || {}), confidence: Math.round(res.confidence), score: Math.round(j.score * 1000) / 1000, ms: Math.round(lastMs) };
        state.attempts.push(rec);
        if (onAttempt) onAttempt(rec);
        if (total > state.bestScore) { state.best = res; state.bestScore = total; state.bestStep = step; state.bestInput = input.meta || {}; }
        if (j.done) break;
      }
      if (!state.best) throw timeoutError('Reading took too long.', 'read');
      const { data, ...best } = state.best;
      return { ...best, ms: Math.round(clock.now() - t0), state };
    } catch (err) {
      if (isTimeout(err)) timedOut = true;
      throw err;
    } finally {
      if (timedOut) fireReset();
    }
  }

  // ---- browser ----
  let enginePromise = null;
  let progressSink = null;
  const g = typeof self !== 'undefined' ? self : null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = g.document.querySelector(`script[data-ocr-src="${src}"]`);
      if (existing && g.Tesseract) { resolve(); return; }
      const s = g.document.createElement('script');
      s.src = src;
      s.async = true;
      s.dataset.ocrSrc = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Could not load the reader.'));
      g.document.head.appendChild(s);
    });
  }

  /** WebAssembly SIMD support (same probe as wasm-feature-detect). */
  function hasSimd() {
    try {
      return g.WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    } catch (_) { return false; }
  }

  const withTimeout = (p, ms, msg) => deadlineAfter(ms, { message: msg }).race(p);

  /** The one shared Tesseract worker (created on first call). onProgress({status, progress}). */
  let engineReady = false;
  let engineGen = 0;
  function getOcrWorker(onProgress, { loadTimeoutMs = LOAD_MS } = {}) {
    progressSink = onProgress || progressSink;
    if (!enginePromise) {
      const gen = ++engineGen;
      const creating = (async () => {
        if (!g.WebAssembly || !g.Worker) throw new Error('This browser cannot read photos.');
        await loadScript(`${VENDOR}/tesseract.min.js?v=7.0.0`);
        const T = g.Tesseract;
        // A failed language download never settles createWorker(); errorHandler turns it into a rejection
        // (and keeps Tesseract from throwing it as an uncaught page error).
        let fail = null;
        const failed = new Promise((_, reject) => { fail = reject; });
        const created = T.createWorker('eng', T.OEM.LSTM_ONLY, {
          workerPath: `${VENDOR}/worker.min.js?v=7.0.0`,
          corePath: `${VENDOR}/${hasSimd() ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js'}`,
          langPath: `${VENDOR}/lang`,
          workerBlobURL: false,
          gzip: true,
          logger: (m) => { if (progressSink) progressSink(m); },
          errorHandler: (e) => { if (fail) fail(new Error(String(e && e.message ? e.message : e))); },
        });
        const worker = await Promise.race([created, failed]);
        fail = null;
        await worker.setParameters({ tessedit_pageseg_mode: T.PSM.AUTO, preserve_interword_spaces: '1', user_defined_dpi: '300' });
        return worker;
      })();
      // A worker that only shows up after the timeout (or after a reset) is terminated, not leaked.
      creating.then((w) => { if (gen !== engineGen) { try { w.terminate(); } catch (_) { /* gone */ } } else engineReady = true; }, () => {});
      const p = deadlineAfter(loadTimeoutMs, { message: 'The reader took too long to load.', phase: 'load' }).race(creating);
      enginePromise = p;
      p.catch(() => { if (enginePromise === p) { enginePromise = null; engineGen += 1; engineReady = false; } });
    }
    return enginePromise;
  }

  /**
   * Drop the shared worker and terminate it (Tesseract's terminate() stops the Web Worker at once, even mid-job),
   * so the next read starts on a fresh worker instead of queueing behind an abandoned job. Doesn't wait on it.
   */
  function resetWorker() {
    const p = enginePromise;
    enginePromise = null;
    engineGen += 1;
    engineReady = false;
    if (p) p.then((w) => { try { w.terminate(); } catch (_) { /* gone */ } }, () => {});
  }

  /** An Error whose .code says why a photo could not be opened ('heic' | 'decode'). */
  const decodeError = (code, message) => Object.assign(new Error(message), { code });

  /**
   * File/Blob → upright ImageBitmap (EXIF orientation applied) or <img>, at most MAX_DECODE px on the long
   * edge (a 12 MP+ phone photo would otherwise hold ~50 MB of pixels). HEIC that the browser cannot decode
   * (most desktop Chrome / Android) rejects with code 'heic' so the sheet can say what to do.
   */
  async function decodeImage(file, { maxEdge = 3200 } = {}) {
    let src = null;
    if (g.createImageBitmap) {
      try { src = await g.createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) { src = null; }
    }
    if (!src) {
      const url = g.URL.createObjectURL(file);
      try {
        const img = new g.Image();
        img.decoding = 'async';
        img.src = url;
        await img.decode();
        src = img;
      } catch (_) {
        let head = null;
        try { head = new Uint8Array(await file.slice(0, 16).arrayBuffer()); } catch (__) { head = null; }
        if (looksHeic({ type: file.type, name: file.name, head })) throw decodeError('heic', 'HEIC photo this browser cannot open.');
        throw decodeError('decode', 'Could not open that photo.');
      } finally { g.URL.revokeObjectURL(url); }
    }
    const { w, h } = sizeOf(src);
    const t = decodeTarget(w, h, maxEdge);
    if (t.scale < 1) {
      let small = null;
      try {
        small = g.createImageBitmap ? await g.createImageBitmap(src, { resizeWidth: t.width, resizeHeight: t.height, resizeQuality: 'high' }) : null;
      } catch (_) { small = null; }
      if (!small) {
        const c = g.document.createElement('canvas');
        c.width = t.width; c.height = t.height;
        c.getContext('2d').drawImage(src, 0, 0, t.width, t.height);
        small = c;
      }
      try { src.close?.(); } catch (_) { /* <img> */ }
      src = small;
    }
    return src;
  }

  const sizeOf = (src) => ({ w: src.naturalWidth || src.width, h: src.naturalHeight || src.height });

  /** Crop + scale + grayscale/stretch/threshold into a new canvas. */
  function preprocessToCanvas(src, crop, opts = {}) {
    const { w, h } = sizeOf(src);
    const r = cropRect(crop, w, h);
    const out = fitSize(r.sw, r.sh, opts.maxEdge || MAX_EDGE);
    const canvas = g.document.createElement('canvas');
    canvas.width = out.width;
    canvas.height = out.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, r.sx, r.sy, r.sw, r.sh, 0, 0, out.width, out.height);
    const img = ctx.getImageData(0, 0, out.width, out.height);
    const info = preprocessPixels(img.data, opts);
    ctx.putImageData(img, 0, 0);
    return { canvas, info, rect: r, size: out };
  }

  /** A small JPEG data URL of the crop (kept on the device for the chat list). */
  function thumbnail(src, crop, edge = 192) {
    const { w, h } = sizeOf(src);
    const r = cropRect(crop, w, h);
    const s = Math.min(1, edge / Math.max(r.sw, r.sh));
    const c = g.document.createElement('canvas');
    c.width = Math.max(1, Math.round(r.sw * s));
    c.height = Math.max(1, Math.round(r.sh * s));
    c.getContext('2d').drawImage(src, r.sx, r.sy, r.sw, r.sh, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.72);
    c.width = 0; c.height = 0;
    return url;
  }

  /** Preprocess + recognise one crop. Resolves {text, lines, ms}; rejects after timeoutMs (worker is reset). */
  async function readCrop(src, crop, { onProgress, timeoutMs = 10000, threshold = true } = {}) {
    const worker = await getOcrWorker(onProgress);
    await withTimeout(worker.setParameters({ tessedit_pageseg_mode: g.Tesseract.PSM.AUTO }), timeoutMs, 'Reading took too long.')
      .catch((err) => { if (isTimeout(err)) resetWorker(); throw err; });
    progressSink = onProgress || progressSink;
    const t0 = g.performance.now();
    const { canvas } = preprocessToCanvas(src, crop, { threshold });
    try {
      const res = await withTimeout(worker.recognize(canvas, {}, { text: true, blocks: true }), timeoutMs, 'Reading took too long.');
      return { text: res.data.text || '', lines: flattenLines(res.data), ms: Math.round(g.performance.now() - t0) };
    } catch (err) {
      if (isTimeout(err)) resetWorker();
      throw err;
    } finally { canvas.width = 0; canvas.height = 0; }
  }

  // ---- phone-photo path (readSmart) ----
  const canvasOf = (w, h) => { const c = g.document.createElement('canvas'); c.width = w; c.height = h; return c; };
  /** Content rotated by `deg` (clockwise on screen) onto a white canvas big enough to hold it. */
  function rotateCanvas(src, deg) {
    const a = (deg * Math.PI) / 180;
    const w = src.width; const h = src.height;
    const quarter = Math.abs(Math.round(deg / 90)) % 2 === 1 && Math.abs(deg % 90) < 0.01;
    const nw = quarter ? h : Math.ceil(Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)));
    const nh = quarter ? w : Math.ceil(Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)));
    const c = canvasOf(nw, nh);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, nw, nh);
    ctx.translate(nw / 2, nh / 2);
    ctx.rotate(a);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, -w / 2, -h / 2);
    return c;
  }
  const grayOf = (canvas) => toGray(canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data);
  const putGray = (canvas, gray) => {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    grayToRgba(gray, img.data);
    ctx.putImageData(img, 0, 0);
    return canvas;
  };
  /** Small Otsu-binary copy of a gray canvas, for orientation / crop analysis. */
  function analysisBinary(canvas, edge = 640) {
    const s = Math.min(1, edge / Math.max(canvas.width, canvas.height));
    const c = canvasOf(Math.max(1, Math.round(canvas.width * s)), Math.max(1, Math.round(canvas.height * s)));
    c.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0, c.width, c.height);
    const gray = grayOf(c);
    if (unevenLight(gray, c.width, c.height)) sauvola(gray, c.width, c.height); else binarize(gray);
    const out = { bin: gray, w: c.width, h: c.height };
    c.width = 0; c.height = 0;
    return out;
  }

  /**
   * Small binary of a whole photo (≤ edge px) for layout analysis. Always the local (Sauvola) threshold: a global
   * one splits wall from paper and loses the text of a poster in a scene.
   */
  function photoBinary(src, edge = 560) {
    const { w, h } = sizeOf(src);
    const s = Math.min(1, edge / Math.max(w, h));
    const c = canvasOf(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
    c.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, c.width, c.height);
    const gray = boxBlur3(grayOf(c), c.width, c.height); // also flattens moiré and sensor noise
    contrastStretch(gray);
    // Both polarities (dark text on paper, light text on a slide); keep the one with more text-line evidence.
    const dark = Uint8ClampedArray.from(gray); sauvola(dark, c.width, c.height, { window: 25, k: 0.3, invert: false });
    const light = gray; sauvola(light, c.width, c.height, { window: 25, k: 0.3, invert: true });
    const ev = (b) => textLines(b, c.width, c.height).reduce((sum, l) => sum + l.w, 0);
    const out = { bin: ev(dark) >= ev(light) ? dark : light, w: c.width, h: c.height };
    c.width = 0; c.height = 0;
    return out;
  }
  /**
   * Degrees (clockwise) that turn the whole photo upright: sideways or not from the text lines, then a quick
   * low-resolution OCR probe of the two candidate turns (Tesseract's mean confidence). A confident first probe
   * skips the second. Resolves {rotation, sideways, probes}; 0 when the reader is not available.
   */
  async function photoOrientation(src, { probeEdge = 1000, timeoutMs = 4000, probeUpright = true, onProgress, loadTimeoutMs = LOAD_MS, cancelled = () => false } = {}) {
    const a = photoBinary(src);
    const o = photoOrientationFromBinary(a.bin, a.w, a.h);
    const probes = [];
    const fallback = () => ({ rotation: o.sideways ? 270 : 0, sideways: o.sideways, probes });
    if (!o.sideways && !probeUpright) return fallback();
    let worker = null;
    try { worker = await getOcrWorker(onProgress, { loadTimeoutMs }); } catch (err) { return { ...fallback(), engineFailed: err && (err.code || 'error') }; }
    if (cancelled()) return fallback();
    const dl = deadlineAfter(timeoutMs, { message: 'probe' });
    const { w, h } = sizeOf(src);
    const s = Math.min(1, probeEdge / Math.max(w, h));
    const small = canvasOf(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
    small.getContext('2d').drawImage(src, 0, 0, small.width, small.height);
    try {
      await dl.race(worker.setParameters({ tessedit_pageseg_mode: g.Tesseract.PSM.AUTO }));
      for (const deg of o.candidates) {
        if (cancelled() || dl.left() < 300) break;
        const c = deg ? rotateCanvas(small, deg) : small;
        const gray = grayOf(c); contrastStretch(gray); binarize(gray); putGray(c, gray);
        try {
          const raw = await dl.race(worker.recognize(c, {}, { text: true }));
          const words = (String(raw.data.text || '').match(/[A-Za-z]{3,}/g) || []).length;
          probes.push({ deg, confidence: Math.round(Number(raw.data.confidence) || 0), words });
        } finally { if (c !== small) c.width = 0; }
        if (probes.length === 1 && probes[0].confidence >= 75 && probes[0].words >= 4) break;
      }
    } catch (err) {
      // A probe that ran out of time is still running in the worker: terminate it so Read doesn't queue behind it.
      if (isTimeout(err)) resetWorker();
    } finally { small.width = 0; }
    const best = probes.reduce((m, p) => (!m || p.confidence * Math.min(1, p.words / 4) > m.confidence * Math.min(1, m.words / 4) + 8 ? p : m), null);
    return best ? { rotation: best.deg, sideways: o.sideways, probes } : fallback();
  }
  /** Crop suggestion for a decoded (upright) photo, normalised, or null. */
  function suggestCropFor(src) {
    const a = photoBinary(src);
    return suggestCrop(a.bin, a.w, a.h);
  }
  /** The photo turned `deg` clockwise (90/180/270) as a canvas (drawImage-able like the bitmap). */
  const turnPhoto = (src, deg) => rotateCanvas(src, deg);

  /**
   * Phone-photo read, as a short ladder of attempts (runLadder) under one budget:
   *   engine: getOcrWorker, bounded by loadMs (default 60 s) only while it still has to load (progress via
   *   onProgress); then the read budget timeoutMs (default 10 s) covers setParameters, the preprocessing between
   *   attempts, and every attempt:
   *   1. the crop as shot: low-light lift (only when even the paper is dim), contrast stretch, deskew, Otsu;
   *   2. each of `altCrops` the same way (e.g. the default box when the suggested one reads nothing useful);
   *   3. the best crop turned −90° when its row/column profile says the text runs sideways;
   *   4. the best crop with an adaptive (Sauvola) threshold, for uneven light;
   *   5. the best crop turned 180° (upside down).
   * Each read is scored by `judge(res) → {score, done}` (the caller's match quality; default: Tesseract's mean
   * confidence); the ladder stops at the first `done`, when time runs short, or after `maxTries`. The best read
   * wins. On a timeout the worker is terminated (resetWorker). Resolves {text, lines, confidence, ms, crop, info};
   * rejects (err.code 'timeout', or the load error) only if no read finished in time.
   */
  async function readSmart(src, crop, { onProgress, timeoutMs = READ_MS, loadMs = LOAD_MS, psm = 'AUTO', judge = null, maxTries = 5, altCrops = [] } = {}) {
    progressSink = onProgress || progressSink;
    const { w, h } = sizeOf(src);
    const crops = [crop, ...altCrops].filter(Boolean);
    const prepared = new Map();
    const prepare = (ci) => {
      if (prepared.has(ci)) return prepared.get(ci);
      const r = cropRect(crops[ci], w, h);
      const out = fitSize(r.sw, r.sh, MAX_EDGE);
      const base = canvasOf(out.width, out.height);
      const ctx = base.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, r.sx, r.sy, r.sw, r.sh, 0, 0, out.width, out.height);
      let gray = grayOf(base);
      const st = grayStats(gray);
      // Low light: the bright end (paper, screen) is itself dim. A dark room around a bright badge is not low light.
      const lowLight = percentile(st.hist, gray.length, 0.95) < 120;
      if (lowLight) { gammaLift(gray, 0.55); gray = boxBlur3(gray, base.width, base.height); }
      contrastStretch(gray);
      putGray(base, gray);
      const a0 = analysisBinary(base);
      const p = { base, lowLight, o: estimateOrientation(a0.bin, a0.w, a0.h) };
      prepared.set(ci, p);
      return p;
    };
    const variant = (ci, rot, th) => {
      const { base, o } = prepare(ci);
      let c = rot ? rotateCanvas(base, rot) : base;
      let skew = 0;
      const est = rot ? (() => { const a = analysisBinary(c); return estimateOrientation(a.bin, a.w, a.h).skew; })() : o.skew;
      if (Math.abs(est) >= 0.75) { const d = rotateCanvas(c, -est); if (c !== base) c.width = 0; c = d; skew = est; }
      if (c === base) { c = canvasOf(base.width, base.height); c.getContext('2d').drawImage(base, 0, 0); }
      const gr = grayOf(c);
      if (th === 'adaptive') sauvola(gr, c.width, c.height); else binarize(gr);
      putGray(c, gr);
      return { canvas: c, skew };
    };
    const plan = crops.map((_, ci) => ({ ci, rot: 0, th: 'otsu' }));
    plan.push({ ci: 'best', rot: -90, th: 'otsu', onlyIfSideways: true }, { ci: 'best', rot: 0, th: 'adaptive' }, { ci: 'best', rot: 180, th: 'otsu' });
    const steps = plan.map((step) => ({
      prepare(state) {
        const ci = step.ci === 'best' ? ((state.bestInput && state.bestInput.crop) || 0) : step.ci;
        if (step.onlyIfSideways && !prepare(ci).o.sideways) return null;
        const v = variant(ci, step.rot, step.th);
        const p = prepare(ci);
        return {
          canvas: v.canvas,
          release: () => { v.canvas.width = 0; v.canvas.height = 0; },
          meta: { crop: ci, rot: step.rot, th: step.th, skew: v.skew, lowLight: p.lowLight, sideways: p.o.sideways },
        };
      },
    }));
    const T = () => g.Tesseract;
    try {
      const out = await runLadder({
        engine: () => getOcrWorker(onProgress, { loadTimeoutMs: loadMs + 5000 }), // runLadder's own bound comes first
        engineReady,
        setup: (worker) => worker.setParameters({ tessedit_pageseg_mode: T().PSM[psm] || T().PSM.AUTO }),
        steps, judge, maxTries, recognizeOpts: { text: true, blocks: true },
        loadMs, readMs: timeoutMs, reset: resetWorker,
      });
      const b = out.state.bestInput || {};
      const info = {
        lowLight: Boolean(b.lowLight), sideways: Boolean(b.sideways), skew: b.skew || 0, rotation: b.rot || 0,
        pipeline: b.th || 'otsu', crop: b.crop || 0, tries: out.state.tries, attempts: out.state.attempts,
      };
      const { state, ...res } = out;
      return { ...res, crop: crops[info.crop], info };
    } finally {
      for (const p of prepared.values()) { p.base.width = 0; p.base.height = 0; }
    }
  }

  const isLoaded = () => Boolean(enginePromise) && engineReady;

  return {
    VENDOR, MAX_EDGE, LOAD_MS, READ_MS, deadlineAfter, runLadder, isTimeout, timeoutError, cropRect, fitSize, toGray, histogram, percentile, contrastStretch, otsuThreshold, binarize, grayToRgba,
    preprocessPixels, flattenLines, getOcrWorker, resetWorker, decodeImage, preprocessToCanvas, thumbnail, readCrop, isLoaded, hasSimd,
    decodeTarget, looksHeic, mergeRows, grayStats, gammaLift, boxBlur3, unevenLight, sauvola, inkPoints, profileScore, estimateOrientation,
    suggestCrop, choosePipeline, readSmart, suggestCropFor, rotateCanvas, textLines, transpose, lineCentroid, photoOrientationFromBinary,
    photoOrientation, turnPhoto,
  };
});
