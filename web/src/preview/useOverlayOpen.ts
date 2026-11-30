import { useEffect, useState } from 'react';

/** Anything drawn over the page that the native preview view would hide. */
const OVERLAY = 'dialog[open]:not(.preview-full-view), [popover]:popover-open, [role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-resizing]';

/** Whether a dialog is open anywhere on the page. */
export function useOverlayOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const check = () => setOpen(document.querySelector(OVERLAY) !== null);
    check();
    const watch = new MutationObserver(check);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'role', 'aria-modal', 'data-resizing'] });
    document.addEventListener('toggle', check, true);
    return () => { watch.disconnect(); document.removeEventListener('toggle', check, true); };
  }, []);
  return open;
}
