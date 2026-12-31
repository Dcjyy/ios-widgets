'use strict';

(function () {
  const MIN_SIZE = 140;

  function onReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  function injectResizeHandle() {
    if (document.querySelector('.resize-handle')) return;

    const handle = document.createElement('div');
    handle.className = 'resize-handle';
    handle.setAttribute('role', 'presentation');
    handle.title = '拖动调整大小';
    handle.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M11 1.6 1.6 11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
      '<path d="M11 6.3 6.3 11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
      '</svg>';

    document.body.appendChild(handle);
    bindResize(handle);
  }

  function bindResize(handle) {
    let startX = 0;
    let startY = 0;
    let startW = 0;
    let startH = 0;
    let dragging = false;
    let frame = null;
    let pending = null;

    function flush() {
      frame = null;
      if (!pending) return;
      const { w, h } = pending;
      pending = null;
      if (window.api && typeof window.api.setSize === 'function') {
        window.api.setSize(w, h);
      }
    }

    function schedule(w, h) {
      pending = { w, h };
      if (frame) return;
      frame = requestAnimationFrame(flush);
    }

    function onMouseDown(event) {
      if (event.button !== 0) return;
      if (document.body.classList.contains('size-locked')) return;
      event.preventDefault();
      event.stopPropagation();

      dragging = true;
      startX = event.screenX;
      startY = event.screenY;
      startW = Math.round(document.documentElement.clientWidth || window.innerWidth);
      startH = Math.round(document.documentElement.clientHeight || window.innerHeight);

      document.body.classList.add('resizing');
      window.addEventListener('mousemove', onMouseMove, true);
      window.addEventListener('mouseup', onMouseUp, true);
    }

    function onMouseMove(event) {
      if (!dragging) return;
      event.preventDefault();

      const width = Math.max(MIN_SIZE, Math.round(startW + (event.screenX - startX)));
      const height = Math.max(MIN_SIZE, Math.round(startH + (event.screenY - startY)));
      schedule(width, height);
    }

    function onMouseUp() {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('resizing');
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('mouseup', onMouseUp, true);

      if (frame) {
        cancelAnimationFrame(frame);
        flush();
      }
    }

    handle.addEventListener('mousedown', onMouseDown);
    document.addEventListener('dragstart', (event) => {
      if (dragging) event.preventDefault();
    });
  }

  /* 输入框、按钮等交互元素不参与窗口拖动 */
  function markNoDrag() {
    const selector = 'input, textarea, select, button, a, .no-drag, .resize-handle';
    document.querySelectorAll(selector).forEach((element) => {
      element.style.webkitAppRegion = 'no-drag';
    });
  }

  /* 在输入框内按下鼠标时，避免触发窗口拖动 */
  function guardInputs() {
    document.addEventListener(
      'mousedown',
      (event) => {
        const target = event.target;
        if (!target || !target.closest) return;
        if (target.closest('input, textarea, select, button, a, .no-drag, .resize-handle')) {
          event.stopPropagation();
        }
      },
      true
    );

    document.addEventListener('dragstart', (event) => {
      const target = event.target;
      if (target && target.closest && target.closest('input, textarea')) {
        event.preventDefault();
      }
    });
  }

  /* 锁定位置 / 锁定大小：由右键菜单经主进程推送过来 */
  function applyLock(locked) {
    document.body.classList.toggle('pos-locked', !!locked);
    if (locked && window.api && typeof window.api.stopDrag === 'function') {
      window.api.stopDrag();
    }
  }

  function applySizeLock(locked) {
    document.body.classList.toggle('size-locked', !!locked);
  }

  function bindLockEvents() {
    if (!window.api) return;
    if (typeof window.api.onLockChange === 'function') {
      window.api.onLockChange((payload) => applyLock(payload && payload.locked));
    }
    if (typeof window.api.onSizeLockChange === 'function') {
      window.api.onSizeLockChange((payload) => applySizeLock(payload && payload.locked));
    }
  }

  /* 拖动窗口：交给主进程按光标位置移动，锁定时不响应 */
  const NO_DRAG_SELECTOR =
    'input, textarea, select, button, a, .no-drag, .resize-handle, .game-item, .periph-list, .games-list';

  function bindWindowDrag() {
    let dragging = false;

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('dragging');
      if (window.api && typeof window.api.stopDrag === 'function') window.api.stopDrag();
    }

    document.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      if (document.body.classList.contains('pos-locked')) return;
      const target = event.target;
      if (target && target.closest && target.closest(NO_DRAG_SELECTOR)) return;

      dragging = true;
      document.body.classList.add('dragging');
      if (window.api && typeof window.api.startDrag === 'function') window.api.startDrag();
    });

    document.addEventListener('mouseup', endDrag);
    window.addEventListener('blur', endDrag);
  }

  onReady(() => {
    injectResizeHandle();
    markNoDrag();
    guardInputs();
    bindLockEvents();
    bindWindowDrag();

    const observer = new MutationObserver(() => markNoDrag());
    observer.observe(document.body, { childList: true, subtree: true });
  });
})();
