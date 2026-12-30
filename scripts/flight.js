// © 2026 Wonjun Jo. All rights reserved. Please do not copy without permission.
(() => {
  const earth = document.querySelector('.earth-link');
  const sky = earth.parentElement;
  const ship = sky.querySelector('.earth-flight');
  const card = document.querySelector('.page-shell');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let orbitVisible = false, frame, last, pointer, drag, cursor;
  let x = 0, y = 0, scale = 0, bank = 0, phase = .10, alpha = 0;
  let radius, originX, originY, reach, rise, ceiling, floor, bounds;
  let render, loading, lastDraw = 0, spin = -.6, pitch = -.2, yaw = .5;

  // Hand off the center of the photographed dot, not the edge the visitor
  // tapped. Keep ordinary navigation, including opening in a new tab.
  earth.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || reduced.matches) return;
    const dot = earth.getBoundingClientRect();
    try {
      sessionStorage.setItem('earth-departure', JSON.stringify({
        x: (dot.left + dot.width / 2) / sky.clientWidth,
        y: (dot.top + dot.height / 2) / sky.clientHeight,
        time: Date.now()
      }));
    } catch { /* The link still works with storage disabled. */ }
  });

  function fallback() {
    render = null;
    ship.classList.add('fallback');
  }
  async function loadModel() {
    if (loading) return;
    loading = true;
    try {
      const { createShip } = await import('./endurance.js?v=20261230-1');
      render = await createShip(ship, fallback);
      if (!render) fallback();
    } catch {
      fallback();
    }
  }

  function measure() {
    // Match the visible photo, including the space on either side of the main column.
    originX = earth.offsetLeft;
    originY = earth.offsetTop;
    radius = ship.offsetWidth / 2;
    reach = Math.min(sky.clientWidth * .28, 315, (sky.clientWidth - originX - radius) / 1.36);
    rise = Math.min(75, sky.clientWidth * .065);
    ceiling = radius - originY;
    floor = sky.clientHeight - radius - originY;
  }

  function aim(dx, dy, grabbed) {
    const distance = Math.hypot(dx, dy);
    const lead = grabbed ? 1 : Math.max(0, 1 - (radius + 10) / (distance || 1));
    pointer = {
      x: clamp(dx * lead, radius - originX, sky.clientWidth - originX - radius),
      y: clamp(dy * lead, ceiling, floor),
      until: performance.now() + 1450
    };
  }

  // Keep the hover target on the exposed photo, not behind the paper column.
  // A grabbed ship is free to cross the column until the pointer is released.
  function followCursor(px, py) {
    const left = px < bounds.left && bounds.left >= 2 * radius;
    const right = px > bounds.right && sky.clientWidth - bounds.right >= 2 * radius;
    const below = py > bounds.bottom && sky.clientHeight - bounds.bottom >= 2 * radius;
    if (!left && !right && !below && py >= bounds.top) {
      recall();
      return;
    }
    aim(px - originX, py - originY, false);
    if (left) pointer.x = Math.min(pointer.x, bounds.left - radius - originX);
    if (right) pointer.x = Math.max(pointer.x, bounds.right + radius - originX);
    if (below) pointer.y = Math.max(pointer.y, bounds.bottom + radius - originY);
    if (frame == null) sync();
  }

  function steer(event) {
    if (reduced.matches || !bounds) return;
    if (drag) {
      if (event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.clientX, dy = event.clientY - drag.clientY;
      if (Math.hypot(dx, dy) > 5) drag.moved = true;
      if (drag.moved) aim(drag.x + dx, drag.y + dy, true);
      return;
    }
    if (event.pointerType !== 'mouse' || event.buttons) return;
    cursor = { x: event.clientX, y: event.clientY };
    if (event.target === ship) {
      pointer = { x, y, until: performance.now() + 1450 };
      return;
    }
    followCursor(cursor.x, cursor.y);
  }
  function recall() {
    cursor = null;
    if (!drag && pointer) pointer.until = 0;
  }
  function release(event) {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved && event.type === 'pointerup') {
      aim(drag.x + event.clientX - drag.clientX, drag.y + event.clientY - drag.clientY, true);
    }
    if (event.type === 'pointerup' && event.pointerType === 'mouse') {
      const { clientX: px, clientY: py } = event;
      if (px < bounds.left || px > bounds.right || py < bounds.top || py > bounds.bottom) {
        cursor = { x: px, y: py };
      }
    }
    drag = null;
    sky.classList.remove('piloting');
    if (pointer) pointer.until = performance.now() + 1350;
  }

  ship.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    cursor = null;
    drag = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, x, y, moved: false };
    pointer = { x, y, until: Infinity };
    ship.setPointerCapture(event.pointerId);
    sky.classList.add('piloting');
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    ship.addEventListener(type, release);
  }

  function fly(now) {
    const dt = clamp((now - last) / 1000, 0, .06);
    last = now;
    const prevX = x, prevY = y;
    if (pointer) {
      const returning = !drag && (orbitVisible || !cursor) && now > pointer.until;
      const dx = (returning ? 0 : pointer.x) - x;
      const dy = (returning ? 0 : pointer.y) - y;
      const ease = 1 - Math.exp(-dt / (drag ? .044 : returning ? .44 : .18));
      alpha += (1 - alpha) * ease;
      x += dx * ease;
      y += dy * ease;
      bank += (clamp(dx * .095 - dy * .04, -19, 19) - bank) * ease;
      const targetScale = drag ? 1.16 : Math.min(1, Math.hypot(x, y) / 105);
      scale += (targetScale - scale) * (1 - Math.exp(-dt / (drag ? .14 : .22)));
      if (returning && scale < .045 && Math.hypot(x, y) < 6) {
        pointer = null;
        phase = .43;
        if (!orbitVisible) {
          sync();
          return;
        }
      }
    } else {
      // A slow inbound pass, a pause at Earth, then departure across the sky.
      phase = (phase + dt / 14) % 1;
      const t = phase < .38 ? phase / .38 - 1 : clamp((phase - .48) / .44, 0, 1);
      x = t * reach * (t < 0 ? 1.45 : 1.36);
      y = -t * rise * (1 + .28 * Math.cos(Math.PI * t));
      scale = Math.pow(Math.abs(t), .79);
      alpha = clamp(Math.min(phase, .92 - phase) / .08, 0, 1);
      bank = -t * 10;
    }

    // Keep axial spin independent of steering. Dampen changes of attitude so
    // rapid reversals turn the ring through its face instead of flipping it.
    const step = Math.max(dt, 1 / 240);
    const vx = (x - prevX) / step, vy = (y - prevY) / step;
    const speed = Math.hypot(vx, vy);
    const weight = pointer ? Math.tanh(speed / 315) : 0;
    const follow = 1 - Math.exp(-dt / (weight > .2 ? .15 : .46));
    const normal = 1.12 * weight / (speed || 1);
    spin = (spin - dt * (.59 + .25 * weight)) % (2 * Math.PI);
    pitch += ((-.30 + .17 * Math.cos(spin)) * (1 - weight) + vy * normal - pitch) * follow;
    yaw += ((.54 + .21 * Math.sin(spin)) * (1 - weight) + vx * normal - yaw) * follow;
    const opacity = alpha * clamp((scale - .04) * 4, 0, 1);
    if (render && opacity > .01 && now - lastDraw >= (pointer ? 15 : 31)) {
      render(spin, pitch, yaw);
      lastDraw = now;
    }
    const tilt = render ? '' : ' perspective(340px) rotateX(' + -pitch * .63 + 'rad) rotateY(' + yaw * .64 + 'rad)';
    ship.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) rotate(' +
      bank + 'deg) scale(' + scale + ')' + tilt;
    ship.style.opacity = opacity;
    ship.classList.toggle('nearby', opacity > .35 && scale > .21 && Math.hypot(x, y) > 32);
    frame = requestAnimationFrame(fly);
  }

  function sync() {
    cancelAnimationFrame(frame);
    frame = null;
    const active = (orbitVisible || !!pointer || !!drag) && !reduced.matches && !document.hidden;
    ship.classList.toggle('flying', active);
    if (active) {
      loadModel();
      last = performance.now();
      frame = requestAnimationFrame(fly);
    } else {
      if (drag) release({ pointerId: drag.id });
      ship.classList.remove('nearby');
    }
  }
  sky.addEventListener('pointermove', steer, { passive: true });
  sky.addEventListener('pointerleave', recall);
  sky.addEventListener('pointercancel', recall);
  reduced.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  // Only the automatic orbit depends on the top of the page. Pointer capture
  // and flight over the gutters and footer must survive scrolling past Earth.
  function checkCover() {
    bounds = card.getBoundingClientRect();
    const covered = bounds.top < originY;
    if (earth.inert !== covered) earth.inert = covered;
    const exposed = bounds.top > originY - radius - rise;
    const changed = orbitVisible !== exposed;
    orbitVisible = exposed;
    if (cursor && !drag) followCursor(cursor.x, cursor.y);
    if (changed) sync();
  }
  const resize = new ResizeObserver(() => {
    measure();
    checkCover();
  });
  resize.observe(sky);
  resize.observe(card);
  window.addEventListener('scroll', checkCover, { passive: true });
})();
