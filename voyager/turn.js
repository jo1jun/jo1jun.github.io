// © 2026 Wonjun Jo. All rights reserved. Please do not copy without permission.
// A vertical first stroke belongs to the page, unless that leads nowhere. After a sideways start
// the same finger can travel anywhere. Never cancel a two-finger zoom.
export function turning(section, signal, accepts, start, move, finish) {
  let hand, panning = false;
  const on = (type, fn, passive = true) => section.addEventListener(type, fn, { signal, passive });
  const point = e => [e.clientX, e.clientY];
  function fingers(touches) {
    const [a,b] = touches;
    if (!b) return point(a);
    return [(a.clientX+b.clientX)/2, (a.clientY+b.clientY)/2,
      Math.atan2(b.clientY-a.clientY, b.clientX-a.clientX)];
  }
  function begin(e, id, [x,y,angle]) {
    hand = { id, x, y, angle, time:e.timeStamp, past:[], moving:false };
  }
  function track(e, [x,y,angle]) {
    const h = hand;
    let dx = x-h.x, dy = y-h.y;
    if (angle !== undefined) {
      const twist = angle-h.angle;
      dx += 100*Math.atan2(Math.sin(twist),Math.cos(twist));
    }
    if (!h.moving && h.id === 'finger' && angle === undefined) {
      if (Math.hypot(dx,dy)<6) return;
      if (Math.abs(dy)>=Math.abs(dx) && !(dy<0 && section.classList.contains('caught'))) { hand = null; panning = true; return; }
    }
    if (h.id === 'finger' && angle === undefined && e.cancelable) e.preventDefault();
    if (!dx && !dy) return;
    if (!h.moving) {
      h.moving = true;
      if (h.id !== 'finger') section.setPointerCapture(h.id);
      section.classList.add('turning');
      start(h);
    }
    move(h, dx, dy, e.timeStamp);
    Object.assign(h,{ x,y,angle,time:e.timeStamp });
  }
  function stop(event) {
    if (hand?.moving) finish(hand, event);
    hand = null;
    section.classList.remove('turning');
  }
  on('pointerdown', e => {
    if (e.pointerType !== 'touch' && !e.button && !hand && accepts(e)) begin(e,e.pointerId,point(e));
  });
  on('pointermove', e => { if (e.pointerId === hand?.id) track(e,point(e)); });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    on(type, e => { if (e.pointerId === hand?.id) stop(type === 'pointerup' ? e : null); });
  }
  on('touchstart', e => {
    if (e.touches.length === 1) panning = window.visualViewport?.scale > 1.1;
    if (panning || !accepts(e)) return;
    if (hand) stop();
    if (e.touches.length <= 2) begin(e,'finger',fingers(e.touches));
  });
  on('touchmove', e => {
    if (hand?.id === 'finger' && e.touches.length <= 2) track(e,fingers(e.touches));
  }, false);
  for (const type of ['touchend','touchcancel']) on(type, e => {
    if (hand?.id === 'finger') stop(type === 'touchend' ? e : null);
  });
  const cancel = () => stop();
  for (const type of ['blur','pagehide']) window.addEventListener(type,cancel,{signal});
  signal.addEventListener('abort',cancel,{once:true});
  return cancel;
}
