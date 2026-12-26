/* ==========================================================================
   snow.js — بارش برف سبک روی پس‌زمینه «فوتبال اروپا»
   --------------------------------------------------------------------------
   • از canvas تمام‌صفحه استفاده می‌کند و هیچ تعاملی با محتوای صفحه ندارد.
   • در حالت prefers-reduced-motion غیرفعال می‌شود.
   • در تب پس‌زمینه (visibilitychange) متوقف و با بازگشت ادامه می‌یابد.
   ========================================================================== */
(function (global) {
  'use strict';

  var FT = global.FT = global.FT || {};
  var CONFIG = FT.CONFIG || global.FOOTBALL_CONFIG || {};
  var SNOW_CFG = (CONFIG && CONFIG.SNOW) || {};
  var MOBILE_BREAKPOINT = 720;

  function num(value, fallback) {
    var n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  var maxParticles = Math.max(0, Math.min(220, Math.round(num(SNOW_CFG.maxParticles, 90))));
  var mobileParticles = Math.max(0, Math.min(maxParticles, Math.round(num(SNOW_CFG.mobileParticles, 34))));
  var speedFactor = Math.max(0.2, Math.min(4, num(SNOW_CFG.speed, 18) / 18));
  var baseOpacity = Math.max(0.1, Math.min(1, num(SNOW_CFG.opacity, 0.72)));

  var canvas = null;
  var ctx = null;
  var particles = [];
  var width = 0;
  var height = 0;
  var dpr = 1;
  var rafId = 0;
  var lastFrame = 0;
  var running = false;
  var started = false;
  var reducedMotion = false;
  var resizeTimer = 0;

  function targetCount() {
    var win = global.innerWidth || 1024;
    return win <= MOBILE_BREAKPOINT ? mobileParticles : maxParticles;
  }

  function makeParticle(randomY) {
    var depth = Math.random(); // 0 = دور، 1 = نزدیک
    var radius = 0.7 + depth * 2.2;
    return {
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -radius * 2,
      r: radius,
      vy: (9 + depth * 22) * speedFactor,
      vx: (-6 + depth * 18) * speedFactor * 0.35,
      drift: Math.random() * Math.PI * 2,
      driftSpeed: 0.35 + Math.random() * 0.7,
      driftAmp: 6 + depth * 16,
      alpha: baseOpacity * (0.35 + depth * 0.65),
      twinkle: 0.08 + Math.random() * 0.12,
      shimmer: Math.random() * Math.PI * 2,
      depth: depth
    };
  }

  function resizeBuffer() {
    if (!canvas) return;
    width = Math.max(1, global.innerWidth || document.documentElement.clientWidth || 1024);
    height = Math.max(1, global.innerHeight || document.documentElement.clientHeight || 768);
    dpr = Math.min(2, Math.max(1, global.devicePixelRatio || 1));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    resetParticles();
  }

  function resetParticles() {
    var count = targetCount();
    particles = [];
    for (var i = 0; i < count; i += 1) {
      particles.push(makeParticle(true));
    }
  }

  function topUpParticles() {
    var count = targetCount();
    while (particles.length < count) particles.push(makeParticle(false));
    if (particles.length > count) particles.length = count;
  }

  function drawFlake(p) {
    var x = p.x + Math.sin(p.drift + p.shimmer) * p.driftAmp * 0.35;
    var y = p.y;
    var flicker = 0.82 + 0.18 * Math.sin(p.shimmer + p.drift);
    var alpha = Math.max(0, Math.min(1, p.alpha * flicker));

    var gradient = ctx.createRadialGradient(x, y, 0, x, y, p.r * 2.4);
    gradient.addColorStop(0, 'rgba(255, 255, 255, ' + alpha.toFixed(3) + ')');
    gradient.addColorStop(0.55, 'rgba(226, 238, 255, ' + (alpha * 0.55).toFixed(3) + ')');
    gradient.addColorStop(1, 'rgba(226, 238, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, p.r * 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  function render(dt) {
    ctx.clearRect(0, 0, width, height);
    var diff = Math.min(dt, 0.05);
    for (var i = 0; i < particles.length; i += 1) {
      var p = particles[i];
      p.y += p.vy * diff;
      p.x += p.vx * diff + Math.sin(p.drift + p.driftSpeed * diff * 2) * p.driftAmp * 0.12 * diff;
      p.drift += p.driftSpeed * diff;
      if (p.y - p.r * 2.5 > height) {
        p.y = -p.r * 2.5;
        p.x = Math.random() * width;
      }
      if (p.x < -30) p.x = width + 20;
      else if (p.x > width + 30) p.x = -20;
      drawFlake(p);
    }
  }

  function frame(timestamp) {
    if (!running) return;
    if (!lastFrame) lastFrame = timestamp;
    var dt = (timestamp - lastFrame) / 1000;
    lastFrame = timestamp;
    render(dt);
    rafId = global.requestAnimationFrame(frame);
  }

  function start() {
    if (running || reducedMotion || !ctx) return;
    if (document.hidden) return;
    running = true;
    lastFrame = 0;
    rafId = global.requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (rafId) {
      global.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function drawStatic() {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    for (var i = 0; i < particles.length; i += 1) drawFlake(particles[i]);
  }

  function handleResize() {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resizeTimer = 0;
      resizeBuffer();
      topUpParticles();
      if (reducedMotion) drawStatic();
    }, 150);
  }

  function handleVisibility() {
    if (document.hidden) stop();
    else if (!reducedMotion) start();
  }

  function init() {
    if (started) return;
    started = true;
    if (typeof document === 'undefined') return;

    canvas = document.getElementById('snowCanvas');
    if (!canvas || typeof canvas.getContext !== 'function') return;
    try {
      ctx = canvas.getContext('2d');
    } catch (err) {
      ctx = null;
    }
    if (!ctx) return;

    try {
      var mq = global.matchMedia ? global.matchMedia('(prefers-reduced-motion: reduce)') : null;
      reducedMotion = Boolean(mq && mq.matches);
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', function (event) {
          reducedMotion = Boolean(event.matches);
          if (reducedMotion) {
            stop();
            drawStatic();
          } else {
            start();
          }
        });
      }
    } catch (err) {
      reducedMotion = false;
    }

    resizeBuffer();
    global.addEventListener('resize', handleResize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    if (reducedMotion) drawStatic();
    else start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();

  FT.Snow = {
    start: start,
    stop: stop,
    getState: function () { return { running: running, particles: particles.length, reducedMotion: reducedMotion }; }
  };
})(window);
