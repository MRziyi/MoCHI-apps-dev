// Operators supply their own map artwork and floor list. Plans are displayed without cropping.
export function shortFloorLabel(name) {
  const n = String(name || '').replace(/^\d+\.\s*/, '').trim();
  const last = n.split(/\s+/).pop();
  if (/^(?:[A-Z]?\d+F?|[PM]\d+|B\d+)$/i.test(last)) return last.toUpperCase();
  const dash = n.split(/\s+-\s+/);
  if (dash.length > 1) {
    const tail = dash[dash.length - 1];
    if (/^(?:[PM]\d+|\d+F)$/i.test(tail)) return tail.toUpperCase();
    return `${dash[0].slice(0, 3)}. ${tail.split(/\s+/)[0].toLowerCase()}`;
  }
  return n.split(/\s+/)[0];
}

/** The floors the Circle map can use: those with a plan image that shows a floor. */
export function circleFloors(model) {
  return (model?.floors || [])
    .filter((f) => f.map)
    .map((f) => ({ id: String(f.id), name: f.name, label: shortFloorLabel(f.name), map: f.map, crop: [0, 0, 1, 1], ar: null }));
}

/** Inline styles that show only the crop box of the plan: the frame keeps the cropped aspect ratio. */
export function planStyles(floor) {
  const [l, t, r, b] = floor.crop;
  const w = r - l;
  const h = b - t;
  const pct = (v) => `${Math.round(v * 100000) / 1000}%`;
  return {
    frame: floor.ar ? `aspect-ratio:${floor.ar}` : '',
    img: `width:${pct(1 / w)};left:${pct(-l / w)};top:${pct(-t / h)}`,
  };
}
