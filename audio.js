/* ==========================================================================
   audio.js — موتور صوتی «فوتبال اروپا»
   --------------------------------------------------------------------------
   • موسیقی کلاسیک (قطعه ۱۵ تا ۲۰ ثانیه‌ای) با کلیک روی کارت بازی زنده:
       - اگر در config.js برای قطعه url معتبر باشد، همان MP3/OGG پخش می‌شود.
       - در غیر این صورت (یا خطای بارگذاری فایل) نسخه تولیدشده با Web Audio
         (الهام‌گرفته از بتهوون و موتسارت) در سالن با اکوی ملایم پخش می‌شود.
       - پس از بستن مودال ادامه دارد و در پایان با Fade-out نرم (۱٫۵ ثانیه) تمام می‌شود.
       - با بی‌صدا شدن یا رسیدن صدا به صفر، پخش متوقف می‌شود.
   • جلوه‌های صوتی: گل (Goal) و سوت پایان بازی (Full-time whistle)
   • تنظیمات بی‌صدا / میزان صدا در localStorage ذخیره می‌شود.
   • API عمومی: FT.Audio
   ========================================================================== */
(function (global) {
  'use strict';

  var FT = global.FT = global.FT || {};
  var CONFIG = FT.CONFIG || global.FOOTBALL_CONFIG || {};
  var AUDIO_CFG = (CONFIG && CONFIG.AUDIO) || {};
  var STORAGE_KEY = 'ft.audio.prefs.v2';
  var FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  }

  function faDigits(value) {
    return String(value).replace(/\d/g, function (d) { return FA_DIGITS[Number(d)]; });
  }

  function defaultVolume() {
    return clamp(Number(AUDIO_CFG.defaultVolume), 0, 1) || 0.55;
  }

  function defaultTrackDuration() {
    return clamp(Number(AUDIO_CFG.trackDuration) || 18, 15, 20);
  }

  function fadeSeconds() {
    var value = Number(AUDIO_CFG.fadeOutSeconds);
    return Number.isFinite(value) ? clamp(value, 0.3, 5) : 1.5;
  }

  function sfxLevel() {
    var value = Number(AUDIO_CFG.sfxVolume);
    return Number.isFinite(value) ? clamp(value, 0, 1) : 0.8;
  }

  function midiToHz(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  /* --------------------------------------------------------------------------
     تنظیمات ذخیره‌شده
     -------------------------------------------------------------------------- */
  var prefs = { muted: false, volume: defaultVolume() };

  function loadPrefs() {
    try {
      var raw = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null;
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        prefs.muted = parsed.muted === true;
        var vol = Number(parsed.volume);
        if (Number.isFinite(vol)) prefs.volume = clamp(vol, 0, 1);
      }
    } catch (err) {
      /* localStorage ممکن است در حالت خصوصی در دسترس نباشد */
    }
  }

  function savePrefs() {
    try {
      if (global.localStorage) global.localStorage.setItem(STORAGE_KEY, JSON.stringify({ muted: prefs.muted, volume: prefs.volume }));
    } catch (err) {
      /* نادیده گرفتن خطای ذخیره‌سازی */
    }
  }

  /* --------------------------------------------------------------------------
     وضعیت Web Audio
     -------------------------------------------------------------------------- */
  var audioCtx = null;
  var master = null;
  var delayBus = null;
  var noiseBuffer = null;
  var uiBound = false;
  var unlocked = false;
  var muteBtn = null;
  var slider = null;
  var volumeLabel = null;
  var classical = null;       // پخش جاری موسیقی کلاسیک
  var playToken = 0;
  var playlistIndex = 0;

  function effectiveVolume() {
    return prefs.muted ? 0 : prefs.volume;
  }

  function getState() {
    return {
      muted: prefs.muted,
      volume: prefs.volume,
      unlocked: unlocked,
      classical: classical ? { playing: true, type: classical.type, title: (classical.track && classical.track.title) || '' } : null
    };
  }

  function emitState() {
    try {
      global.dispatchEvent(new CustomEvent('ft:audio', { detail: getState() }));
    } catch (err) {
      /* CustomEvent در همه مرورگرهای مدرن موجود است */
    }
  }

  /* --------------------------------------------------------------------------
     ساخت AudioContext به‌صورت تنبل (پس از اولین تعامل کاربر)
     -------------------------------------------------------------------------- */
  function ensureContext() {
    if (audioCtx) return audioCtx;
    var Ctor = global.AudioContext || global.webkitAudioContext;
    if (!Ctor) {
      console.error('[FT.Audio] Web Audio API در این مرورگر پشتیبانی نمی‌شود.');
      return null;
    }
    try {
      audioCtx = new Ctor();
      master = audioCtx.createGain();
      master.gain.value = effectiveVolume();

      var compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 24;
      compressor.ratio.value = 5;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.22;
      master.connect(compressor);
      compressor.connect(audioCtx.destination);

      /* اکوی سالن برای موسیقی کلاسیک تولیدشده با Web Audio */
      delayBus = audioCtx.createDelay(1.0);
      delayBus.delayTime.value = 0.28;
      var feedback = audioCtx.createGain();
      feedback.gain.value = 0.26;
      var wet = audioCtx.createGain();
      wet.gain.value = 0.3;
      delayBus.connect(feedback);
      feedback.connect(delayBus);
      delayBus.connect(wet);
      wet.connect(master);

      unlocked = true;
      return audioCtx;
    } catch (err) {
      console.error('[FT.Audio] ساخت AudioContext ناموفق بود:', err);
      audioCtx = null;
      master = null;
      delayBus = null;
      return null;
    }
  }

  function unlock() {
    var ctx = ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(function (err) {
        console.warn('[FT.Audio] فعال‌سازی AudioContext ناموفق بود:', err);
      });
    }
    return ctx;
  }

  function firstInteraction() {
    unlock();
    emitState();
  }

  /* --------------------------------------------------------------------------
     کنترل‌های رابط کاربری (بی‌صدا / میزان صدا)
     -------------------------------------------------------------------------- */
  function updateVolumeUi() {
    if (slider) slider.value = String(Math.round(prefs.volume * 100));
    if (volumeLabel) volumeLabel.textContent = faDigits(Math.round(prefs.volume * 100)) + '٪';
    if (muteBtn) {
      muteBtn.classList.toggle('is-muted', prefs.muted);
      muteBtn.setAttribute('aria-pressed', prefs.muted ? 'true' : 'false');
      var label = prefs.muted ? 'پخش صدا' : 'بی‌صدا کردن صدا';
      muteBtn.setAttribute('aria-label', label);
      muteBtn.setAttribute('title', label);
    }
  }

  function applyMasterGain() {
    if (!audioCtx || !master) return;
    try {
      master.gain.setTargetAtTime(effectiveVolume(), audioCtx.currentTime, 0.02);
    } catch (err) {
      master.gain.value = effectiveVolume();
    }
  }

  function bindUi() {
    if (uiBound) return;
    uiBound = true;
    muteBtn = document.getElementById('audioMuteBtn');
    slider = document.getElementById('volumeSlider');
    volumeLabel = document.getElementById('volumeValue');

    if (muteBtn) {
      muteBtn.addEventListener('click', function () {
        toggleMute();
      });
    }
    if (slider) {
      slider.min = '0';
      slider.max = '100';
      slider.step = '1';
      slider.value = String(Math.round(prefs.volume * 100));
      slider.addEventListener('input', function () {
        setVolume(Number(slider.value) / 100, true);
      });
      slider.addEventListener('change', function () {
        unlock();
      });
    }
    updateVolumeUi();
  }

  function toggleMute() {
    prefs.muted = !prefs.muted;
    savePrefs();
    stopClassical(0.2);
    applyMasterGain();
    if (!prefs.muted) unlock();
    updateVolumeUi();
    emitState();
    return prefs.muted;
  }

  function setVolume(value, fromSlider) {
    var num = Number(value);
    if (!Number.isFinite(num)) return prefs.volume;
    prefs.volume = Math.round(clamp(num, 0, 1) * 100) / 100;
    savePrefs();
    if (prefs.volume <= 0.001) stopClassical(0.2);
    applyMasterGain();
    if (classical && classical.type === 'mp3' && typeof classical.applyVolume === 'function') classical.applyVolume();
    if (!fromSlider) updateVolumeUi();
    else {
      if (volumeLabel) volumeLabel.textContent = faDigits(Math.round(prefs.volume * 100)) + '٪';
    }
    emitState();
    return prefs.volume;
  }

  /* --------------------------------------------------------------------------
     ابزار پاک‌سازی تایمرها
     -------------------------------------------------------------------------- */
  function clearRecordTimers(record) {
    if (!record || !record.timers) return;
    record.timers.forEach(function (id) {
      try {
        clearTimeout(id);
        clearInterval(id);
      } catch (err) {
        /* ignore */
      }
    });
    record.timers = [];
  }

  /* --------------------------------------------------------------------------
     موسیقی کلاسیک — بخش Web Audio (تولید نتها)
     -------------------------------------------------------------------------- */
  var MOTIFS = {
    ode: {
      tempo: 0.42,
      wave: 'triangle',
      peak: 0.2,
      bassEvery: 8,
      melody: [
        64, 64, 65, 67, 67, 65, 64, 62,
        60, 60, 62, 64, 64, 62, 62, 0,
        64, 64, 65, 67, 67, 65, 64, 62,
        60, 60, 62, 64, 62, 60, 60, 0
      ],
      bass: [48, 43, 48, 43, 41, 43, 48, 48]
    },
    nachtmusik: {
      tempo: 0.35,
      wave: 'triangle',
      peak: 0.19,
      bassEvery: 8,
      melody: [
        67, 62, 67, 62, 67, 71, 74, 71,
        67, 62, 67, 62, 67, 71, 74, 71,
        72, 71, 69, 67, 66, 64, 62, 64,
        67, 62, 67, 62, 67, 71, 74, 74
      ],
      bass: [43, 43, 50, 43, 48, 50, 43, 43]
    },
    turkish: {
      tempo: 0.2,
      wave: 'sawtooth',
      peak: 0.13,
      bassEvery: 8,
      melody: [
        71, 69, 68, 69, 71, 69, 68, 69,
        71, 72, 74, 71, 69, 68, 69, 68,
        64, 66, 68, 69, 71, 69, 68, 69,
        64, 62, 64, 66, 68, 69, 71, 72,
        74, 72, 71, 69, 68, 66, 64, 66,
        68, 69, 71, 69, 68, 66, 64, 62
      ],
      bass: [45, 45, 48, 45, 45, 45, 40, 45]
    },
    moonlight: {
      tempo: 0.27,
      wave: 'sine',
      peak: 0.15,
      bassEvery: 6,
      melody: [
        56, 61, 64, 56, 61, 64, 56, 61, 64, 56, 61, 64,
        59, 64, 68, 59, 64, 68, 56, 61, 64, 56, 61, 64
      ],
      bass: [37, 37, 37, 40, 40, 37]
    }
  };

  function playTone(ctx, dest, record, opts) {
    var start = opts.start;
    var dur = Math.max(0.06, opts.dur);
    var release = opts.release === undefined ? 0.12 : opts.release;
    var attack = opts.attack === undefined ? 0.014 : opts.attack;
    var peak = opts.peak === undefined ? 0.2 : opts.peak;
    var endTime = start + dur + release + 0.05;

    try {
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + Math.min(attack, dur * 0.35));
      gain.gain.linearRampToValueAtTime(peak * 0.62, start + Math.max(attack + 0.02, dur * 0.7));
      gain.gain.linearRampToValueAtTime(0.0001, start + dur + release);
      gain.connect(dest);

      if (delayBus && opts.send > 0) {
        var send = ctx.createGain();
        send.gain.value = opts.send;
        gain.connect(send);
        send.connect(delayBus);
      }

      var freq = midiToHz(opts.midi);
      var osc = ctx.createOscillator();
      osc.type = opts.wave || 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      osc.connect(gain);
      osc.start(start);
      osc.stop(endTime);
      record.sources.push(osc);

      if (opts.ensemble) {
        var osc2 = ctx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq, start);
        osc2.detune.setValueAtTime(7, start);
        var g2 = ctx.createGain();
        g2.gain.value = 0.35;
        osc2.connect(g2);
        g2.connect(gain);
        osc2.start(start);
        osc2.stop(endTime);
        record.sources.push(osc2);
      }
    } catch (err) {
      console.warn('[FT.Audio] زمان‌بندی نت ناموفق بود:', err);
    }
  }

  function scheduleMotif(kind, ctx, dest, startAt, endAt, record) {
    var motif = MOTIFS[kind] || MOTIFS.ode;
    var totalMel = motif.melody.length;
    var totalBass = motif.bass.length;
    var t = startAt;
    var melIndex = 0;
    var bassIndex = 0;
    var guard = 0;

    while (t < endAt && guard < 800) {
      guard += 1;
      var midi = motif.melody[melIndex % totalMel];
      var fast = kind === 'turkish';
      if (midi > 0) {
        playTone(ctx, dest, record, {
          midi: midi,
          start: t,
          dur: motif.tempo * (fast ? 0.72 : 0.92),
          wave: motif.wave,
          peak: motif.peak,
          send: fast ? 0.16 : 0.24,
          ensemble: kind !== 'turkish',
          release: fast ? 0.08 : 0.13
        });
      }
      if (melIndex % motif.bassEvery === 0) {
        var bassMidi = motif.bass[bassIndex % totalBass];
        if (bassMidi > 0) {
          playTone(ctx, dest, record, {
            midi: bassMidi,
            start: t,
            dur: motif.tempo * motif.bassEvery * 0.92,
            wave: 'triangle',
            peak: 0.15,
            send: 0.04,
            attack: 0.04,
            release: 0.22,
            ensemble: false
          });
        }
        bassIndex += 1;
      }
      melIndex += 1;
      t += motif.tempo;
    }
  }

  function stopSynth(record, fade) {
    var ctx = record.ctx || audioCtx;
    var now = ctx ? ctx.currentTime : 0;
    var safeFade = Math.max(0.03, fade);
    try {
      if (record.out && record.out.gain && ctx) {
        var g = record.out.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') {
          g.cancelAndHoldAtTime(now);
        } else {
          g.cancelScheduledValues(now);
          g.setValueAtTime(Math.max(0.0001, g.value), now);
        }
        g.linearRampToValueAtTime(0.0001, now + safeFade);
      }
    } catch (err) {
      /* ignore */
    }
    var stopAt = now + safeFade + 0.08;
    record.sources.forEach(function (src) {
      try { src.stop(stopAt); } catch (err) { /* already stopped */ }
    });
    var cleanup = setTimeout(function () {
      record.sources.forEach(function (src) {
        try { src.disconnect(); } catch (err) { /* ignore */ }
      });
      try { if (record.out) record.out.disconnect(); } catch (err) { /* ignore */ }
      record.sources = [];
    }, (safeFade + 0.3) * 1000);
    record.timers.push(cleanup);
  }

  function startSynth(track, token) {
    var ctx = ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(function (err) {
        console.warn('[FT.Audio] AudioContext همچنان معلق است:', err);
      });
    }
    var duration = clamp(Number(track && track.duration) || defaultTrackDuration(), 15, 20);
    var fade = fadeSeconds();
    var start = ctx.currentTime + 0.06;

    var out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, start);
    out.gain.exponentialRampToValueAtTime(0.85, start + 0.09);
    out.gain.setValueAtTime(0.85, Math.max(start + 0.12, start + duration - fade));
    out.gain.linearRampToValueAtTime(0.0001, start + duration);
    out.connect(master);

    var record = {
      token: token,
      type: 'synth',
      track: track,
      ctx: ctx,
      out: out,
      sources: [],
      timers: []
    };
    classical = record;

    scheduleMotif(track.synth || 'ode', ctx, out, start, start + duration, record);

    var cleanup = setTimeout(function () {
      if (classical === record) {
        classical = null;
        emitState();
      }
      stopSynth(record, 0.05);
    }, (duration + 0.35) * 1000);
    record.timers.push(cleanup);
    return true;
  }

  /* --------------------------------------------------------------------------
     موسیقی کلاسیک — بخش فایل MP3/OGG (در صورت وجود url در PLAYLIST)
     -------------------------------------------------------------------------- */
  function stopMp3(record, fade) {
    var el = record.el;
    if (!el) return;
    try {
      var from = Number(el.volume) || 0;
      var steps = Math.max(1, Math.round(fade / 0.04));
      var i = 0;
      var iv = setInterval(function () {
        i += 1;
        try { el.volume = Math.max(0, from * (1 - i / steps)); } catch (err) { /* ignore */ }
        if (i >= steps) {
          clearInterval(iv);
          try {
            el.pause();
            el.removeAttribute('src');
            el.load();
          } catch (err) { /* ignore */ }
        }
      }, 40);
      record.timers.push(iv);
    } catch (err) {
      try { el.pause(); } catch (err2) { /* ignore */ }
    }
  }

  function startMp3(track, token) {
    var el;
    try {
      el = new Audio();
    } catch (err) {
      return false;
    }
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    el.src = String(track.url);

    var record = {
      token: token,
      type: 'mp3',
      track: track,
      el: el,
      sources: [],
      timers: [],
      applyVolume: function () {
        if (classical !== record) return;
        try { el.volume = clamp(effectiveVolume() * 0.9, 0, 1); } catch (err) { /* ignore */ }
      }
    };
    classical = record;

    var duration = clamp(Number(track.duration) || defaultTrackDuration(), 15, 20);
    var fade = fadeSeconds();
    var fallbackDone = false;

    var fallbackToSynth = function (reason) {
      if (fallbackDone || classical !== record) return;
      fallbackDone = true;
      console.warn('[FT.Audio] پخش فایل صوتی ناموفق بود؛ نسخه تولیدشده با Web Audio پخش می‌شود. آدرس:', track.url, 'دلیل:', reason);
      classical = null;
      clearRecordTimers(record);
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch (err) { /* ignore */ }
      startSynth(track, ++playToken);
    };

    el.addEventListener('error', function () {
      fallbackToSynth('error event');
    });

    el.addEventListener('playing', function () {
      if (classical !== record) return;
      record.applyVolume();
      var fadeStart = Math.max(0, duration - fade);
      record.timers.push(setTimeout(function () {
        if (classical !== record) return;
        var steps = 30;
        var i = 0;
        var iv = setInterval(function () {
          i += 1;
          if (classical !== record) {
            clearInterval(iv);
            return;
          }
          try { el.volume = clamp(effectiveVolume() * 0.9 * (1 - i / steps), 0, 1); } catch (err) { /* ignore */ }
          if (i >= steps) {
            clearInterval(iv);
            stopClassical(0.05);
          }
        }, (fade * 1000) / steps);
        record.timers.push(iv);
      }, fadeStart * 1000));
    });

    el.addEventListener('ended', function () {
      if (classical === record) {
        classical = null;
        clearRecordTimers(record);
        emitState();
      }
    });

    try {
      var playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(function (err) {
          fallbackToSynth(err && err.message ? err.message : String(err));
        });
      }
    } catch (err) {
      fallbackToSynth(err && err.message ? err.message : String(err));
    }
    return true;
  }

  /* --------------------------------------------------------------------------
     کنترل پخش موسیقی کلاسیک
     -------------------------------------------------------------------------- */
  function stopClassical(fadeOverride) {
    var record = classical;
    if (!record) return;
    classical = null;
    clearRecordTimers(record);
    var fade = (typeof fadeOverride === 'number' && Number.isFinite(fadeOverride)) ? fadeOverride : fadeSeconds();
    if (record.type === 'synth') stopSynth(record, fade);
    else if (record.type === 'mp3') stopMp3(record, fade);
    emitState();
  }

  function playClassical() {
    if (prefs.muted || prefs.volume <= 0.001) return null;
    var playlist = Array.isArray(AUDIO_CFG.PLAYLIST) ? AUDIO_CFG.PLAYLIST.filter(function (item) { return item && typeof item === 'object'; }) : [];
    if (!playlist.length) return null;

    unlock();
    var track = playlist[playlistIndex % playlist.length];
    var chosenIndex = playlistIndex % playlist.length;
    playlistIndex = (playlistIndex + 1) % playlist.length;

    stopClassical(0.35);

    var started = false;
    if (track.url && /^(https?:)?\/\//i.test(String(track.url).trim())) {
      started = startMp3(track, ++playToken);
    }
    if (!started) started = startSynth(track, ++playToken);
    if (!started) return null;

    var info = {
      title: track.title || 'قطعه کلاسیک',
      composer: track.composer || '',
      index: chosenIndex,
      duration: clamp(Number(track.duration) || defaultTrackDuration(), 15, 20)
    };
    try {
      global.dispatchEvent(new CustomEvent('ft:classical', { detail: info }));
    } catch (err) {
      /* ignore */
    }
    emitState();
    return info;
  }

  /* --------------------------------------------------------------------------
     جلوه‌های صوتی: گل و سوت پایان
     -------------------------------------------------------------------------- */
  function getNoiseBuffer(ctx) {
    if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
    var length = Math.floor(ctx.sampleRate * 2.6);
    var buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    noiseBuffer = buffer;
    return buffer;
  }

  function playGoal() {
    if (prefs.muted || prefs.volume <= 0.001) return false;
    var ctx = ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') ctx.resume().catch(function () { /* ignore */ });

    var level = sfxLevel();
    var now = ctx.currentTime + 0.04;
    var bus = ctx.createGain();
    bus.gain.value = level;
    bus.connect(master);

    /* فانفار صعودی */
    var notes = [
      [72, 0.0, 0.16], [76, 0.11, 0.16], [79, 0.22, 0.18], [84, 0.36, 0.5],
      [79, 0.7, 0.2], [84, 0.86, 0.75]
    ];
    notes.forEach(function (note) {
      var t0 = now + note[1];
      var dur = note[2];
      var osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(midiToHz(note[0]), t0);
      var lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1700, t0);
      lp.frequency.linearRampToValueAtTime(3800, t0 + 0.09);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.42, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.24, t0 + Math.max(0.05, dur * 0.6));
      g.gain.linearRampToValueAtTime(0.0001, t0 + dur + 0.16);
      osc.connect(lp);
      lp.connect(g);
      g.connect(bus);
      osc.start(t0);
      osc.stop(t0 + dur + 0.22);
    });

    /* خروش تماشاگران */
    try {
      var noise = ctx.createBufferSource();
      noise.buffer = getNoiseBuffer(ctx);
      var band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.setValueAtTime(700, now);
      band.frequency.linearRampToValueAtTime(1200, now + 0.6);
      band.Q.value = 0.6;
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.5 * level, now + 0.4);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 2.5);
      noise.connect(band);
      band.connect(ng);
      ng.connect(bus);
      noise.start(now);
      noise.stop(now + 2.6);
    } catch (err) {
      console.warn('[FT.Audio] تولید صدای تماشاگران ناموفق بود:', err);
    }

    setTimeout(function () {
      try { bus.disconnect(); } catch (err) { /* ignore */ }
    }, 3400);
    return true;
  }

  function playWhistle() {
    if (prefs.muted || prefs.volume <= 0.001) return false;
    var ctx = ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') ctx.resume().catch(function () { /* ignore */ });

    var now = ctx.currentTime + 0.04;
    var bus = ctx.createGain();
    bus.gain.value = sfxLevel();
    bus.connect(master);

    var band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 2350;
    band.Q.value = 2.4;
    band.connect(bus);

    var blasts = [[0, 0.34], [0.48, 0.34], [0.96, 0.78]];
    blasts.forEach(function (blast) {
      var t0 = now + blast[0];
      var dur = blast[1];
      var osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2300, t0);
      osc.frequency.linearRampToValueAtTime(2520, t0 + dur * 0.3);
      osc.frequency.linearRampToValueAtTime(2320, t0 + dur);

      var lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 38;
      var lfoGain = ctx.createGain();
      lfoGain.gain.value = 150;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.5, t0 + 0.02);
      g.gain.setValueAtTime(0.46, t0 + Math.max(0.06, dur - 0.05));
      g.gain.linearRampToValueAtTime(0.0001, t0 + dur + 0.06);

      osc.connect(g);
      g.connect(band);
      osc.start(t0);
      osc.stop(t0 + dur + 0.12);
      lfo.start(t0);
      lfo.stop(t0 + dur + 0.12);
    });

    setTimeout(function () {
      try { bus.disconnect(); band.disconnect(); } catch (err) { /* ignore */ }
    }, 2600);
    return true;
  }

  /* --------------------------------------------------------------------------
     راه‌اندازی
     -------------------------------------------------------------------------- */
  function ready(fn) {
    if (typeof document === 'undefined') return;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  loadPrefs();

  ready(function () {
    bindUi();
    if (global.addEventListener) {
      var unlockEvents = ['pointerdown', 'keydown', 'touchstart'];
      var onFirst = function () {
        ensureContext();
        unlockEvents.forEach(function (name) { global.removeEventListener(name, onFirst, true); });
        emitState();
      };
      unlockEvents.forEach(function (name) { global.addEventListener(name, onFirst, true); });
    }
    emitState();
  });

  FT.Audio = {
    unlock: unlock,
    playClassical: playClassical,
    stopClassical: stopClassical,
    playGoal: playGoal,
    playWhistle: playWhistle,
    toggleMute: toggleMute,
    setVolume: setVolume,
    getVolume: function () { return prefs.volume; },
    isMuted: function () { return prefs.muted; },
    getState: getState
  };
})(window);
