// Dropdowns drawn like Arcade's right-click menu instead of Windows' own list. Each <select> stays in the page
// (hidden) and keeps its value and change events, so the code that reads it doesn't change.
(() => {
  const chevron = '<svg viewBox="0 0 10 6" width="9" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let openMenu = null;

  function close() {
    if (!openMenu) return;
    openMenu.menu.classList.add('hidden');
    openMenu.button.setAttribute('aria-expanded', 'false');
    openMenu = null;
  }

  function enhance(select) {
    const wrap = document.createElement('span');
    wrap.className = 'fancy-select';
    select.before(wrap);
    wrap.appendChild(select);
    select.classList.add('fancy-native');
    select.tabIndex = -1;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'fancy-button';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    const menu = document.createElement('div');
    menu.className = 'fancy-menu hidden';
    menu.setAttribute('role', 'listbox');
    wrap.append(button, menu);

    // The label follows the select, including when its options are rebuilt or its value set from code.
    const label = () => { button.innerHTML = `<span>${esc(select.selectedOptions[0]?.text || '')}</span>${chevron}`; };
    new MutationObserver(label).observe(select, { childList: true, subtree: true, characterData: true });
    select.addEventListener('change', label);
    select.form?.addEventListener('reset', () => setTimeout(label));
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(select, 'value', { get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); label(); } });
    label();

    function pick(value) {
      close();
      if (select.value === value) { button.focus(); return; } // same choice: the focus still goes back to the button
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      button.focus();
    }
    function show() {
      if (openMenu?.menu === menu) { close(); return; }
      close();
      menu.innerHTML = [...select.options].map(o => `<button type="button" role="option" data-value="${esc(o.value)}" aria-selected="${o.selected}" class="${o.selected ? 'on' : ''}"><span>${esc(o.text)}</span>${o.selected ? '<i>✓</i>' : ''}</button>`).join('');
      menu.classList.remove('hidden');
      // Below the button, or above it when there's no room
      const r = button.getBoundingClientRect(), h = menu.offsetHeight;
      menu.style.minWidth = `${r.width}px`;
      menu.style.left = `${Math.max(6, Math.min(r.left, innerWidth - menu.offsetWidth - 6))}px`;
      menu.style.top = `${r.bottom + 4 + h > innerHeight ? Math.max(6, r.top - h - 4) : r.bottom + 4}px`;
      button.setAttribute('aria-expanded', 'true');
      openMenu = { menu, button };
      (menu.querySelector('.on') || menu.firstElementChild)?.focus();
    }
    button.addEventListener('click', show);
    button.addEventListener('keydown', e => { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); } });
    menu.addEventListener('click', e => { const b = e.target.closest('[data-value]'); if (b) pick(b.dataset.value); });
    menu.addEventListener('keydown', e => {
      const items = [...menu.querySelectorAll('[data-value]')], i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); button.focus(); }
      else if (e.key === 'Tab') close();
    });
  }

  document.addEventListener('pointerdown', e => { if (openMenu && !e.target.closest('.fancy-select')) close(); }, true);
  addEventListener('resize', close);
  addEventListener('scroll', e => { if (e.target !== openMenu?.menu) close(); }, true);
  document.querySelectorAll('#sort, #fail-console, #fail-why, #sg-sort').forEach(enhance);
})();
