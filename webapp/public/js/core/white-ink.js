/**
 * Light text on a coloured card (a white name on a teal badge, a white title on a blue banner). Pure, no DOM.
 *
 * The OCR ladder turns the photo grey and splits it with one Otsu threshold. With a coloured card held against a
 * darker background, that split separates card from background, not letters from card, and Tesseract reads nothing.
 * Here the ink is the near-white, colourless pixels: the smallest of R, G, B is high only for white/grey, and stays
 * low for any saturated colour. Two Otsu passes (all pixels, then only the brighter part) put the cut between the
 * card and the letters. Specks and ink touching the photo's edge (the world around the card) are then dropped.
 * Glare is left in: bold letters are as solid as a glare patch, so a shape rule would erase the name.
 *
 * whiteInkMask(rgba, w, h) → { ink: Uint8Array (1 = text), threshold, kept, dropped }
 * inkToRgba(ink, rgba) writes black text on white into an RGBA buffer, ready for Tesseract.
 */

function otsu(values, lo = -1) {
  const hist = new Array(256).fill(0); let n = 0;
  for (const v of values) if (v > lo) { hist[v] += 1; n += 1; }
  let sum = 0; for (let i = 0; i < 256; i += 1) sum += i * hist[i];
  let sB = 0; let wB = 0; let best = -1; let t = Math.max(0, lo);
  for (let i = 0; i < 256; i += 1) {
    wB += hist[i]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sB += i * hist[i];
    const between = wB * wF * ((sB / wB) - ((sum - sB) / wF)) ** 2;
    if (between > best) { best = between; t = i; }
  }
  return t;
}

/** Connected components (4-neighbour) of the ink; drops specks and ink that touches the photo's edge. */
function cleanComponents(ink, w, h, debug = null) {
  const label = new Int32Array(w * h);
  const stack = [];
  const minArea = Math.max(6, Math.round(w * h * 0.00002));
  let kept = 0; let dropped = 0; let next = 0;
  for (let start = 0; start < w * h; start += 1) {
    if (!ink[start] || label[start]) continue;
    next += 1; label[start] = next; stack.push(start);
    const px = [];
    let x0 = w; let x1 = 0; let y0 = h; let y1 = 0;
    while (stack.length) {
      const p = stack.pop(); px.push(p);
      const x = p % w; const y = (p - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && ink[p - 1] && !label[p - 1]) { label[p - 1] = next; stack.push(p - 1); }
      if (x < w - 1 && ink[p + 1] && !label[p + 1]) { label[p + 1] = next; stack.push(p + 1); }
      if (y > 0 && ink[p - w] && !label[p - w]) { label[p - w] = next; stack.push(p - w); }
      if (y < h - 1 && ink[p + w] && !label[p + w]) { label[p + w] = next; stack.push(p + w); }
    }
    const bw = x1 - x0 + 1; const bh = y1 - y0 + 1;
    const fill = px.length / (bw * bh);
    const speck = px.length < minArea;
    const edge = (x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1) && bw * bh > minArea * 20;
    if (debug) debug.push({ x0, y0, bw, bh, area: px.length, fill: Math.round(fill * 100) / 100, speck, edge });
    if (speck || edge) { for (const p of px) ink[p] = 0; dropped += 1; } else kept += 1;
  }
  return { kept, dropped };
}

export function whiteInkMask(rgba, w, h, { debug = null } = {}) {
  const n = w * h;
  const m = new Uint8Array(n);
  for (let i = 0, j = 0; j < n; i += 4, j += 1) m[j] = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
  const t1 = otsu(m);
  // letters are near white: cut between 150 and 200 whatever the histogram says (a lamp or glare brighter than the
  // letters must not push the cut above them)
  const threshold = Math.min(200, Math.max(150, otsu(m, t1)));
  const ink = new Uint8Array(n);
  for (let j = 0; j < n; j += 1) ink[j] = m[j] > threshold ? 1 : 0;
  const { kept, dropped } = cleanComponents(ink, w, h, debug);
  return { ink, threshold, kept, dropped };
}

export function inkToRgba(ink, rgba) {
  for (let i = 0, j = 0; j < ink.length; i += 4, j += 1) { const v = ink[j] ? 0 : 255; rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = 255; }
  return rgba;
}
