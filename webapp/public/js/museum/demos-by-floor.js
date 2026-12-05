/**
 * Place the Demos pill fully above the CHI '27 floor label, with a gap, and
 * report how far the label column must move down if the 44px target would
 * otherwise run into the top of the Museum (app-bar buttons, safe area).
 *
 * The previous layout sat the drawn pill a few pixels over the label, which
 * covered "CHI'27 ✱" and its caption or countdown on phones.
 */
export const DEMOS_PILL_MIN = 44;
export const DEMOS_PILL_GAP = 8;

/**
 * @param {object} opts
 * @param {number} opts.labelMidY Mid-point of the label in the button's offset parent (px).
 * @param {number} opts.labelHeight Bounding height of the label, including its caption (px).
 * @param {number} [opts.btnHeight=44]
 * @param {number} [opts.gap=8] Space between the 44px target's bottom and the label's top.
 * @param {number} [opts.safeTop=8] Lowest acceptable top of the 44px target.
 * @returns {{ btnTop: number, shift: number }}
 */
export function demosBtnPlacement({
  labelMidY,
  labelHeight,
  btnHeight = DEMOS_PILL_MIN,
  gap = DEMOS_PILL_GAP,
  safeTop = 8,
} = {}) {
  const h = Math.max(DEMOS_PILL_MIN, Number(btnHeight) || DEMOS_PILL_MIN);
  const mid = Number(labelMidY);
  const labH = Math.max(0, Number(labelHeight) || 0);
  const topMin = Number.isFinite(Number(safeTop)) ? Number(safeTop) : 8;
  if (!Number.isFinite(mid)) return { btnTop: topMin, shift: 0 };
  const labelTop = mid - labH / 2;
  const rawTop = labelTop - (Number.isFinite(Number(gap)) ? Number(gap) : DEMOS_PILL_GAP) - h;
  const shift = Math.max(0, topMin - rawTop);
  return { btnTop: rawTop + shift, shift };
}
