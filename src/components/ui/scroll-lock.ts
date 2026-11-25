let activeLockCount = 0;

/**
 * Reference-counted body scroll lock using CSS utility class (zero inline style)
 * so stacked Modal and Drawer dialogs never conflict.
 */
export function acquireBodyScrollLock(): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  activeLockCount += 1;
  if (activeLockCount === 1) {
    document.body.classList.add("overflow-hidden");
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLockCount = Math.max(0, activeLockCount - 1);
    if (activeLockCount === 0) {
      document.body.classList.remove("overflow-hidden");
    }
  };
}
