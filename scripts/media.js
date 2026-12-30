// © 2026 Wonjun Jo. All rights reserved. Please do not copy without permission.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const mobile = matchMedia('(max-width: 700px), (max-width: 960px) and (max-height: 540px)');
  const template = document.getElementById('clip-toolbar');
  let expanded = null;
  const refreshPlayers = [];

  function clock(t) {
    return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  }

  // Inline demo controls sit outside the image, leaving the wrist inset visible.
  function demoControls(video) {
    const bar = template.content.firstElementChild.cloneNode(true);
    const button = bar.querySelector('.clip-play');
    const expand = bar.querySelector('.clip-expand');
    const slider = bar.querySelector('input');
    const time = bar.querySelector('span');
    bar.setAttribute('aria-label', video.getAttribute('aria-label'));
    video.after(bar);

    function position() {
      if (!mobile.matches || !Number.isFinite(video.duration)) return;
      slider.disabled = false;
      slider.max = video.duration;
      slider.value = video.currentTime;
      time.textContent = clock(video.currentTime) + ' / ' + clock(video.duration);
      slider.setAttribute('aria-valuetext', time.textContent);
    }
    // Some in-app browsers advertise fullscreen but reject the request.
    // Keep the same video and its controls in place rather than reloading it.
    const icon = expand.querySelector('path');
    const openIcon = icon.getAttribute('d');
    let scrollPosition;
    function enlarge(active) {
      if (active) scrollPosition = window.scrollY;
      expanded = active ? video : null;
      document.documentElement.classList.toggle('demo-open', active);
      video.parentElement.classList.toggle('enlarged', active);
      expand.setAttribute('aria-label', active ? 'Exit full screen' : 'Full screen');
      icon.setAttribute('d', active ? 'M3 5l2-2 7 7 7-7 2 2-7 7 7 7-2 2-7-7-7 7-2-2 7-7z' : openIcon);
      if (!active) {
        window.scrollTo(0, scrollPosition);
        // Re-align the video if the phone rotated during playback.
        const rect = video.getBoundingClientRect();
        if (rect.top < 0 || rect.bottom > innerHeight) video.scrollIntoView({ block: 'center' });
      }
      refreshPlayers.forEach(refresh => refresh());
    }
    function layout() {
      if (!mobile.matches && expanded === video) enlarge(false);
      video.controls = !mobile.matches || document.fullscreenElement === video;
      position();
    }
    slider.oninput = () => { video.currentTime = Number(slider.value); };
    expand.onclick = async () => {
      if (expanded === video) return enlarge(false);
      try {
        if (document.fullscreenEnabled && video.requestFullscreen) await video.requestFullscreen();
        else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
        else enlarge(true);
      } catch {
        enlarge(true);
      }
    };
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && expanded === video) enlarge(false);
    });
    window.addEventListener('hashchange', () => {
      if (expanded === video) enlarge(false);
    });
    video.addEventListener('durationchange', position);
    video.addEventListener('timeupdate', position);
    mobile.addEventListener('change', layout);
    document.addEventListener('fullscreenchange', layout);
    layout();
    return button;
  }

  for (const video of document.querySelectorAll('video')) {
    const teaser = video.closest('.animated-teaser');
    const button = teaser ? teaser.querySelector('.teaser-toggle') : demoControls(video);
    if (teaser) button.append(template.content.querySelector('.clip-play svg').cloneNode(true));
    const icon = button.querySelector('path');
    let inView = false;
    let wantsPlay = !reduced.matches;
    let autoPausing = false;
    video.muted = true;
    button.hidden = false;

    function render() {
      const label = video.paused ? 'Play' : 'Pause';
      button.setAttribute('aria-label', teaser ? label + ' ' + button.dataset.name + ' teaser' : label);
      icon.setAttribute('d', video.paused ? 'M6 3v18l15-9z' : 'M5 3h5v18H5zm9 0h5v18h-5z');
    }
    function play() {
      // Autoplay may be blocked by the browser. Leave a working play button.
      video.play().catch(render);
    }
    function toggle() {
      wantsPlay = video.paused;
      if (wantsPlay) play();
      else video.pause();
    }
    function refresh() {
      const fullscreen = document.fullscreenElement || expanded;
      if (!inView || document.hidden || (fullscreen && fullscreen !== video)) {
        if (!video.paused) {
          autoPausing = true;
          video.pause();
        }
      } else if (wantsPlay && video.paused) {
        play();
      } else if (!wantsPlay && video.preload === 'none') {
        video.preload = 'metadata';
      }
    }
    button.onclick = toggle;
    if (!teaser) video.addEventListener('click', () => { if (!video.controls) toggle(); });
    video.addEventListener('play', () => {
      wantsPlay = true;
      render();
    });
    video.addEventListener('pause', () => {
      if (!autoPausing && inView && !document.hidden) wantsPlay = false;
      autoPausing = false;
      render();
    });
    reduced.addEventListener('change', () => {
      if (reduced.matches) {
        wantsPlay = false;
        video.pause();
      }
    });
    refreshPlayers.push(refresh);
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('fullscreenchange', refresh);
    const observer = new IntersectionObserver(entries => {
      inView = entries[entries.length - 1].intersectionRatio >= 0.25;
      refresh();
    }, { threshold: 0.25 });
    observer.observe(video);
    render();
  }
})();
