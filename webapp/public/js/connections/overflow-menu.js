/** Connections overflow (•••) menu: close on outside press or Escape. */

export function isInsideOverflowMenu(menu, target) {
  return Boolean(menu && target && (menu === target || menu.contains?.(target)));
}

export function closeOverflowMenu(menu, summary, { restoreFocus = false } = {}) {
  if (!menu?.open) return false;
  menu.open = false;
  if (restoreFocus) summary?.focus?.({ preventScroll: true });
  return true;
}
