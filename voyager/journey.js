// © 2026 Wonjun Jo. All rights reserved. Please do not copy without permission.
(() => {
  const root = document.documentElement, main = document.querySelector('main');
  // A browser that skips the passage between two pages says so in promises. Nobody waits for them.
  let passage;
  for (const type of ['pageswap', 'pagereveal']) addEventListener(type, ({ viewTransition }) => {
    passage = viewTransition;
    for (const key of ['ready', 'finished']) viewTransition?.[key].catch(() => {});
  });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const scenes = [...main.children], [vision, ...rows] = scenes, beyond = rows.pop(), last = scenes.length - 1;
  const globe = vision.querySelector('.globe'), photo = globe.querySelector('img');
  const wait = time => new Promise(done => setTimeout(done, time));
  // The window can end between two pixels, in a frame or in an enlarged page. clientWidth and clientHeight would hide that.
  // Safari scrolls by whole pixels and drops the rest, so it gets the nearest one.
  const safari = 'GestureEvent' in window, whole = at => safari ? Math.round(at) : at;
  const wide = box => box.getBoundingClientRect().width || 1, high = box => box.getBoundingClientRect().height || 1;
  // With one of these keys, a click asks for a new tab or a download.
  const held = event => event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;

  // Earth and the black hole are drawn live. Each gets ready one scene ahead, runs while it is seen,
  // and gives everything back when it is farther away. Where that cannot work, the picture stays.
  function live(open) {
    let scene, saved, opening, busy = false, tried = false, near = false, seen = false, running = false;
    function update() {
      if (!near) tried = false;
      if (scene && !near) {
        saved = scene.close();
        scene = undefined;
        running = false;
      } else if (scene && seen !== running) {
        running = seen;
        if (seen) scene.show();
        else scene.hide();
      } else if (near && !scene && !busy && !tried) {
        busy = tried = true;
        opening = open(saved).catch(() => {}).then(made => { scene = made; busy = false; if (made) update(); });
      }
    }
    return { set(ready, visible) { near = ready; seen = visible; update(); }, get scene() { return scene; }, get opening() { return opening; } };
  }
  const earth = live(async saved => {
    const { openEarth } = await import('./earth.js?v=20261230-15');
    await moving;
    return openEarth(vision, saved, atRest);
  });
  const hole = live(async () => (await import('./black-hole.js?v=20261230-15')).openHole(beyond, atRest));

  // Where the page is, in scenes. What comes next gets ready when this one has settled.
  let level = -1, rest = 0, since = 0, later, parked = false, leaving = false, departing = false;
  let finger = false, calm, tries = 0;
  // While the page slides nothing is opened, closed or started. Safari would turn back to the scene it came from.
  let resting = true;
  const waiting = [], atRest = () => new Promise(done => resting ? done() : waiting.push(done));
  const underway = new Set();                          // a quick flick goes on unseen for a while. Only the browser knows when it is over
  // While a finger moves the page, only the scenes next to this one are places to stop. So a quick flick cannot run past them.
  const fence = (items, i) => items.forEach((item, k) => { item.style.scrollSnapAlign = Math.abs(k - i) > 1 ? 'none' : ''; });
  // A slide got lost on the way, two of them crossed, or the window changed its size.
  const astray = place => {
    const a = place.getBoundingClientRect(), b = main.getBoundingClientRect();
    return Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top)) > .9;
  };
  function hold() {
    resting = false;
    fence(scenes, Math.round(main.scrollTop / high(main)));
    for (const row of rows) row.hold();
  }
  function release({ type, target } = {}) {
    if (type === 'scrollend') underway.delete(target);
    else if (type === 'scroll' && 'onscrollend' in main) underway.add(target);
    resting = false;
    clearTimeout(calm);
    calm = setTimeout(() => {
      if (finger) return;
      underway.clear();
      if (astray(here()) && tries++ < 3) return go(here());
      tries = 0;
      aim = undefined;
      resting = true;
      root.classList.remove('fixed');
      fence(scenes);
      for (const row of rows) { row.show(); row.fit(); }
      look();
      for (const done of waiting.splice(0)) done();
    }, underway.size ? 2500 : 300);
  }
  for (const type of ['scroll', 'scrollend']) main.addEventListener(type, release, { passive: true, capture: true });
  // A turned phone or another window keeps its scene. By the time this script hears of it,
  // the browser can already have moved on, because the old place lies beyond the new end.
  // On a touch screen only the width counts. The height changes with the browser's bars, in the middle of a swipe.
  const touch = matchMedia('(any-pointer: coarse)').matches, measure = () => wide(main) + (touch ? '' : ' ' + high(main));
  let size = measure();
  function fit() {
    const now = measure();
    if (now === size) return;
    size = now;
    aim = here();
    if (!safari) root.classList.add('fixed');           // a flick that is still under way would go on
    for (const row of rows) row.fit();
    main.scrollTo({ top: whole(floor() * high(main)), behavior: 'instant' });
    release();
  }
  function look() {
    if (parked) return;
    fit();
    const at = main.scrollTop / high(main), now = Math.round(at), still = Math.abs(at - now) * high(main) < 4;
    if (now !== level) {
      level = now;
      since = performance.now();
      openPlayer(false);
      clearTimeout(later);
      later = setTimeout(look, 1300);
    }
    if (still) rest = now;
    else beyond.classList.remove('here');               // while the page slides the view sinks no further
    const settled = performance.now() - since > 1200;
    vision.classList.toggle('here', at < .99);
    beyond.classList.toggle('reached', at > last - .99);
    if (resting && still) {
      beyond.classList.toggle('here', now === last);
      earth.set(document.readyState === 'complete' && !reduced.matches && (now < 2 || now === last && settled), !now && !distant);
      hole.set(now === last || now === last - 1 && settled, now === last);
    }
    if (now && now < last) return rows[now - 1].turned();
    keep(scenes[now]);
    if (settled) fetchNear(now ? photos.length : 0);
  }

  // The photographs next to the one in view are loaded ahead.
  const photos = [...main.querySelectorAll('figure img')];
  function fetchNear(...places) {
    for (const i of places) for (const near of [i, i + 1, i - 1]) if (photos[near]) photos[near].loading = 'eager';
  }
  // Every scene and photograph in its order, for the arrows. The history entry knows the one in view, so a reload returns to it.
  const stops = [vision, ...main.querySelectorAll('figure'), beyond];
  // One press shows the sources of all pictures, or hides them again.
  const sources = [...main.querySelectorAll('details')];
  for (const source of sources) source.firstElementChild.addEventListener('click', () => {
    for (const other of sources) if (other !== source) other.open = !source.open;
  });
  let stop = vision, aim, slide;                       // where the page is, and where the slide under way leads
  const here = () => aim ?? stop, floor = () => scenes.findIndex(scene => scene.contains(here()));
  // Safari turns a page over in a fifth of a second. With a mouse or a trackpad it takes half a second here, as elsewhere.
  const slowly = safari && !touch;
  root.classList.add('guided');
  function go(there) {
    if (!there || departing) return;
    const i = scenes.findIndex(scene => scene.contains(there)), row = rows[i - 1];
    fence(scenes);
    aim = there === row ? row.now() : there;
    // A row that is out of sight goes to its picture at once.
    row?.show(aim, Math.abs(main.scrollTop / high(main) - i) >= 1);
    release();
    if (!slowly || reduced.matches) return aim.scrollIntoView();
    const from = main.scrollTop / high(main), aside = row?.path(aim), begin = performance.now();
    cancelAnimationFrame(slide);
    (function step() {
      const left = Math.max(0, 1 - (performance.now() - begin) / 500), done = 1 - left ** 3;
      main.scrollTo({ top: whole((from + (i - from) * done) * high(main)), behavior: 'instant' });
      aside?.(done);
      if (left) slide = requestAnimationFrame(step);
    })();
  }
  // The focus comes along when what has it goes out of sight. So Tab and Enter belong to the scene in view.
  function follow() {
    const has = document.activeElement, place = has?.closest('figure, section');
    if (has === document.body || place && !place.contains(aim)) aim?.focus({ preventScroll: true });
  }
  // Tab leads into the next picture. The browser would bring only a part of it into view.
  main.addEventListener('focusin', ({ target }) => {
    const place = target.closest('figure, #vision, #beyond');
    if (place && place !== here() && target.matches(':focus-visible')) go(place);
  });
  const keep = place => {
    if (place === stop) return;
    stop = place;
    openPlayer(false);
    try { history.replaceState(place.id, '', location.pathname + location.search); } catch { /* A closed frame has no address of its own. */ }
  };
  for (const [index, row] of rows.entries()) {
    const slides = row.querySelector('.slides'), figures = [...slides.children], dots = [...row.querySelectorAll('.places a')];
    const [back, on] = row.querySelectorAll('.step'), first = stops.indexOf(figures[0]);
    let i = 0;
    const to = place => slides.scrollTo({ left: whole(place * wide(slides)), behavior: 'instant' });
    row.now = () => figures[i];
    row.show = (figure, unseen) => {
      fence(figures);
      if (unseen) to(figures.indexOf(figure));
    };
    row.fit = () => {
      const k = figures.indexOf(here()), at = k < 0 ? i : k;
      if (Math.abs(slides.scrollLeft - at * wide(slides)) > 4) to(at);
    };
    row.path = figure => {
      const from = slides.scrollLeft / wide(slides), way = figures.indexOf(figure) - from;
      return done => to(from + way * done);
    };
    row.hold = () => fence(figures, i);
    row.turned = () => {
      fit();
      i = Math.min(figures.length - 1, Math.max(0, Math.round(slides.scrollLeft / wide(slides))));
      dots.forEach((dot, k) => k === i ? dot.setAttribute('aria-current', 'true') : dot.removeAttribute('aria-current'));
      back.disabled = !i;
      on.classList.toggle('down', i === figures.length - 1);
      if (level !== index + 1) return;
      keep(figures[i]);
      fetchNear(first + i - 1, first + figures.length - 1);
    };
    slides.addEventListener('scroll', row.turned, { passive: true });
    // Many quick clicks end at the last picture. Only the arrow that points downwards leads on from there.
    for (const [arrow, step] of [[back, -1], [on, 1]]) arrow.addEventListener('click', () => {
      const next = stops[stops.indexOf(here()) + step];
      if (!slides.contains(next) && !arrow.classList.contains('down')) return;
      go(next);
      follow();
    });
    row.turned();
  }
  // Left alone the view sinks into the black hole, and a wheel or a key that leads further down falls at once.
  // Upwards the page turns as everywhere, until the fall has begun.
  // Inside it is dark, and out of the dark comes Earth.
  const way = beyond.querySelector('.return-earth'), ask = beyond.querySelector('.ask');
  const caught = () => beyond.classList.contains('caught') && here() === beyond;
  async function leave(event) {
    // Readers who asked for less motion get a plain jump.
    if (held(event) || reduced.matches || level !== last) return;
    event.preventDefault();
    if (leaving) return;
    leaving = true;
    openPlayer(false);
    await atRest();
    if (level !== last) { leaving = false; return; }
    beyond.classList.add('leaving');
    for (const scene of scenes) scene.inert = scene !== beyond;      // Tab would lead back into a picture
    const enter = hole.scene?.enter;
    const fallen = enter ? enter() : beyond.animate({ opacity: [1, 0] }, { duration: 700, easing: 'ease-in', fill: 'forwards' }).finished.then(fade => { setTimeout(() => fade.cancel(), 300); return true; });
    fallen.then(done => {
      leaving = false;
      beyond.classList.remove('leaving');
      for (const scene of scenes) scene.inert = false;
      if (!done || level !== last) return;
      aim = vision;
      fence(scenes);                                   // a finger on the glass may have switched off the place to stop
      main.scrollTo({ top: 0, behavior: 'instant' });
      deaf = performance.now() + 2000;
      afresh();
      if (!reduced.matches) {
        comeFromAfar(undefined, true);
        root.classList.add('landing');
        setTimeout(() => root.classList.remove('landing'), 2000);
      }
      look();
      keep(vision);
      vision.focus({ preventScroll: true });
    });
  }
  way.addEventListener('click', leave);
  ask.addEventListener('click', () => way.click());
  beyond.addEventListener('fallen', leave);
  // The next trip begins at the first pictures again.
  const afresh = () => { for (const row of rows) row.show(stops.find(stop => row.contains(stop)), true); };
  // A tap leaves nothing in the history. One step back leads to the homepage.
  for (const link of main.querySelectorAll('a[href^="#"]')) link.addEventListener('click', event => {
    if (event.defaultPrevented || held(event)) return;
    event.preventDefault();
    const there = document.querySelector(link.hash);
    if (there === vision) afresh();
    go(there);
    follow();
  });
  // Up and down lead from scene to scene, left and right through everything.
  addEventListener('keydown', event => {
    if (event.defaultPrevented || held(event) && event.key !== ' ' || event.target.closest?.('iframe')) return;
    const { key } = event, i = stops.indexOf(here());
    if (key === ' ' && event.target.closest('button, summary')) return;
    const next = key === 'ArrowDown' || key === 'PageDown' || key === ' ' && !event.shiftKey ? scenes[floor() + 1]
      : key === 'ArrowUp' || key === 'PageUp' || key === ' ' ? scenes[floor() - 1]
      : key === 'ArrowRight' ? stops[i + 1] : key === 'ArrowLeft' ? stops[i - 1]
      : key === 'Home' ? vision : key === 'End' ? beyond : undefined;
    const falls = caught() && !next && ['ArrowDown', 'PageDown', ' '].includes(key);
    if (!next && !falls) return;
    event.preventDefault();
    if (event.repeat || leaving) return;
    if (falls) return way.click();
    go(next);
    follow();
  });
  // One roll of a mouse wheel or one stroke on a trackpad turns over one scene, or one picture when it goes sideways.
  // Left alone, browsers run past several. What still rolls on after the turn does not count, until somebody starts again:
  // after a pause, in another direction, or with three fast pushes in a row when it had almost stopped.
  let roll, quiet, before = 0, turned, deaf = 0;       // deaf: somebody who still rolls or strokes after the fall gets to see Earth come
  const time = event => event.timeStamp > before ? event.timeStamp : performance.now();   // when it was made, not when a busy page gets it
  const rolling = event => roll && time(event) - before < 200;
  function turn() {
    const { x, y } = roll, flat = Math.abs(x) > Math.abs(y), sign = Math.sign(flat ? x : y), now = performance.now();
    Object.assign(roll, { flat, sign });
    if (now < deaf || leaving) return;
    turned = { flat, sign, until: now + 800 };
    const next = stops[stops.indexOf(here()) + sign];
    if (!flat && sign > 0 && caught()) way.click();
    else if (!flat) go(scenes[floor() + sign]);
    else if (next?.parentNode === here().parentNode) go(next);
  }
  main.addEventListener('wheel', event => {
    // Somebody zooms, or moves about in an enlarged page.
    if (event.ctrlKey || !event.cancelable || root.classList.contains('zoomed')) return;
    event.preventDefault();
    if (!rolling(event)) roll = undefined;
    const unit = event.deltaMode ? 30 : 1, x = event.deltaX * unit, y = event.deltaY * unit, at = time(event), gap = at - before;
    before = at;
    clearTimeout(quiet);
    if (roll?.sign) {
      // A busy browser hands over several pushes as one, so only the speed tells how strong they are.
      const push = (roll.flat ? x : y) * roll.sign, aside = Math.abs(roll.flat ? y : x), speed = push / Math.max(gap, 8);
      // A slanted stroke is still the same one.
      if (push <= 0 || aside > 2 * push) roll.other += Math.max(-push, aside);
      else {
        roll.other = 0;
        roll.fast = Math.max(roll.fast, speed);
        if (speed < roll.fast / 12 || roll.slow < Infinity) {
          roll.again = speed > 2 * roll.slow + .4 ? roll.again + 1 : 0;
          roll.slow = Math.min(roll.slow, speed);
        }
      }
      if (roll.other < 30 && !(roll.again > 2 && resting)) return;
      roll = undefined;
    }
    // Slow notches of a mouse wheel wait until the slide is over. They would run past every photograph.
    const flat = Math.abs(x) > Math.abs(y);
    if (!roll && performance.now() < turned?.until && flat === turned.flat && (flat ? x : y) * turned.sign > 0) return;
    roll ??= { x: 0, y: 0, other: 0, fast: 0, slow: Infinity, again: 0 };
    roll.x += x;
    roll.y += y;
    const far = Math.max(Math.abs(roll.x), Math.abs(roll.y));
    if (far > 30) turn();
    else if (far >= 4) quiet = setTimeout(turn, 90);     // a short stroke, or a mouse that moves by a few pixels only
  }, { passive: false });
  for (const type of ['touchstart', 'touchend', 'touchcancel']) addEventListener(type, ({ touches }) => {
    finger = touches.length > 0;
    if (type !== 'touchstart') { if (!resting) release(); return; }
    aim = undefined;
    // In Safari a quick flick ends at the next scene by itself.
    if (!safari) hold();
  }, { passive: true, capture: true });

  // From six billion kilometres Voyager saw Earth as a dot in a band of scattered sunlight.
  // The page begins with that photograph and flies to the dot until it is the globe. The
  // distance shrinks by the same factor in equal times, more slowly at both ends.
  const DOT = [.59476, .51974], SHAPE = 1200 / 1187;   // Earth in the photograph, and its width by its height
  const FLIGHT = 3400, STEPS = 140;
  const smooth = t => t * t * (3 - 2 * t), fade = (a, b, x) => 1 - smooth(Math.min(1, Math.max(0, Math.log(x / a) / Math.log(b / a))));
  // Small copies of the picture stand in while it is small. The smaller, the brighter, like a light far away.
  // The live Earth needs none.
  function copies(add) {
    let source = photo;
    for (const [size, bright, a, b] of [[256, .15, 110, 190], [64, .5, 18, 34], [16, .9, 5, 9]]) {
      const copy = document.createElement('canvas'), g = copy.getContext('2d');
      copy.width = copy.height = size;
      g.arc(size / 2, size / 2, .385 * size, 0, 7);     // the corners of the picture would show in the light around
      g.clip();
      g.imageSmoothingQuality = 'high';
      g.drawImage(source, 0, 0, size, size);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = bright;
      g.drawImage(source, 0, 0, size, size);
      source = copy;
      add(copy, size, now => fade(a, b, now));
    }
  }
  let distant = false;                                 // on the way from the photograph the live Earth waits until one can see it turn
  let moving;                                          // opening it holds the page up, so the first movement is on its way before
  let arrive;                                          // ends the flight at once
  // dark: out of the black hole. There the dot is all one sees, and it comes closer at once.
  function comeFromAfar(dot, dark) {
    const far = document.createElement('div'), sky = new Image(), light = document.createElement('i');
    const texts = [vision.querySelector('.words'), vision.querySelector('.mast')];
    const end = new AbortController(), { signal } = end;
    const moves = [], veils = [];                        // veils: what moves the homepage's picture
    const travel = dark ? 5200 : FLIGHT;                 // out of the hole Earth comes slower and slower, like a landing
    let bridge, waking, free;

    function wake() {
      if (!distant) return;
      distant = false;
      look();
    }
    const veil = (name, frames, duration) => veils.push(root.animate(frames, { duration, fill: 'both', pseudoElement: `::view-transition-${name}` }));
    // Over when the globe has come, or at once when somebody is quicker.
    async function land(event) {
      if (signal.aborted) return;
      end.abort();
      arrive = undefined;
      clearTimeout(waking);
      // The touch that ended it does nothing else.
      if (event?.type === 'pointerdown' && +getComputedStyle(texts[0]).opacity < .5) {
        const stop = event => { event.preventDefault(); event.stopPropagation(); }, over = () => removeEventListener('click', stop, true);
        addEventListener('click', stop, { capture: true, once: true });
        addEventListener('pointerdown', over, { capture: true, once: true });
        setTimeout(over, 700);
      }
      if (bridge) {
        for (const name of ['root', 'profile-card', 'orbit-controls']) veil(`old(${name})`, { opacity: 0 }, 150);
        await wait(150);
        bridge?.skipTransition();
      }
      for (const move of veils) move.cancel();
      for (const name of ['--start-x', '--start-y']) root.style.removeProperty(name);
      const words = moves.filter(move => texts.includes(move.effect.target)), flight = moves.filter(move => !words.includes(move));
      const arrival = flight.find(move => move.effect.target === globe), soft = { duration: 450, easing: 'ease-out' };
      const seen = arrival && new DOMMatrix(getComputedStyle(globe).transform).a > .03;
      const shown = texts.map(text => +getComputedStyle(text).opacity);
      root.classList.remove('afar', 'passage', 'landing');
      wake();
      free();
      if (event) {
        for (const move of words) move.cancel();
        texts.forEach((text, i) => text.animate([{ opacity: shown[i], offset: 0 }], soft));
        // What was on the way flies on while it fades. Earth comes faster when it is in sight, or else appears in its place.
        if (seen) for (const move of flight) move.updatePlaybackRate(Math.max(1, (travel - move.currentTime) / soft.duration));
        else {
          arrival?.cancel();
          globe.animate([{ opacity: 0, offset: 0 }], soft);
        }
        if (seen && event.type === 'resize') far.remove();       // only the globe knows its new place
        await Promise.all([seen && arrival.finished, far.animate({ opacity: 0 }, { ...soft, duration: 350, fill: 'forwards' }).finished]).catch(() => {});
      }
      arrival?.cancel();
      far.remove();
    }
    arrive = land;
    const width = root.clientWidth, on = (type, act) => addEventListener(type, act, { signal, passive: true, capture: true });
    on('pagehide', land);
    on('pointerdown', event => { if (performance.now() > deaf) land(event); });
    on('click', event => { if (!event.detail) land(event); });           // one from the keyboard. A button can still be held since the fall
    on('wheel', event => { if (!rolling(event) && performance.now() > deaf) land(event); });
    on('keydown', event => { if (!event.repeat) land(event); });         // Enter can still be held from the page before
    on('scroll', event => { if (main.scrollTop > 1) land(event); });
    on('resize', event => { if (root.clientWidth !== width) land(event); });
    reduced.addEventListener('change', land, { signal });

    async function fly() {
      root.classList.add('afar');
      root.classList.toggle('passage', !!dot);
      distant = true;
      moving = new Promise(done => {
        free = () => requestAnimationFrame(() => requestAnimationFrame(done));
        wait(2500).then(done);
      });
      if (dark) sky.style.visibility = 'hidden';       // without its photograph it would show a grey frame
      else sky.src = document.querySelector('link[href*="voyager-sky"]').href;
      sky.alt = '';
      far.className = 'far';
      far.setAttribute('aria-hidden', 'true');
      far.append(sky, light);
      vision.querySelector('.backdrop').after(far);
      const seen = dark || sky.decode().then(() => true, () => false), late = wait(1200);
      // The style sheet can be later than this script. So nothing is measured before the page shows its first picture.
      // A page in the background waits until it is looked at.
      await new Promise(done => { addEventListener('pagereveal', done, { once: true }); requestAnimationFrame(done); });
      if (signal.aborted) return;
      let black = !dot;                                // seen before the photograph is there, unless it is ready for the first picture
      wait(0).then(() => { black = true; });

      // From here to there. The photograph covers the window, with its dot where the globe will be or where the homepage has it.
      const w = far.clientWidth, h = far.clientHeight, box = globe.getBoundingClientRect();
      const side = (getComputedStyle(photo).objectFit === 'cover' ? Math.max : Math.min)(box.width, box.height), full = .748 * side;
      const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }, off = .00184 * side;
      far.style.overflow = 'scroll';
      const bar = far.offsetWidth - far.clientWidth;   // the homepage's scrollbar can take a part of its width
      far.style.overflow = '';
      const to = { x: middle.x + off, y: middle.y }, from = dot ? { x: dot.x * (width - bar), y: dot.y * root.clientHeight } : to;
      const cover = Math.max(from.x / DOT[0], (w - from.x) / (1 - DOT[0]), from.y / DOT[1] * SHAPE, (h - from.y) / (1 - DOT[1]) * SHAPE);
      const glow = Math.max(2.6, .0022 * cover), half = 1.805 * glow;         // the light of the dot, and half of its layer
      const place = (x, y, s = 1, opacity = 1) => ({ transform: `translate(${x}px, ${y}px) scale(${s})`, opacity });
      sky.style.width = cover + 'px';
      sky.style.height = cover / SHAPE + 'px';
      Object.assign(sky.style, place(from.x - DOT[0] * cover, from.y - DOT[1] * cover / SHAPE));
      light.style.width = light.style.height = 2 * half + 'px';
      Object.assign(light.style, place(from.x - half, from.y - half));
      if (dot && passage) {
        bridge = passage;
        bridge.finished.catch(() => {}).then(() => { bridge = undefined; root.classList.remove('passage'); });
        await bridge.ready.catch(() => {});
      } else await passage?.finished.catch(() => {});
      // Without the photograph the dot comes out of the dark.
      const lit = !dark && await Promise.race([seen, late]);
      if (!lit) sky.style.visibility = 'hidden';
      if (signal.aborted) return;

      // To Voyager's camera Earth was .12 of a pixel in a picture of 800. The photograph dissolves before it gets coarse.
      // Meanwhile the dot comes to its place.
      const tiny = .00015 * cover, depth = Math.log(full / tiny), large = Math.max(1620, cover) / cover, gone = 7 * large;
      const path = Array.from({ length: STEPS + 1 }, (_, i) => {
        const t = i / STEPS, near = Math.exp(depth * (dark ? 1 - .66 * (1 - t) ** 2 : smooth(t ** 1.35))), turn = 1 - fade(1, gone, near);
        return { near, now: tiny * near, x: from.x + (to.x - from.x) * turn, y: from.y + (to.y - from.y) * turn };
      });
      const skyAt = ({ near, x, y }) => {
        const s = Math.min(near, gone);
        return place(x - DOT[0] * cover * s, y - DOT[1] * cover / SHAPE * s, s, fade(1.3 * large, gone, near));
      };
      const lightAt = ({ now, x, y }) => place(x - half, y - half, Math.hypot(1, now / glow), fade(.8 * glow, 2.2 * glow, now));
      const soon = wait(dark ? 2500 : 3000), still = Promise.race([photo.decode().catch(() => {}), soon]);
      let start = 0;
      if (dark) Object.assign(light.style, lightAt(path[0]));
      far.style.opacity = 1;
      if (bridge) {
        // The homepage's picture comes closer and melts into this one. In Safari nothing else can move until the passage is over.
        const steps = 21, at = new DOMMatrix(getComputedStyle(root, '::view-transition-group(dot)').transform);      // there the bars of a phone can count
        start = FLIGHT * steps / STEPS;
        root.style.setProperty('--start-x', at.e + half + 'px');
        root.style.setProperty('--start-y', at.f + half + 'px');
        Object.assign(sky.style, skyAt(path[steps]));
        Object.assign(light.style, lightAt(path[steps]));
        veil('old(root)', path.slice(0, steps + 1).map(({ near }, i) => ({ transform: `scale(${near})`, opacity: 1 - (i / steps) ** 2 })), start);
        await Promise.race([wait(start - 30), bridge.finished]).catch(() => {});
        if (signal.aborted) return;
        bridge?.skipTransition();
      } else if (black) {
        free();
        far.animate({ opacity: [0, 1] }, { duration: dark ? 500 : dot ? 250 : 400, easing: 'ease-out' });
        await wait(dark ? 150 : dot ? 0 : 1200);
      }
      await still;
      // Out of the dark Earth turns from the first moment on. Until it is ready, for 2.5 seconds at most, one sees its light alone.
      if (dark) await Promise.race([earth.opening, soon]);
      const alive = dark && globe.classList.contains('live');
      if (signal.aborted) return;
      if (!photo.complete || !photo.naturalWidth) return land({});

      const move = (item, frame) => {
        const animation = item.animate(path.map(frame), { duration: travel, fill: 'both' });
        animation.currentTime = start;
        moves.push(animation);
        return animation;
      };
      // The light round the dot stays until the globe is seen to grow. So near, a small soft copy of the photograph is enough.
      if (lit) {
        const mist = document.createElement('canvas'), paint = mist.getContext('2d');
        mist.width = 160;
        mist.height = Math.round(160 / SHAPE);
        mist.style.transformOrigin = '0 0';
        paint.imageSmoothingQuality = 'high';
        paint.drawImage(sky, 0, 0, mist.width, mist.height);
        far.prepend(mist);
        move(mist, ({ near, x, y }) => place(x - DOT[0] * cover * near, y - DOT[1] * cover / SHAPE * near, cover * near / mist.width, fade(.35 * gone, 8 * gone, near)));
      }
      move(sky, skyAt);
      move(light, lightAt);
      if (!alive) copies((copy, size, shown) => {
        light.before(copy);
        move(copy, ({ now, x, y }) => {
          const s = now / size / .748;
          return place(x - size / 2 - .00184 * size * s, y - size / 2, s, shown(now));
        });
      });
      const arrival = move(globe, ({ now, x, y }) => place(x - middle.x - off * now / full, y - middle.y, now / full));
      if (dark) moves.push(globe.animate({ opacity: [0, 1] }, { duration: 600, easing: 'ease-out' }));
      for (const text of texts) {
        const coming = text.animate({ opacity: [0, 1] }, { delay: .88 * travel, duration: 900, fill: 'backwards', easing: 'ease-out' });
        coming.currentTime = start;
        moves.push(coming);
      }
      root.classList.remove('afar');
      free();
      if (alive) { wake(); earth.set(true, true); }    // even while a finger still holds the page
      else waking = setTimeout(wake, (dark ? .35 : .7) * travel - start);
      arrival.finished.then(() => land(), () => {});
    }
    fly().catch(() => land({}));
  }

  // The way back to the homepage is the way here in the other direction. The view moves away from Earth
  // until it is the pale blue dot, in the homepage's own sky and at its place there. Then that page opens.
  const home = vision.querySelector('.home');
  let around, ahead;                                   // what one sees around Earth then, and the homepage's part of it
  function surround() {
    if (around) return around;
    around = document.createElement('div');
    around.className = 'far';
    around.setAttribute('aria-hidden', 'true');
    vision.querySelector('.backdrop').after(around);
    return around;
  }
  function pane(...content) {
    const layer = document.createElement('div');
    layer.style.cssText = 'position: absolute; inset: 0 auto 0 0; padding: 0; will-change: transform, opacity; opacity: 0';
    layer.append(...content);
    return layer;
  }
  function homeSky() {
    if (ahead) return ahead;
    const far = surround(), host = document.createElement('div');
    host.style.inset = 0;
    return ahead = (async () => {
      const page = new DOMParser().parseFromString(await (await fetch(home.href)).text(), 'text/html');
      const sheet = page.querySelector('link[rel="stylesheet"]'), sky = page.querySelector('.sky-backdrop'), top = page.querySelector('.top-hero');
      for (const item of [sheet, ...sky.querySelectorAll('*')]) for (const name of ['href', 'src', 'srcset']) if (item.hasAttribute(name)) {
        item.setAttribute(name, item.getAttribute(name).replace(/[^\s,]+\.\w+[^\s,]*/g, path => new URL(path, home.href)));
      }
      top.style.viewTransitionName = 'none';
      top.firstElementChild.removeAttribute('href');
      const layers = [pane(sky), pane(top)];
      for (const layer of layers) layer.className = page.body.className;
      layers[1].style.background = 'none';
      host.attachShadow({ mode: 'open' }).append(sheet, ...layers);
      const styled = new Promise((done, fail) => Object.assign(sheet, { onload: done, onerror: fail }));
      far.append(host);
      await styled;
      return { host, layers, photo: sky.querySelector('img'), dot: top.firstElementChild };
    })().catch(() => {
      host.remove();
      if (around === far) ahead = undefined;           // the next press asks again
    });
  }
  for (const type of ['pointerenter', 'pointerdown', 'focus']) home.addEventListener(type, () => { if (!reduced.matches && !departing) homeSky(); });

  function depart() {
    const texts = [vision.querySelector('.words'), vision.querySelector('.mast'), player, tune], began = performance.now(), across = root.clientWidth;
    const form = () => [root.clientWidth, globe.offsetLeft, globe.offsetTop, globe.offsetWidth, globe.offsetHeight].join(), before = form();
    const moves = [], end = new AbortController(), { signal } = end, travel = 2900;
    const move = (item, frames, options) => { const animation = item.animate(frames, { duration: travel, fill: 'both', ...options }); moves.push(animation); return animation; };
    const visit = () => { location.href = home.href; };
    let opened, late;
    // Everything here again as it was. seen: while somebody looks at it
    function stay(seen) {
      if (signal.aborted) return;
      end.abort();
      clearTimeout(late);
      // What is still in its place fades on from where it is.
      const items = [globe, ...texts], shown = items.map(item => +getComputedStyle(item).opacity);
      if (new DOMMatrix(getComputedStyle(globe).transform).a < .99) shown[0] = 0;
      for (const animation of moves) animation.cancel();
      around?.remove();
      around = ahead = undefined;
      globe.style.transformOrigin = '';
      root.classList.remove('departing');
      document.body.inert = false;
      home.focus({ preventScroll: true });
      departing = false;
      if (!resting) release();
      if (seen) items.forEach((item, i) => item.animate([{ opacity: shown[i], offset: 0 }], { duration: 450, easing: 'ease-out' }));
    }
    function open() {
      if (opened) return;
      opened = true;
      visit();
      late = setTimeout(stay, 6000, true);             // the homepage did not come. Like behind any link, it still can
    }
    departing = document.body.inert = true;            // nothing else can be pressed or turned over meanwhile
    root.classList.add('departing');
    const on = (type, act) => addEventListener(type, event => { if (!signal.aborted) act(event); }, { signal, capture: true });
    // The page can come back out of the back-forward cache, and it must be whole then.
    on('pagehide', () => stay());
    // Somebody in a hurry goes on at once. The second press of a double click does not count.
    const hurry = event => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && performance.now() - began > 500) open();
    };
    on('click', hurry);
    on('keydown', event => {
      if (event.key === 'Escape') stay(true);
      else if ((event.key === 'Enter' || event.key === ' ') && !held(event)) hurry(event);
    });
    const cut = seen => {
      const asked = opened;
      stay(seen);
      if (!asked) visit();
    };
    on('resize', () => { if (form() !== before) cut(true); });            // in another window the dot would miss its place
    reduced.addEventListener('change', () => cut(), { signal });

    async function fly() {
      // Earth can still be on its way here. It comes to its place first.
      await arrive?.({ type: 'click' });
      await Promise.all(globe.getAnimations().map(({ finished }) => finished.catch(() => {})));
      if (signal.aborted) return;
      for (const text of texts) move(text, { opacity: 0 }, { duration: 350, easing: 'ease-out' });
      let made = await Promise.race([homeSky(), wait(350)]);
      if (signal.aborted) return;

      // The homepage's scrollbar can take a part of its width, and on a phone on its side it keeps clear of the camera.
      const far = surround();
      far.style.overflow = 'scroll';
      far.style.padding = '0 env(safe-area-inset-right) 0 env(safe-area-inset-left)';
      const [left, right] = ['paddingLeft', 'paddingRight'].map(side => parseFloat(getComputedStyle(far)[side]) || 0), width = far.clientWidth - left - right;
      far.style.overflow = far.style.padding = '';
      // The place of the dot by the style sheet there, or by the homepage itself when it is here in time.
      const inner = across - left - right, [low, share, top] = inner > 700 ? [280, .34, 440] : [200, .52, 260], high = Math.min(top, Math.max(low, share * inner));
      let dot = { x: left + .59477 * width, y: .5197 * high - 20 }, span, glow;                             // span: how wide the photograph is
      if (made) {
        for (const layer of made.layers) {
          layer.style.left = left + 'px';
          layer.style.width = width + 'px';
          if (left || right) layer.style.setProperty('--sky', high + 'px');
        }
        const at = made.dot.getBoundingClientRect();
        dot = { x: at.left + at.width / 2, y: at.top + at.height / 2 };
        span = made.photo.offsetWidth;
      }
      // Below its photograph the homepage stretches the sky, behind the card. In a tall window that would be seen.
      // There, and without the homepage, the photograph itself covers the window, as on the way here.
      if (!made || root.clientHeight > across) {
        const cover = Math.max(dot.x / DOT[0], (across - dot.x) / (1 - DOT[0]), dot.y / DOT[1] * SHAPE, (root.clientHeight - dot.y) / (1 - DOT[1]) * SHAPE);
        const sky = new Image();
        sky.src = document.querySelector('link[href*="voyager-sky"]').href;
        sky.style.cssText = `position: absolute; width: ${cover}px; height: ${cover / SHAPE}px; left: ${dot.x - left - DOT[0] * cover}px; top: ${dot.y - DOT[1] * cover / SHAPE}px`;
        if (!made) {
          made = { layers: [pane(), pane()] };
          made.layers[0].style.left = left + 'px';
          const host = document.createElement('div');
          host.style.inset = 0;
          host.append(...made.layers);
          far.append(host);
        }
        made.layers[0].replaceChildren(sky);
        made.photo = sky;
        span = cover;
        glow = Math.max(2.6, .0022 * cover);           // the light of the dot
      }
      // One camera draws back, with the dot as the point where all lines meet. The distance grows by the same factor in equal times.
      const box = globe.getBoundingClientRect(), side = (getComputedStyle(photo).objectFit === 'cover' ? Math.max : Math.min)(box.width, box.height);
      const middle = { x: box.left + box.width / 2 - dot.x, y: box.top + box.height / 2 - dot.y };
      const tiny = .00015 * span, depth = Math.log(.748 * side / tiny);
      const path = Array.from({ length: STEPS + 1 }, (_, i) => Math.exp(depth * smooth(1 - i / STEPS)));    // how much nearer than the homepage
      globe.style.transformOrigin = `${dot.x - box.left}px ${dot.y - box.top}px`;
      earth.scene?.leave();
      move(globe, path.map(near => ({ transform: `scale(${near / path[0]})` }))).finished.then(open, () => {});
      far.style.opacity = 1;
      const above = far.firstChild;                    // the smaller copies lie on the larger ones, and all below the sky
      if (!globe.classList.contains('live')) copies((copy, size, shown) => {
        above.before(copy);
        move(copy, path.map(near => {
          const s = tiny * near / size / .748, x = dot.x + middle.x * near / path[0], y = dot.y + middle.y * near / path[0];
          return { transform: `translate(${x - size / 2}px, ${y - size / 2}px) scale(${s})`, opacity: shown(tiny * near) };
        }));
      });
      if (glow) {
        const spark = document.createElement('i'), half = 1.805 * glow;
        spark.style.width = spark.style.height = 2 * half + 'px';
        far.append(spark);
        move(spark, path.map(near => ({
          transform: `translate(${dot.x + middle.x * near / path[0] - half}px, ${dot.y + middle.y * near / path[0] - half}px) scale(${Math.hypot(1, tiny * near / glow)})`,
          opacity: fade(.8 * glow, 2.2 * glow, tiny * near)
        })));
      }
      const [sky, light] = made.layers, large = Math.max(1, 1000 / span);
      const stretch = Math.max((across - dot.x) / (left + width - dot.x), dot.x / (dot.x - left));      // no empty strips at the sides
      sky.style.transformOrigin = `${dot.x - left}px ${dot.y}px`;
      move(sky, path.map(near => ({ transform: `scale(${near * stretch}, ${near})`, opacity: fade(1.5 * large, 24 * large, near) })));
      move(light, path.map(near => ({ transform: `translate(${middle.x * near / path[0]}px, ${middle.y * near / path[0]}px)`, opacity: fade(2.2, 6.5, tiny * near) })));
      made.photo.style.visibility = 'hidden';
      if (await made.photo.decode().then(() => signal.aborted, () => true)) return;
      made.photo.style.visibility = '';
      move(made.photo, [{ opacity: 0, offset: 0 }], { duration: 300, easing: 'ease-out' });
    }
    fly().catch(() => {
      if (!signal.aborted) cut(true);
    });
  }
  home.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || held(event) || reduced.matches || departing) return;
    // While a scene is turned over, without a picture of Earth, or in an older browser, it is a link like any other.
    if (here() !== vision || main.scrollTop > 4 || !globe.classList.contains('live') && !photo.naturalWidth || !('inert' in home)) return;
    event.preventDefault();
    depart();
  });

  // Music for the trip, in Apple's own player. Nothing loads from Apple until it is
  // asked for, and only the player's own button starts it. The player folds away
  // when the reader moves on, and the music goes on. The note at the top right
  // opens it again.
  const [music, player, tune] = ['.music', '.player', '.tune'].map(name => document.querySelector(name));
  function openPlayer(open) {
    // Folded, it gives the keys back to the page. Safari does not let go by blur().
    if (!open && document.activeElement === player.firstChild) window.focus();
    player.classList.toggle('away', !open);
    tune.setAttribute('aria-expanded', open);
  }
  music.addEventListener('click', event => {
    if (held(event)) return;
    event.preventDefault();
    if (!player.firstChild) {
      const frame = document.createElement('iframe');
      frame.title = 'Apple Music';
      frame.allow = 'autoplay *; encrypted-media *; clipboard-write';
      // Without a country in its address the player uses that of the listener's account.
      frame.src = music.href.replace('//music.', '//embed.music.') + '?theme=dark';
      player.append(frame);
      tune.hidden = false;
    }
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'ambient';
    } catch { /* This browser keeps its own mixing policy. */ }
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      player.ambient ??= new Audio();
      player.ambient.resume().catch(() => {});
    } catch { /* The music player works independently. */ }
    openPlayer(true);
    if (!event.detail) tune.focus();                  // by keyboard, the next Tab leads into it
  });
  tune.addEventListener('click', () => openPlayer(player.classList.contains('away')));

  // Keep one description of Earth as the photograph and its canvas trade places.
  globe.setAttribute('role', 'img');
  globe.setAttribute('aria-label', photo.alt);

  // Opened or reloaded at a later scene, the page starts there. Otherwise it begins far away.
  let dot;
  try {
    dot = JSON.parse(sessionStorage.getItem('earth-departure'));
    sessionStorage.removeItem('earth-departure');
  } catch { /* A closed frame has no storage. */ }
  dot = dot && Date.now() - dot.time < 10000 && dot.x > 0 && dot.x < 1 && dot.y > 0 && dot.y < 1 ? dot : undefined;
  const begin = document.getElementById(location.hash.slice(1) || history.state || '');
  const sheet = document.querySelector('link[rel="stylesheet"]'), start = () => { begin?.scrollIntoView({ behavior: 'instant' }); size = measure(); aim = undefined; };
  start();
  if (!sheet.sheet) sheet.addEventListener('load', () => { start(); look(); });     // in Safari the style sheet can be later than this script
  if ((!begin || begin === vision) && !reduced.matches && performance.getEntriesByType('navigation')[0]?.type !== 'back_forward') comeFromAfar(dot);
  else root.classList.remove('afar');
  look();
  main.addEventListener('scroll', look, { passive: true });
  reduced.addEventListener('change', look);
  addEventListener('resize', look);
  new ResizeObserver(look).observe(main);              // a bar at the edge of the window tells nobody else
  // Zoomed in with two fingers, a reader moves about inside a scene.
  window.visualViewport?.addEventListener('resize', () => root.classList.toggle('zoomed', visualViewport.scale > 1.1) && underway.clear());
  // A page in the back-forward cache needs the pose, not the drawing surfaces.
  addEventListener('pagehide', () => {
    parked = true;
    clearTimeout(later);
    earth.set(false);
    hole.set(false);
  });
  addEventListener('pageshow', () => { parked = false; look(); });
  addEventListener('load', look);
})();
