export function initPanel(panel: HTMLElement): void {
  const header = panel.querySelector<HTMLElement>('#panel-header');
  const collapseBtn = panel.querySelector<HTMLButtonElement>('#collapse-btn');
  const body = panel.querySelector<HTMLElement>('#panel-body');
  const opacitySlider = panel.querySelector<HTMLInputElement>('#opacity-slider');
  if (!header || !collapseBtn || !body || !opacitySlider) return;

  let dragging = false;
  let grabOffsetX = 0;
  let grabOffsetY = 0;

  header.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button') !== null) return;
    const rect = panel.getBoundingClientRect();
    panel.style.left = `${rect.left}px`;
    panel.style.top = `${rect.top}px`;
    panel.style.right = 'auto';
    grabOffsetX = e.clientX - rect.left;
    grabOffsetY = e.clientY - rect.top;
    dragging = true;
    header.setPointerCapture(e.pointerId);
    header.classList.add('dragging');
  });

  header.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const maxX = Math.max(0, window.innerWidth - panel.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - panel.offsetHeight);
    const nx = Math.min(Math.max(e.clientX - grabOffsetX, 0), maxX);
    const ny = Math.min(Math.max(e.clientY - grabOffsetY, 0), maxY);
    panel.style.left = `${nx}px`;
    panel.style.top = `${ny}px`;
  });

  const endDrag = (e: PointerEvent): void => {
    if (!dragging) return;
    dragging = false;
    header.classList.remove('dragging');
    if (header.hasPointerCapture(e.pointerId)) {
      header.releasePointerCapture(e.pointerId);
    }
  };
  header.addEventListener('pointerup', endDrag);
  header.addEventListener('pointercancel', endDrag);

  collapseBtn.addEventListener('click', () => {
    const collapsed = panel.classList.toggle('collapsed');
    body.hidden = collapsed;
    collapseBtn.textContent = collapsed ? '+' : '—';
  });

  const applyOpacity = (): void => {
    const alpha = Number(opacitySlider.value) / 100;
    panel.style.setProperty('--panel-alpha', alpha.toFixed(2));
  };
  opacitySlider.addEventListener('input', applyOpacity);
  applyOpacity();
}
