export function glide(node: HTMLElement) {
  const pill = node.querySelector<HTMLElement>(':scope > .glide-pill');
  if (!pill) return {};
  node.classList.add('has-glide');

  let first = true;
  let lastX: number | null = null;
  let stretchTimer: ReturnType<typeof setTimeout> | undefined;

  const selected = () =>
    node.querySelector<HTMLElement>(
      ':scope > [aria-selected="true"], :scope > [aria-pressed="true"], :scope > [aria-checked="true"]',
    );

  function place() {
    const sel = selected();
    if (!sel) {
      pill!.style.opacity = '0';
      return;
    }
    const x = sel.offsetLeft;
    const y = sel.offsetTop;
    pill!.style.opacity = '1';
    pill!.style.width = `${sel.offsetWidth}px`;
    pill!.style.height = `${sel.offsetHeight}px`;
    if (first) {
      pill!.style.transition = 'none';
      pill!.style.transform = `translate(${x}px, ${y}px)`;
      void pill!.offsetWidth;
      pill!.style.transition = '';
      first = false;
    } else if (lastX !== null && Math.abs(x - lastX) > 1) {
      pill!.classList.add('moving');
      clearTimeout(stretchTimer);
      stretchTimer = setTimeout(() => pill!.classList.remove('moving'), 220);
      pill!.style.transform = `translate(${x}px, ${y}px)`;
    } else {
      pill!.style.transform = `translate(${x}px, ${y}px)`;
    }
    lastX = x;
  }

  const mo = new MutationObserver(place);
  mo.observe(node, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed', 'aria-checked'] });
  const ro = new ResizeObserver(place);
  ro.observe(node);
  for (const child of Array.from(node.children)) ro.observe(child);
  document.fonts?.ready.then(place).catch(() => {});
  requestAnimationFrame(place);

  return {
    destroy() {
      mo.disconnect();
      ro.disconnect();
      clearTimeout(stretchTimer);
    },
  };
}
