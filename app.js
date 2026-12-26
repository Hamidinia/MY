/* ==========================================================================
   app.js — رابط کاربری «فوتبال اروپا» (فقط داده زنده)
   --------------------------------------------------------------------------
   • هیچ داده نمایشی ندارد؛ همه اعداد از پاسخ واقعی API-Football می‌آید.
   • اگر API یا Worker خطا بدهد، پیام واقعی + دکمه «تلاش مجدد» نمایش داده می‌شود
     و جزئیات کامل در Console مرورگر (از api.js) ثبت می‌شود.
   • بخش‌ها: کارت‌های امروز/دیروز، جدول پنج لیگ، مودال بازی (آمار، رویدادها،
     زمین شماتیک شوت/کرنر)، مودال فرم تیم‌ها.
   ========================================================================== */
(function (global) {
  'use strict';

  var FT = global.FT = global.FT || {};
  var CONFIG = FT.CONFIG || {};
  var API = FT.API;
  var LEAGUES = Array.isArray(CONFIG.LEAGUES) ? CONFIG.LEAGUES.slice() : [];
  var FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

  /* --------------------------------------------------------------------------
     ابزارهای متن و عدد و تاریخ
     -------------------------------------------------------------------------- */
  function faNum(value) {
    if (value === null || value === undefined || value === '') return '—';
    return String(value).replace(/\d/g, function (digit) { return FA_DIGITS[Number(digit)]; });
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  var fmtCache = {};
  function intlFormat(options) {
    var key = JSON.stringify(options);
    if (!fmtCache[key]) {
      try {
        fmtCache[key] = new Intl.DateTimeFormat('fa-IR', options);
      } catch (err) {
        fmtCache[key] = null;
      }
    }
    return fmtCache[key];
  }

  function validDate(value) {
    if (!value) return null;
    var date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatTime(value) {
    var date = validDate(value);
    if (!date) return '—';
    var formatter = intlFormat({ hour: '2-digit', minute: '2-digit', hour12: false });
    try {
      return formatter ? formatter.format(date) : faNum(date.getHours()) + ':' + faNum(String(date.getMinutes()).padStart(2, '0'));
    } catch (err) {
      return faNum(date.getHours()) + ':' + faNum(String(date.getMinutes()).padStart(2, '0'));
    }
  }

  function formatDateLong(value) {
    var date = value instanceof Date ? validDate(value) : validDate(String(value || '').length === 10 ? value + 'T12:00:00' : value);
    if (!date) return '—';
    var formatter = intlFormat({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    try {
      return formatter ? formatter.format(date) : faNum(date.toLocaleDateString());
    } catch (err) {
      return faNum(date.toLocaleDateString());
    }
  }

  function formatDateShort(value) {
    var date = validDate(value);
    if (!date) return '—';
    var formatter = intlFormat({ day: 'numeric', month: 'short' });
    try {
      return formatter ? formatter.format(date) : faNum(date.toLocaleDateString());
    } catch (err) {
      return faNum(date.toLocaleDateString());
    }
  }

  function formatKickoffLong(value) {
    var date = validDate(value);
    if (!date) return '—';
    return formatDateShort(date) + ' · ' + formatTime(date);
  }

  function formatUpdated(ms) {
    if (!ms) return '—';
    return formatTime(ms) + ':' + faNum(String(new Date(ms).getSeconds()).padStart(2, '0'));
  }

  function getLeague(id) {
    for (var i = 0; i < LEAGUES.length; i += 1) {
      if (LEAGUES[i].id === id) return LEAGUES[i];
    }
    return null;
  }

  /* --------------------------------------------------------------------------
     وضعیت رابط کاربری
     -------------------------------------------------------------------------- */
  var ui = {
    tab: 'today',              // today | yesterday | standings
    matchLeague: 'all',
    standingsLeague: LEAGUES.length ? LEAGUES[0].id : 'pl',
    detailsOpen: false,
    lastErrorAt: null,
    prevLive: null,
    toastTimer: null,
    lastFocus: null
  };

  var modal = {
    open: false,
    match: null,
    details: null,
    loading: false,
    error: null,
    tab: 'stats',
    pitchMode: 'shots',
    pitchFilter: 'both',
    pitchSelected: null,
    seq: 0
  };

  var formModal = {
    open: false,
    teamId: null,
    teamName: '',
    teamLogo: '',
    leagueId: null,
    data: null,
    loading: false,
    error: null,
    seq: 0
  };

  var el = {};

  function cacheElements() {
    var ids = [
      'statusBadge', 'statusBadgeText', 'refreshBtn', 'leagueFilters', 'partialBanner',
      'partialBannerText', 'partialRetryBtn', 'contentArea', 'errorPanel', 'errorTitle',
      'errorMessage', 'errorHint', 'errorMeta', 'errorRetryBtn', 'errorConsoleBtn',
      'errorDetails', 'matchesView', 'matchesMeta', 'matchesGrid', 'matchesEmpty',
      'standingsView', 'standingsGrid', 'initialLoading', 'footerUpdated', 'matchModal',
      'matchModalContent', 'formModal', 'formModalContent', 'toast', 'tab-today',
      'tab-yesterday', 'tab-standings'
    ];
    ids.forEach(function (id) {
      el[id] = document.getElementById(id);
    });
    el.tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
  }

  function showToast(message, duration) {
    if (!el.toast) return;
    if (ui.toastTimer) clearTimeout(ui.toastTimer);
    el.toast.textContent = message;
    el.toast.hidden = false;
    ui.toastTimer = setTimeout(function () {
      el.toast.hidden = true;
      ui.toastTimer = null;
    }, duration || 4200);
  }

  /* --------------------------------------------------------------------------
     نشانگرهای کوچک مشترک
     -------------------------------------------------------------------------- */
  function initials(name) {
    var words = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '؟';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return words.slice(0, 3).map(function (w) { return w.charAt(0); }).join('').toUpperCase();
  }

  function logoHtml(team, league, extraClass) {
    var color = (league && league.color) || '#58c7ff';
    var fallback = '<span class="team-logo-fallback' + (extraClass ? ' ' + extraClass : '') + '" style="background:linear-gradient(135deg,' + esc(color) + ',#e6edf3)' + (team && team.logo ? ';display:none' : '') + '">' + esc(initials(team && team.name)) + '</span>';
    if (!team || !team.logo) return fallback;
    return fallback + '<img class="team-logo' + (extraClass ? ' ' + extraClass : '') + '" src="' + esc(team.logo) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';if(this.previousElementSibling){this.previousElementSibling.style.display=\'inline-grid\';}">';
  }

  function liveMinuteLabel(match) {
    var phase = String(match.phase || '').toUpperCase();
    if (phase === 'HT') return 'بین دو نیمه';
    if (phase === 'ET') return 'وقت اضافه';
    if (phase === 'BT') return 'استراحت وقت اضافه';
    if (phase === 'P') return 'ضربات پنالتی';
    if (match.elapsed !== null && match.elapsed !== undefined) return 'دقیقه ' + faNum(match.elapsed);
    return 'زنده';
  }

  function statusPillHtml(match) {
    if (match.postponed) {
      return '<span class="status-pill is-postponed">' + esc(match.phase === 'PST' ? 'به تعویق افتاده' : (match.phaseLong || 'لغو شده')) + '</span>';
    }
    if (match.status === 'live') {
      return '<span class="status-pill is-live"><span class="pulse-dot" aria-hidden="true"></span>' + esc(liveMinuteLabel(match)) + '</span>';
    }
    if (match.status === 'finished') {
      return '<span class="status-pill is-finished">پایان یافته</span>';
    }
    return '<span class="status-pill is-upcoming">برنامه</span>';
  }

  function scoreText(match) {
    if (!match.score) return '—';
    return faNum(match.score.home) + ' <span class="score-sep">-</span> ' + faNum(match.score.away);
  }

  function leagueChipHtml(match) {
    var league = match.league || {};
    return '<span class="league-chip"><span class="league-mark">' + esc(league.mark || '') + '</span>' + esc(league.shortFa || league.nameFa || '') + '</span>';
  }

  /* --------------------------------------------------------------------------
     هدر: وضعیت، دکمه بروزرسانی
     -------------------------------------------------------------------------- */
  function updateHeader(state) {
    var hasSnapshot = Boolean(state.snapshot);
    var badge = el.statusBadge;
    if (!badge) return;
    badge.classList.remove('is-live', 'is-error', 'is-loading', 'is-idle');

    var busy = state.loading || state.refreshing;
    if (hasSnapshot && state.error) {
      badge.classList.add('is-idle');
      el.statusBadgeText.textContent = 'بروزرسانی ناموفق — نمایش داده‌های قبلی';
    } else if (hasSnapshot) {
      badge.classList.add('is-live');
      el.statusBadgeText.textContent = 'زنده (متصل به API)';
    } else if (state.error) {
      badge.classList.add('is-error');
      el.statusBadgeText.textContent = 'خطا در اتصال به API';
    } else {
      badge.classList.add('is-loading');
      el.statusBadgeText.textContent = 'در حال اتصال…';
    }

    if (el.refreshBtn) {
      el.refreshBtn.disabled = Boolean(busy);
      el.refreshBtn.classList.toggle('is-spinning', Boolean(busy));
      el.refreshBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    }
    if (el.partialRetryBtn) el.partialRetryBtn.disabled = Boolean(busy);
    if (el.errorRetryBtn) el.errorRetryBtn.disabled = Boolean(busy);
    if (el.errorRetryBtn) el.errorRetryBtn.textContent = busy ? 'در حال تلاش…' : 'تلاش مجدد';
  }

  /* --------------------------------------------------------------------------
     پنل خطا و بنر خطای جزئی
     -------------------------------------------------------------------------- */
  function errorMetaHtml(error) {
    var items = [];
    if (error.code) items.push({ label: 'کد خطا', value: error.code });
    if (error.status) items.push({ label: 'کد وضعیت HTTP', value: String(error.status) });
    if (error.url) items.push({ label: 'آدرس درخواست', value: error.url });
    if (error.at) items.push({ label: 'زمان خطا', value: formatTime(error.at) + ':' + faNum(String(new Date(error.at).getSeconds()).padStart(2, '0')) });
    return items.map(function (item) {
      return '<div><dt>' + esc(item.label) + '</dt><dd>' + esc(item.value) + '</dd></div>';
    }).join('');
  }

  function errorDetailsText(error) {
    return JSON.stringify({
      title: error.title,
      message: error.message,
      hint: error.hint,
      code: error.code,
      httpStatus: error.status,
      url: error.url,
      at: error.at,
      details: error.details,
      rawBody: error.rawBody
    }, null, 2);
  }

  function renderErrorArea(state) {
    var fatalError = (!state.snapshot && state.error) ? state.error : null;

    if (fatalError) {
      if (ui.lastErrorAt !== fatalError.at) {
        ui.lastErrorAt = fatalError.at;
        ui.detailsOpen = false;
      }
      el.errorPanel.hidden = false;
      el.errorTitle.textContent = fatalError.title || 'خطا در دریافت داده‌ها';
      el.errorMessage.textContent = fatalError.message || 'خطای نامشخصی رخ داد.';
      el.errorHint.textContent = fatalError.hint || '';
      el.errorHint.hidden = !fatalError.hint;
      var metaHtml = errorMetaHtml(fatalError);
      el.errorMeta.innerHTML = metaHtml;
      el.errorMeta.hidden = !metaHtml;
      el.errorDetails.textContent = errorDetailsText(fatalError);
      el.errorDetails.hidden = !ui.detailsOpen;
      el.errorConsoleBtn.textContent = ui.detailsOpen ? 'بستن جزئیات فنی' : 'نمایش جزئیات فنی';
    } else {
      el.errorPanel.hidden = true;
      if (ui.lastErrorAt) {
        ui.lastErrorAt = null;
        ui.detailsOpen = false;
      }
    }

    if (state.snapshot && state.error) {
      var prefix = state.error.partial
        ? 'بروزرسانی بخشی از داده‌ها ناموفق بود: '
        : 'بروزرسانی ناموفق بود؛ داده‌های قبلی نمایش داده می‌شوند: ';
      el.partialBannerText.textContent = prefix + (state.error.title || '') + ' — ' + (state.error.message || '');
      el.partialBanner.hidden = false;
    } else {
      el.partialBanner.hidden = true;
    }
  }

  /* --------------------------------------------------------------------------
     فیلترهای لیگ و تب‌ها
     -------------------------------------------------------------------------- */
  function renderTabs() {
    el.tabs.forEach(function (tabBtn) {
      var active = tabBtn.getAttribute('data-tab') === ui.tab;
      tabBtn.classList.toggle('is-active', active);
      tabBtn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (el.contentArea) {
      el.contentArea.setAttribute('aria-labelledby', 'tab-' + ui.tab);
    }
  }

  function renderFilters() {
    if (!el.leagueFilters) return;
    var html = '';
    var activeId = ui.tab === 'standings' ? ui.standingsLeague : ui.matchLeague;
    if (ui.tab !== 'standings') {
      html += '<button type="button" class="league-pill' + (activeId === 'all' ? ' is-active' : '') + '" data-league="all" style="--pill-color:#58c7ff;--pill-glow:rgba(88,199,255,.45)" aria-pressed="' + (activeId === 'all' ? 'true' : 'false') + '"><span class="pill-dot"></span>همه لیگ‌ها</button>';
    }
    LEAGUES.forEach(function (league) {
      var active = activeId === league.id;
      html += '<button type="button" class="league-pill' + (active ? ' is-active' : '') + '" data-league="' + esc(league.id) + '" style="--pill-color:' + esc(league.color) + ';--pill-glow:' + esc(league.glow || 'transparent') + '" aria-pressed="' + (active ? 'true' : 'false') + '"><span class="pill-dot"></span>' + esc(league.shortFa || league.nameFa) + '</button>';
    });
    el.leagueFilters.innerHTML = html;
  }

  /* --------------------------------------------------------------------------
     کارت‌های مسابقه
     -------------------------------------------------------------------------- */
  function cardCenterHtml(match) {
    if (match.status === 'upcoming') {
      var timeText = match.kickoff ? formatTime(match.kickoff) : '—';
      return '<div class="match-center"><span class="match-time">' + esc(timeText) + '</span><small>' + (match.postponed ? 'زمان نامشخص' : 'وقت محلی') + '</small></div>';
    }
    return '<div class="match-center"><span class="match-score' + (match.status === 'live' ? ' is-live-score' : '') + '">' + scoreText(match) + '</span><small>' + (match.status === 'live' ? esc(liveMinuteLabel(match)) : (match.phase === 'AET' ? 'بعد از وقت اضافه' : (match.phase === 'PEN' ? 'ضربات پنالتی' : 'پایان'))) + '</small></div>';
  }

  function matchCardHtml(match, index) {
    var league = match.league || {};
    var venue = match.venue ? match.venue + (match.city ? '، ' + match.city : '') : (match.round || '');
    var aria = (league.shortFa || '') + ': ' + match.home.name + ' و ' + match.away.name + ' — ' + (match.status === 'live' ? 'زنده' : (match.status === 'finished' ? 'پایان یافته' : 'برنامه'));
    return '' +
      '<button type="button" class="match-card is-' + esc(match.status) + (match.postponed ? ' is-postponed' : '') + '" data-match-id="' + esc(match.id) + '" ' +
      'style="--league-color:' + esc(league.color || '#58c7ff') + ';animation-delay:' + Math.min(index, 9) * 28 + 'ms" aria-label="' + esc(aria) + ' — برای جزئیات کلیک کنید">' +
        '<div class="match-top">' +
          leagueChipHtml(match) +
          statusPillHtml(match) +
        '</div>' +
        '<div class="match-body">' +
          '<div class="team-col home">' + logoHtml(match.home, league) + '<span class="team-name">' + esc(match.home.name) + '</span></div>' +
          cardCenterHtml(match) +
          '<div class="team-col away">' + logoHtml(match.away, league) + '<span class="team-name">' + esc(match.away.name) + '</span></div>' +
        '</div>' +
        '<div class="match-foot">' +
          '<span class="foot-kickoff">' + esc(formatKickoffLong(match.kickoff)) + '</span>' +
          '<span>' + esc(venue || match.phaseLong || '') + '</span>' +
        '</div>' +
      '</button>';
  }

  function statusOrder(match) {
    if (match.status === 'live') return 0;
    if (match.status === 'upcoming' && !match.postponed) return 1;
    if (match.status === 'upcoming' && match.postponed) return 2;
    return 3;
  }

  function sortMatches(list) {
    return list.slice().sort(function (a, b) {
      var diff = statusOrder(a) - statusOrder(b);
      if (diff !== 0) return diff;
      if (a.status === 'finished') return (b.timestamp || 0) - (a.timestamp || 0);
      return (a.timestamp || 0) - (b.timestamp || 0);
    });
  }

  function inlineErrorHtml(error) {
    return '' +
      '<div class="error-panel glass standings-section-error" role="alert">' +
        '<div class="error-icon" aria-hidden="true">!</div>' +
        '<h2>' + esc(error.title || 'خطا در دریافت داده‌ها') + '</h2>' +
        '<p class="error-message">' + esc(error.message || '') + '</p>' +
        (error.hint ? '<p class="error-hint">' + esc(error.hint) + '</p>' : '') +
        '<div class="error-actions"><button class="btn btn-primary" data-action="retry" type="button">تلاش مجدد</button></div>' +
      '</div>';
  }

  function emptyStateHtml(icon, title, text) {
    return '<span class="empty-icon" aria-hidden="true">' + icon + '</span><strong>' + esc(title) + '</strong><p>' + esc(text) + '</p>';
  }

  function renderMatchesView(state) {
    var snap = state.snapshot;
    if (!snap) return;
    var isToday = ui.tab === 'today';
    var dayKey = isToday ? 'today' : 'yesterday';
    var list = snap[dayKey];
    var listError = snap[dayKey + 'Error'];
    var dateKey = snap[dayKey + 'Date'];

    if (list === null || list === undefined) {
      el.matchesMeta.innerHTML = '';
      if (listError) {
        el.matchesGrid.innerHTML = inlineErrorHtml(listError);
        el.matchesEmpty.hidden = true;
      } else {
        el.matchesGrid.innerHTML = '<div class="initial-loading"><span class="spinner"></span><span>در حال دریافت بازی‌های ' + (isToday ? 'امروز' : 'دیروز') + '…</span></div>';
        el.matchesEmpty.hidden = true;
      }
      return;
    }

    var filtered = list.filter(function (match) {
      return ui.matchLeague === 'all' || match.leagueId === ui.matchLeague;
    });
    var sorted = sortMatches(filtered);

    var liveCount = sorted.filter(function (m) { return m.status === 'live'; }).length;
    var finishedCount = sorted.filter(function (m) { return m.status === 'finished'; }).length;
    var upcomingCount = sorted.length - liveCount - finishedCount;

    var countBits = [];
    if (liveCount) countBits.push(faNum(liveCount) + ' زنده');
    if (upcomingCount) countBits.push(faNum(upcomingCount) + ' برنامه');
    if (finishedCount) countBits.push(faNum(finishedCount) + ' پایان‌یافته');
    var metaLeft = '<span>' + (dateKey ? formatDateLong(dateKey) : (isToday ? 'امروز' : 'دیروز')) + '</span>';
    var metaRight = '<span><strong>' + faNum(sorted.length) + '</strong> بازی' + (countBits.length ? ' · ' + countBits.join(' · ') : '') + ' · آخرین بروزرسانی: ' + esc(formatUpdated(state.lastUpdated)) + '</span>';
    el.matchesMeta.innerHTML = metaLeft + metaRight;

    if (!sorted.length) {
      el.matchesGrid.innerHTML = '';
      el.matchesEmpty.hidden = false;
      if (list.length && ui.matchLeague !== 'all') {
        var lg = getLeague(ui.matchLeague);
        el.matchesEmpty.innerHTML = emptyStateHtml('⚽', 'در ' + (lg ? lg.shortFa : 'لیگ انتخاب‌شده') + ' بازی‌ای برای این روز نیست', 'فیلتر «همه لیگ‌ها» را انتخاب کنید یا روز دیگری را ببینید.');
      } else if (isToday) {
        el.matchesEmpty.innerHTML = emptyStateHtml('⚽', 'بازی‌ای برای امروز ثبت نشده است', 'در پنج لیگ برتر امروز (به وقت محلی) مسابقه‌ای در API-Football وجود ندارد. اگر فصل جدید هنوز شروع نشده، مقدار SEASON را در config.js بررسی کنید.');
      } else {
        el.matchesEmpty.innerHTML = emptyStateHtml('📅', 'بازی‌ای برای دیروز ثبت نشده است', 'در پنج لیگ برتر دیروز (به وقت محلی) مسابقه‌ای در API-Football وجود ندارد.');
      }
      return;
    }

    el.matchesEmpty.hidden = true;
    el.matchesGrid.innerHTML = sorted.map(matchCardHtml).join('');
  }

  /* --------------------------------------------------------------------------
     جدول لیگ‌ها
     -------------------------------------------------------------------------- */
  function formBadgesHtml(form, teamId, leagueId, teamName, logo) {
    var formStr = Array.isArray(form) ? form.join('') : '';
    if (!formStr) return '<span style="color:var(--muted);font-size:.7rem">—</span>';
    var badges = form.map(function (ch) {
      var cls = ch === 'W' ? 'is-w' : (ch === 'D' ? 'is-d' : 'is-l');
      var title = ch === 'W' ? 'برد' : (ch === 'D' ? 'مساوی' : 'باخت');
      return '<span class="form-badge form-' + esc(ch) + ' ' + cls + '" title="' + title + '">' + esc(ch) + '</span>';
    }).join('');
    if (!teamId) return '<span class="form-cell">' + badges + '</span>';
    return '' +
      '<button type="button" class="form-wrap" data-action="open-form" data-team="' + esc(teamId) + '" data-league="' + esc(leagueId) + '" data-name="' + esc(teamName) + '" data-logo="' + esc(logo || '') + '" title="نمایش بازی‌های اخیر و فرم ' + esc(teamName) + '" aria-label="نمایش جزئیات فرم ' + esc(teamName) + '">' +
        '<span class="form-cell">' + badges + '</span>' +
        '<span class="zoom-hint" aria-hidden="true">⌕</span>' +
      '</button>';
  }

  function standingsTableHtml(league, table) {
    var rowsHtml = table.rows.map(function (row) {
      var zoneClass = row.zone && row.zone !== 'none' ? ' zone-' + row.zone : '';
      return '' +
        '<tr class="' + zoneClass.trim() + '">' +
          '<td class="col-rank">' + faNum(row.rank) + '</td>' +
          '<td class="col-team"><div class="team-cell">' + logoHtml({ name: row.teamName, logo: row.logo }, league) + '<span class="team-name">' + esc(row.teamName) + '</span></div></td>' +
          '<td>' + faNum(row.played) + '</td>' +
          '<td>' + faNum(row.won) + '</td>' +
          '<td>' + faNum(row.drawn) + '</td>' +
          '<td>' + faNum(row.lost) + '</td>' +
          '<td class="col-opt">' + faNum(row.gf) + '</td>' +
          '<td class="col-opt">' + faNum(row.ga) + '</td>' +
          '<td class="col-opt"><span dir="ltr">' + (row.gd > 0 ? '+' : '') + faNum(row.gd) + '</span></td>' +
          '<td class="col-points">' + faNum(row.points) + '</td>' +
          '<td>' + formBadgesHtml(row.form, row.teamId, league.id, row.teamName, row.logo) + '</td>' +
        '</tr>';
    }).join('');

    return '' +
      '<article class="standings-card" style="--league-color:' + esc(league.color) + '" aria-label="جدول ' + esc(league.nameFa) + '">' +
        '<div class="standings-head">' +
          '<div class="standings-title"><span class="league-mark">' + esc(league.mark) + '</span>' + esc(league.nameFa) + ' <small>' + esc(league.nameEn) + ' · فصل ' + esc(String(table.season || '')) + '</small></div>' +
          '<div class="legend" aria-label="راهنمای رنگ‌ها"><span><i class="lg-ucl"></i>لیگ قهرمانان</span><span><i class="lg-uel"></i>لیگ اروپا</span><span><i class="lg-uecl"></i>لیگ کنفرانس</span><span><i class="lg-rel"></i>سقوط</span></div>' +
        '</div>' +
        '<div class="table-scroll">' +
          '<table class="standings-table">' +
            '<thead><tr>' +
              '<th>رتبه</th><th class="col-team">تیم</th><th>بازی</th><th>برد</th><th>مساوی</th><th>باخت</th>' +
              '<th class="col-opt">زده</th><th class="col-opt">خورده</th><th class="col-opt">تفاضل</th><th>امتیاز</th><th>۵ بازی اخیر</th>' +
            '</tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
      '</article>';
  }

  function renderStandingsView(state) {
    var snap = state.snapshot;
    if (!snap) return;
    var league = getLeague(ui.standingsLeague) || LEAGUES[0];
    if (!league) {
      el.standingsGrid.innerHTML = '<div class="empty-state glass">لیگی در تنظیمات config.js تعریف نشده است.</div>';
      return;
    }
    var table = snap.standings ? snap.standings[league.id] : null;
    var error = snap.standingsErrors ? (snap.standingsErrors[league.id] || snap.standingsErrors.all) : null;

    if (table && table.rows && table.rows.length) {
      el.standingsGrid.innerHTML = standingsTableHtml(league, table);
      return;
    }
    if (error) {
      el.standingsGrid.innerHTML = inlineErrorHtml(error);
      return;
    }
    el.standingsGrid.innerHTML = '<div class="initial-loading"><span class="spinner" aria-hidden="true"></span><span>در حال دریافت جدول ' + esc(league.nameFa) + ' از API-Football…</span></div>';
  }

  /* --------------------------------------------------------------------------
     رندر اصلی
     -------------------------------------------------------------------------- */
  function detectLiveEvents(state) {
    var snap = state.snapshot;
    if (!snap || !Array.isArray(snap.today)) return;
    var current = {};
    var goalMessages = [];
    var endMessages = [];

    snap.today.forEach(function (match) {
      if (match.status !== 'live' && match.status !== 'finished') return;
      var entry = {
        status: match.status,
        home: match.score ? match.score.home : null,
        away: match.score ? match.score.away : null,
        homeName: match.home.name,
        awayName: match.away.name
      };
      current[match.id] = entry;
      if (!ui.prevLive) return;
      var prev = ui.prevLive[match.id];
      if (!prev) return;
      if (entry.status === 'live' && prev.status === 'live' && entry.home !== null && entry.away !== null && prev.home !== null && prev.away !== null) {
        if (entry.home !== prev.home || entry.away !== prev.away) {
          goalMessages.push('گل! ' + entry.homeName + ' ' + faNum(entry.home) + ' - ' + faNum(entry.away) + ' ' + entry.awayName);
        }
      } else if (entry.status === 'finished' && prev.status === 'live') {
        endMessages.push('پایان بازی: ' + entry.homeName + ' ' + faNum(entry.home) + ' - ' + faNum(entry.away) + ' ' + entry.awayName);
      }
    });

    ui.prevLive = current;

    if (goalMessages.length) {
      showToast(goalMessages[goalMessages.length - 1], 5200);
      if (FT.Audio && typeof FT.Audio.playGoal === 'function') FT.Audio.playGoal();
    } else if (endMessages.length) {
      showToast(endMessages[endMessages.length - 1], 5200);
      if (FT.Audio && typeof FT.Audio.playWhistle === 'function') FT.Audio.playWhistle();
    }
  }

  function refreshAll() {
    if (!API || typeof API.refresh !== 'function') return;
    var state = API.getState();
    if (state.loading || state.refreshing) return;
    showToast('در حال بروزرسانی داده‌ها از API-Football…', 1600);
    API.refresh();
  }

  function render(state) {
    if (!state) {
      if (API && typeof API.getState === 'function') state = API.getState();
      else state = { status: 'idle', loading: false, refreshing: false, snapshot: null, error: null, lastUpdated: null };
    }

    updateHeader(state);
    renderErrorArea(state);
    renderTabs();
    renderFilters();

    var fatal = !state.snapshot && Boolean(state.error);
    var initial = !state.snapshot && !fatal;
    el.initialLoading.hidden = !initial;
    if (initial) {
      el.matchesView.hidden = true;
      el.standingsView.hidden = true;
      el.matchesMeta.innerHTML = '';
    } else if (fatal) {
      el.matchesView.hidden = true;
      el.standingsView.hidden = true;
    } else {
      var showStandings = ui.tab === 'standings';
      el.matchesView.hidden = showStandings;
      el.standingsView.hidden = !showStandings;
      if (showStandings) renderStandingsView(state);
      else renderMatchesView(state);
    }

    if (el.footerUpdated) {
      el.footerUpdated.textContent = state.lastUpdated ? 'آخرین بروزرسانی موفق: ' + formatUpdated(state.lastUpdated) : '';
    }

    detectLiveEvents(state);
  }

  /* --------------------------------------------------------------------------
     مودال جزئیات بازی
     -------------------------------------------------------------------------- */
  var PITCH_SPOTS = [
    [0.86, 0.50], [0.78, 0.40], [0.78, 0.60], [0.70, 0.50],
    [0.90, 0.34], [0.90, 0.66], [0.66, 0.30], [0.66, 0.70],
    [0.60, 0.50], [0.72, 0.24], [0.72, 0.76], [0.82, 0.17],
    [0.82, 0.83], [0.56, 0.38], [0.56, 0.64], [0.50, 0.50],
    [0.88, 0.50], [0.64, 0.16], [0.64, 0.84], [0.74, 0.34],
    [0.74, 0.68], [0.92, 0.22], [0.92, 0.80], [0.58, 0.12]
  ];

  function statRowValue(details, key, side) {
    if (!details || !details.stats || !Array.isArray(details.stats.rows)) return 0;
    var rows = details.stats.rows;
    for (var i = 0; i < rows.length; i += 1) {
      if (rows[i].key === key) {
        var value = rows[i][side];
        return typeof value === 'number' && Number.isFinite(value) ? value : 0;
      }
    }
    return 0;
  }

  function hasStatRow(details, key) {
    if (!details || !details.stats || !Array.isArray(details.stats.rows)) return false;
    return details.stats.rows.some(function (row) { return row.key === key && (row.home !== null || row.away !== null); });
  }

  function modalScoreboardHtml(match) {
    var league = match.league || {};
    var home = match.home;
    var away = match.away;
    var centerHtml;
    if (match.status === 'upcoming') {
      centerHtml = '<div class="ms-score">' + esc(match.kickoff ? formatTime(match.kickoff) : '—') + '</div><div class="ms-kickoff">' + (match.postponed ? 'زمان بازی نامشخص است' : 'زمان شروع به وقت محلی') + '</div>';
    } else {
      centerHtml = '<div class="ms-score' + (match.status === 'live' ? ' is-live-score' : '') + '">' + scoreText(match) + '</div>' +
        '<div class="ms-kickoff">' + (match.status === 'live' ? esc(liveMinuteLabel(match)) + ' · ' + esc(match.phaseLong || 'زنده') : (match.status === 'finished' ? 'پایان یافته · ' + esc(match.phaseLong || match.phase || '') : '')) + '</div>';
    }

    var infoBits = [];
    if (match.kickoff) infoBits.push(formatKickoffLong(match.kickoff));
    if (match.venue) infoBits.push(match.venue + (match.city ? '، ' + match.city : ''));
    if (match.round) infoBits.push(match.round);
    if (match.referee) infoBits.push('داور: ' + match.referee);

    return '' +
      '<div class="modal-scoreboard" style="--league-color:' + esc(league.color || '#58c7ff') + '">' +
        '<h2 id="matchModalTitle" class="sr-only">جزئیات مسابقه ' + esc(home.name) + ' و ' + esc(away.name) + '</h2>' +
        '<div class="ms-top">' +
          '<span class="ms-league"><span class="league-mark">' + esc(league.mark || '') + '</span>' + esc(league.nameFa || league.shortFa || '') + '</span>' +
          statusPillHtml(match) +
        '</div>' +
        '<div class="ms-main">' +
          '<div class="ms-team">' + logoHtml(home, league) + '<strong>' + esc(home.name) + '</strong></div>' +
          '<div class="ms-center">' + centerHtml + '</div>' +
          '<div class="ms-team">' + logoHtml(away, league) + '<strong>' + esc(away.name) + '</strong></div>' +
        '</div>' +
        (infoBits.length ? '<div class="ms-pitch-note">' + esc(infoBits.join(' · ')) + '</div>' : '') +
      '</div>';
  }

  function statsHtml(details, match) {
    if (!details.stats.available || !details.stats.rows.length) {
      var message;
      if (match.status === 'upcoming') message = 'آمار این مسابقه پس از شروع بازی از API-Football دریافت می‌شود.';
      else message = 'API-Football برای این مسابقه آماری منتشر نکرده است.';
      return '<div class="modal-empty"><span aria-hidden="true">📊</span><span>' + esc(message) + '</span></div>';
    }
    var rows = details.stats.rows.map(function (row) {
      var homeVal = row.home;
      var awayVal = row.away;
      var h = typeof homeVal === 'number' ? homeVal : 0;
      var a = typeof awayVal === 'number' ? awayVal : 0;
      var total = h + a;
      var hp = total > 0 ? Math.round((h / total) * 100) : 50;
      var ap = 100 - hp;
      return '' +
        '<div class="stat-row">' +
          '<div class="stat-top">' +
            '<span class="stat-val home">' + (homeVal === null ? '—' : faNum(homeVal) + esc(row.unit || '')) + '</span>' +
            '<span class="stat-label">' + esc(row.label) + '</span>' +
            '<span class="stat-val away">' + (awayVal === null ? '—' : faNum(awayVal) + esc(row.unit || '')) + '</span>' +
          '</div>' +
          '<div class="stat-bars" aria-hidden="true">' +
            '<span class="bar home" style="width:' + hp + '%"></span>' +
            '<span class="bar away" style="width:' + ap + '%"></span>' +
          '</div>' +
        '</div>';
    }).join('');
    return '<div class="stats-header"><span>' + esc(match.home.name) + '</span><span>' + esc(match.away.name) + '</span></div>' + rows;
  }

  function eventKindKey(event) {
    return event.kind || 'other';
  }

  function eventKindLabel(event) {
    switch (eventKindKey(event)) {
      case 'goal': return 'گل';
      case 'goal_void': return 'گل مردود';
      case 'yellow': return 'کارت زرد';
      case 'red': return 'کارت قرمز';
      case 'sub': return 'تعویض';
      case 'var': return 'VAR';
      default: return event.rawType || 'رویداد';
    }
  }

  function eventCardHtml(event) {
    var kind = eventKindKey(event);
    var kindTag = '<span class="tl-kind ' + esc(kind) + '">' + esc(eventKindLabel(event)) + '</span>';
    var player = event.player ? esc(event.player) : '';
    var lines = [];

    if (kind === 'goal' || kind === 'goal_void') {
      var scoreChip = event.scoreAfter ? '<span class="tl-score">' + faNum(event.scoreAfter[0]) + ' - ' + faNum(event.scoreAfter[1]) + '</span>' : '';
      lines.push('<strong>' + kindTag + player + scoreChip + '</strong>');
      var subBits = [];
      if (event.assist) subBits.push('پاس گل: ' + event.assist);
      if (/own goal/i.test(event.rawDetail || '')) subBits.push('گل به خودی');
      if (/penalty/i.test(event.rawDetail || '')) subBits.push('ضربه پنالتی');
      if (event.comments) subBits.push(event.comments);
      if (subBits.length) lines.push('<small>' + esc(subBits.join(' · ')) + '</small>');
    } else if (kind === 'sub') {
      lines.push('<strong>' + kindTag + (player || 'تعویض') + '</strong>');
      if (event.assist) lines.push('<small>خروج: ' + esc(event.assist) + '</small>');
    } else if (kind === 'yellow' || kind === 'red') {
      lines.push('<strong>' + kindTag + player + '</strong>');
      if (event.rawDetail) lines.push('<small>' + esc(event.rawDetail) + '</small>');
    } else {
      lines.push('<strong>' + kindTag + player + '</strong>');
      var detailBits = [];
      if (event.rawDetail && event.rawDetail !== event.rawType) detailBits.push(event.rawDetail);
      if (event.comments) detailBits.push(event.comments);
      if (detailBits.length) lines.push('<small>' + esc(detailBits.join(' · ')) + '</small>');
    }

    var teamName = event.teamName ? '<small>' + esc(event.teamName) + '</small>' : '';
    return '<div class="tl-card">' + lines.join('') + teamName + '</div>';
  }

  function timelineHtml(details, match) {
    var events = details.events || [];
    if (!events.length) {
      var msg;
      if (match.status === 'upcoming') msg = 'این مسابقه هنوز شروع نشده است؛ رویدادها پس از شروع بازی نمایش داده می‌شوند.';
      else msg = 'API-Football رویدادی برای این مسابقه ثبت نکرده است.';
      return '<div class="modal-empty"><span aria-hidden="true">🕒</span><span>' + esc(msg) + '</span></div>';
    }
    var items = events.map(function (event) {
      var side = event.side || 'none';
      var minuteText = faNum(event.minute) + (event.extra ? '+' + faNum(event.extra) : '') + "'";
      return '<div class="timeline-item side-' + esc(side) + '">' +
        '<span class="tl-minute">' + minuteText + '</span>' +
        eventCardHtml(event) +
      '</div>';
    }).join('');
    return '<div class="timeline">' + items + '</div>';
  }

  function pitchMarkersFor(side, count, color, filter, selected) {
    var markers = [];
    var limit = Math.min(count, PITCH_SPOTS.length);
    if (filter !== 'both' && filter !== side) return markers;
    for (var i = 0; i < limit; i += 1) {
      var spot = PITCH_SPOTS[i];
      var x = side === 'home' ? 320 + spot[0] * 285 : 320 - spot[0] * 285;
      var y = 20 + spot[1] * 360;
      var isSelected = Boolean(selected && selected.side === side && selected.index === i);
      markers.push({ side: side, index: i, x: x, y: y, color: color, selected: isSelected });
    }
    return markers;
  }

  function pitchSvgHtml(markers, match) {
    var lines = '' +
      '<rect x="20" y="20" width="600" height="360" rx="4" fill="url(#pitchGrad)" stroke="#e8f5ee" stroke-opacity="0.6" stroke-width="2"/>' +
      '<rect x="117" y="20" width="43" height="360" fill="#ffffff" opacity="0.035"/>' +
      '<rect x="203" y="20" width="43" height="360" fill="#ffffff" opacity="0.035"/>' +
      '<rect x="289" y="20" width="43" height="360" fill="#ffffff" opacity="0.035"/>' +
      '<rect x="375" y="20" width="43" height="360" fill="#ffffff" opacity="0.035"/>' +
      '<rect x="461" y="20" width="43" height="360" fill="#ffffff" opacity="0.035"/>' +
      '<line x1="320" y1="20" x2="320" y2="380" stroke="#e8f5ee" stroke-opacity="0.55" stroke-width="2"/>' +
      '<circle cx="320" cy="200" r="52" fill="none" stroke="#e8f5ee" stroke-opacity="0.55" stroke-width="2"/>' +
      '<circle cx="320" cy="200" r="3" fill="#e8f5ee" fill-opacity="0.7"/>' +
      '<rect x="20" y="95" width="95" height="210" fill="none" stroke="#e8f5ee" stroke-opacity="0.55" stroke-width="2"/>' +
      '<rect x="20" y="148" width="38" height="104" fill="none" stroke="#e8f5ee" stroke-opacity="0.55" stroke-width="2"/>' +
      '<rect x="8" y="170" width="12" height="60" fill="none" stroke="#e8f5ee" stroke-opacity="0.7" stroke-width="2"/>' +
      '<rect x="525" y="95" width="95" height="210" fill="none" stroke="#e8f5ee" stroke-opacity="0.55" stroke-width="2"/>' +
      '<rect x="582" y="148" width="38" height="104" fill="none" stroke="#e8f5ee" stroke-opacity="0.55" stroke-width="2"/>' +
      '<rect x="620" y="170" width="12" height="60" fill="none" stroke="#e8f5ee" stroke-opacity="0.7" stroke-width="2"/>' +
      '<circle cx="118" cy="200" r="2.5" fill="#e8f5ee" fill-opacity="0.7"/>' +
      '<circle cx="522" cy="200" r="2.5" fill="#e8f5ee" fill-opacity="0.7"/>';

    var markerNodes = markers.map(function (marker) {
      var teamName = marker.side === 'home' ? match.home.name : match.away.name;
      return '<g class="pitch-marker" data-action="pitch-marker" data-side="' + marker.side + '" data-index="' + marker.index + '" tabindex="0" role="button" aria-label="شماره ' + (marker.index + 1) + ' برای ' + esc(teamName) + '">' +
        '<circle class="marker-dot" cx="' + marker.x.toFixed(1) + '" cy="' + marker.y.toFixed(1) + '" r="' + (marker.selected ? 12.5 : 11) + '" fill="' + marker.color + '" stroke="' + (marker.selected ? '#ffffff' : 'rgba(6,16,31,0.85)') + '" stroke-width="' + (marker.selected ? 3 : 1.5) + '"/>' +
        '<text x="' + marker.x.toFixed(1) + '" y="' + (marker.y + 4).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="800" fill="#06101f" font-family="Segoe UI, Tahoma, sans-serif" style="pointer-events:none">' + faNum(marker.index + 1) + '</text>' +
      '</g>';
    }).join('');

    return '' +
      '<svg viewBox="0 0 640 400" role="img" aria-label="زمین فوتبال شماتیک — موقعیت دقیق شوت‌ها در API-Football موجود نیست">' +
        '<defs><linearGradient id="pitchGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f4a39"/><stop offset="1" stop-color="#0a2f27"/></linearGradient></defs>' +
        lines +
        '<text x="48" y="392" font-size="11" fill="#cfe8dd" opacity="0.75" font-family="Segoe UI, Tahoma, sans-serif">' + esc(match.home.name) + '</text>' +
        '<text x="592" y="392" font-size="11" fill="#cfe8dd" opacity="0.75" text-anchor="end" font-family="Segoe UI, Tahoma, sans-serif">' + esc(match.away.name) + '</text>' +
        markerNodes +
      '</svg>';
  }

  function pitchHtml(details, match) {
    var hasShots = hasStatRow(details, 'shots');
    var hasCorners = hasStatRow(details, 'corners');
    var hs = statRowValue(details, 'shots', 'home');
    var as = statRowValue(details, 'shots', 'away');
    var hc = statRowValue(details, 'corners', 'home');
    var ac = statRowValue(details, 'corners', 'away');
    var sotH = statRowValue(details, 'shotsOnTarget', 'home');
    var sotA = statRowValue(details, 'shotsOnTarget', 'away');

    if (match.status === 'upcoming') {
      return '<div class="modal-empty"><span aria-hidden="true">🏟️</span><span>مسابقه هنوز شروع نشده است؛ زمین و شوت‌ها پس از شروع بازی بر اساس آمار واقعی نمایش داده می‌شوند.</span></div>';
    }
    if ((!hasShots && !hasCorners) || (hs + as + hc + ac === 0)) {
      return '<div class="modal-empty"><span aria-hidden="true">🏟️</span><span>API-Football آماری از شوت یا کرنر این مسابقه منتشر نکرده است؛ بنابراین زمین قابل ترسیم نیست.</span></div>';
    }

    var mode = modal.pitchMode;
    if (mode === 'shots' && hs + as === 0 && hc + ac > 0 && hasCorners) mode = 'corners';
    if (mode === 'corners' && hc + ac === 0 && hs + as > 0 && hasShots) mode = 'shots';
    modal.pitchMode = mode;

    var homeCount = mode === 'shots' ? hs : hc;
    var awayCount = mode === 'shots' ? as : ac;
    var homeColor = (match.home && match.league && match.league.color) ? match.league.color : '#58c7ff';
    var awayColor = '#ff9f43';
    var filter = modal.pitchFilter;
    if (filter !== 'both' && filter !== 'home' && filter !== 'away') filter = 'both';

    var markers = pitchMarkersFor('home', homeCount, '#58c7ff', filter, modal.pitchSelected)
      .concat(pitchMarkersFor('away', awayCount, '#ff9f43', filter, modal.pitchSelected));

    var modeLabel = mode === 'shots' ? 'شوت (کل)' : 'کرنر';
    var filterLabels = { both: 'هر دو', home: 'میزبان', away: 'میهمان' };
    var filterButtons = ['both', 'home', 'away'].map(function (key) {
      return '<button type="button" data-action="pitch-filter" data-value="' + key + '" class="' + (filter === key ? 'is-active' : '') + '">' + filterLabels[key] + '</button>';
    }).join('');

    var selectedText = 'روی شماره‌ها بزنید تا جزئیات نمایش داده شود؛ چیدمان شماتیک است.';
    if (modal.pitchSelected) {
      var sel = modal.pitchSelected;
      var selSide = sel.side === 'home' ? 'میزبان' : 'میهمان';
      var selTeam = sel.side === 'home' ? match.home.name : match.away.name;
      if ((sel.side === 'home' && filter === 'away') || (sel.side === 'away' && filter === 'home')) {
        modal.pitchSelected = null;
      } else {
        selectedText = 'شماره ' + faNum(sel.index + 1) + ' · ' + selSide + ' (' + selTeam + ') · ' + modeLabel + ' — موقعیت دقیق در API-Football موجود نیست و چیدمان شماتیک است.';
      }
    }

    var summaryBits = [];
    if (hasShots) summaryBits.push('شوت در چارچوب: میزبان ' + faNum(sotH) + ' · میهمان ' + faNum(sotA));
    if (hasShots) summaryBits.push('کل شوت‌ها: میزبان ' + faNum(hs) + ' · میهمان ' + faNum(as));
    if (hasCorners) summaryBits.push('کرنرها: میزبان ' + faNum(hc) + ' · میهمان ' + faNum(ac));

    return '' +
      '<div class="pitch-wrap">' +
        '<div class="pitch-subtabs" role="tablist" aria-label="نوع داده زمین">' +
          '<button type="button" class="pitch-subtab' + (mode === 'shots' ? ' is-active' : '') + '" data-action="pitch-mode" data-mode="shots" role="tab" aria-selected="' + (mode === 'shots' ? 'true' : 'false') + '"' + (hasShots ? '' : ' disabled') + '>شوت (کل)<span class="count-chip">' + faNum(hs + as) + '</span></button>' +
          '<button type="button" class="pitch-subtab' + (mode === 'corners' ? ' is-active' : '') + '" data-action="pitch-mode" data-mode="corners" role="tab" aria-selected="' + (mode === 'corners' ? 'true' : 'false') + '"' + (hasCorners ? '' : ' disabled') + '>کرنر<span class="count-chip">' + faNum(hc + ac) + '</span></button>' +
        '</div>' +
        '<div class="pitch-toolbar">' +
          '<span>' + esc(summaryBits.join(' · ')) + '</span>' +
          '<div class="side-toggle" role="group" aria-label="فیلتر تیم روی زمین">' + filterButtons + '</div>' +
        '</div>' +
        '<div class="pitch-legend">' +
          '<span><i style="background:#58c7ff"></i>' + esc(match.home.name) + ' — ' + faNum(homeCount) + ' ' + (mode === 'shots' ? 'شوت' : 'کرنر') + '</span>' +
          '<span><i style="background:#ff9f43"></i>' + esc(match.away.name) + ' — ' + faNum(awayCount) + ' ' + (mode === 'shots' ? 'شوت' : 'کرنر') + '</span>' +
        '</div>' +
        '<div class="pitch-stage">' +
          (markers.length ? pitchSvgHtml(markers, match) : '<div class="modal-empty" style="padding:34px 12px">برای تیم انتخاب‌شده ' + (mode === 'shots' ? 'شوتی' : 'کرنری') + ' ثبت نشده است.</div>') +
        '</div>' +
        '<div class="pitch-selected" id="pitchSelected" aria-live="polite">' + esc(selectedText) + '</div>' +
        '<p class="pitch-caption">API-Football موقعیت مکانی هر شوت یا کرنر را ارائه نمی‌دهد؛ پرچم‌های شماره‌دار صرفاً بازنمایی شماتیک از <strong>تعداد واقعی</strong> شوت‌ها/کرنرهای هر تیم هستند (حداکثر ' + faNum(PITCH_SPOTS.length) + ' مورد در هر سمت).</p>' +
      '</div>';
  }

  function matchBodyHtml() {
    var match = modal.match;
    if (!match) return '';
    if (modal.loading && !modal.details) {
      return '<div class="modal-loading"><span class="spinner" aria-hidden="true"></span><span>در حال دریافت آمار و رویدادها از API-Football…</span></div>';
    }
    if (modal.error && !modal.details) {
      var err = modal.error;
      return '<div class="modal-error"><p><strong>' + esc(err.title || 'خطا در دریافت جزئیات') + '</strong></p><p>' + esc(err.message || '') + '</p>' +
        '<button class="btn btn-primary btn-small" type="button" data-action="modal-retry">تلاش مجدد</button></div>';
    }
    var details = modal.details;
    if (!details) {
      return '<div class="modal-loading"><span class="spinner" aria-hidden="true"></span><span>در حال بارگذاری…</span></div>';
    }
    var body = '';
    if (modal.tab === 'stats') body = statsHtml(details, match);
    else if (modal.tab === 'timeline') body = timelineHtml(details, match);
    else body = pitchHtml(details, match);
    return body + (modal.error ? '<div class="modal-error" style="margin-top:10px"><p>' + esc(modal.error.message || 'بروزرسانی جزئیات ناموفق بود.') + '</p></div>' : '');
  }

  function renderMatchModalBody() {
    var bodyEl = document.getElementById('matchModalBody');
    if (bodyEl) bodyEl.innerHTML = matchBodyHtml();
  }

  function renderMatchModal() {
    if (!modal.open || !modal.match) return;
    var match = modal.match;
    var tabs = [
      { id: 'stats', label: 'آمار' },
      { id: 'timeline', label: 'رویدادها' },
      { id: 'pitch', label: 'زمین و شوت‌ها' }
    ];
    var tabsHtml = tabs.map(function (tab) {
      var active = modal.tab === tab.id;
      return '<button type="button" class="modal-tab' + (active ? ' is-active' : '') + '" role="tab" aria-selected="' + (active ? 'true' : 'false') + '" data-action="match-tab" data-tab="' + tab.id + '">' + tab.label + '</button>';
    }).join('');

    el.matchModalContent.innerHTML = modalScoreboardHtml(match) +
      '<div class="modal-tabs" role="tablist" aria-label="بخش‌های جزئیات مسابقه">' + tabsHtml + '</div>' +
      '<div class="modal-body" id="matchModalBody" role="tabpanel">' + matchBodyHtml() + '</div>';
  }

  function defaultModalTab(details) {
    if (details && details.stats && details.stats.available) return 'stats';
    if (details && details.events && details.events.length) return 'timeline';
    return 'stats';
  }

  function applyDetails(details) {
    modal.details = details;
    modal.error = null;
    modal.loading = false;
    var baseDay = modal.match ? modal.match.day : null;
    if (details.fixture) {
      details.fixture.day = baseDay;
      modal.match = details.fixture;
      modal.match.day = baseDay;
    }
    modal.tab = defaultModalTab(details);
    var hs = statRowValue(details, 'shots', 'home');
    var as = statRowValue(details, 'shots', 'away');
    var hc = statRowValue(details, 'corners', 'home');
    var ac = statRowValue(details, 'corners', 'away');
    modal.pitchMode = (hs + as > 0 || hc + ac === 0) ? 'shots' : 'corners';
    modal.pitchFilter = 'both';
    modal.pitchSelected = null;
    renderMatchModal();
  }

  function loadMatchDetails(force) {
    if (!modal.open || !modal.match || !API) return;
    var match = modal.match;
    var seq = modal.seq + 1;
    modal.seq = seq;
    modal.loading = true;
    modal.error = null;
    if (force) modal.details = null;
    renderMatchModal();

    API.getMatchDetails(match, { force: Boolean(force) }).then(function (details) {
      if (seq !== modal.seq || !modal.open) return;
      applyDetails(details);
    }).catch(function (err) {
      if (seq !== modal.seq || !modal.open) return;
      modal.loading = false;
      modal.error = (API && typeof API.toPublicError === 'function') ? API.toPublicError(err) : { title: 'خطا در دریافت جزئیات بازی', message: String((err && err.message) || err) };
      console.error('[FT.App] دریافت جزئیات بازی ناموفق بود:', err);
      renderMatchModal();
    });
  }

  function findMatch(id) {
    if (!API) return null;
    var state = API.getState();
    var snap = state && state.snapshot;
    if (!snap) return null;
    var lists = [snap.today, snap.yesterday];
    for (var i = 0; i < lists.length; i += 1) {
      var list = lists[i];
      if (!Array.isArray(list)) continue;
      for (var j = 0; j < list.length; j += 1) {
        if (String(list[j].id) === String(id)) return list[j];
      }
    }
    return null;
  }

  function openMatchModal(match) {
    if (!match) return;
    ui.lastFocus = document.activeElement;
    modal.open = true;
    modal.match = match;
    modal.details = null;
    modal.error = null;
    modal.loading = true;
    modal.tab = 'stats';
    modal.pitchMode = 'shots';
    modal.pitchFilter = 'both';
    modal.pitchSelected = null;
    modal.seq += 1;
    el.matchModal.hidden = false;
    document.body.classList.add('modal-open');
    renderMatchModal();
    var dialog = el.matchModal.querySelector('.modal-dialog');
    if (dialog) dialog.focus();

    if (match.status === 'live' && FT.Audio && typeof FT.Audio.playClassical === 'function') {
      var info = FT.Audio.playClassical();
      if (info && info.title) showToast('♪ ' + info.title + (info.composer ? ' — ' + info.composer : ''), 3600);
    }

    loadMatchDetails(false);
  }

  function closeMatchModal() {
    if (!modal.open) return;
    modal.open = false;
    modal.seq += 1;
    el.matchModal.hidden = true;
    if (formModal.open === false) document.body.classList.remove('modal-open');
    if (ui.lastFocus && typeof ui.lastFocus.focus === 'function') {
      try { ui.lastFocus.focus(); } catch (err) { /* ignore */ }
    }
  }

  /* --------------------------------------------------------------------------
     مودال فرم تیم
     -------------------------------------------------------------------------- */
  function renderFormModal() {
    if (!formModal.open) return;
    var head = '' +
      '<div class="form-modal-head">' +
        logoHtml({ name: formModal.teamName, logo: formModal.teamLogo }, getLeague(formModal.leagueId) || { color: '#58c7ff' }) +
        '<div><h3 id="formModalTitle">فرم ' + esc(formModal.teamName) + '</h3>' +
        '<small>' + esc((getLeague(formModal.leagueId) || {}).nameFa || 'لیگ') + ' · بازی‌های اخیر انجام‌شده</small></div>' +
      '</div>';

    var body = '';
    if (formModal.loading && !formModal.data) {
      body = '<div class="modal-loading"><span class="spinner" aria-hidden="true"></span><span>در حال دریافت بازی‌های اخیر از API-Football…</span></div>';
    } else if (formModal.error && !formModal.data) {
      var err = formModal.error;
      body = '<div class="modal-error"><p><strong>' + esc(err.title || 'خطا در دریافت فرم تیم') + '</strong></p><p>' + esc(err.message || '') + '</p>' +
        '<button class="btn btn-primary btn-small" type="button" data-action="form-retry">تلاش مجدد</button></div>';
    } else if (formModal.data) {
      var matches = formModal.data.matches || [];
      if (!matches.length) {
        body = '<div class="modal-empty"><span aria-hidden="true">📋</span><span>API-Football بازی انجام‌شده‌ای برای این تیم در لیگ انتخاب‌شده برنگرداند.</span></div>';
      } else {
        var wins = 0;
        var draws = 0;
        var losses = 0;
        matches.forEach(function (m) {
          if (m.result === 'W') wins += 1;
          else if (m.result === 'D') draws += 1;
          else losses += 1;
        });
        var summaryBadges = matches.map(function (m) {
          return '<span class="form-badge form-' + esc(m.result) + '" title="' + (m.result === 'W' ? 'برد' : (m.result === 'D' ? 'مساوی' : 'باخت')) + '">' + esc(m.result) + '</span>';
        }).join('');
        var listHtml = matches.map(function (m) {
          var resTitle = m.result === 'W' ? 'برد' : (m.result === 'D' ? 'مساوی' : 'باخت');
          var meta = [formatKickoffLong(m.kickoff)];
          if (m.league && m.league.shortFa) meta.push(m.league.shortFa);
          if (m.round) meta.push(m.round);
          return '' +
            '<div class="form-match">' +
              '<span class="res form-' + esc(m.result) + '" title="' + resTitle + '">' + esc(m.result) + '</span>' +
              '<div class="fm-info">' +
                '<div class="fm-opponent">' + (m.isHome ? 'میزبانی مقابل ' : 'میهمانی مقابل ') + esc(m.opponent ? m.opponent.name : '—') + '</div>' +
                '<div class="fm-meta">' + meta.map(function (bit) { return '<span>' + esc(bit) + '</span>'; }).join('') + '</div>' +
              '</div>' +
              '<span class="fm-score">' + faNum(m.scoreFor) + ' - ' + faNum(m.scoreAgainst) + '</span>' +
            '</div>';
        }).join('');
        body = '' +
          '<div class="form-summary" aria-label="خلاصه فرم: ' + faNum(wins) + ' برد، ' + faNum(draws) + ' مساوی، ' + faNum(losses) + ' باخت">' + summaryBadges + '</div>' +
          '<p class="form-modal-note" style="margin:0 0 10px">' + faNum(wins) + ' برد · ' + faNum(draws) + ' مساوی · ' + faNum(losses) + ' باخت از ' + faNum(matches.length) + ' بازی اخیر (نتایج از دید ' + esc(formModal.teamName) + ')</p>' +
          '<div class="form-match-list">' + listHtml + '</div>' +
          (matches.length < 5 ? '<p class="form-modal-note">API-Football در این لیگ فقط ' + faNum(matches.length) + ' بازی اخیر را برگرداند.</p>' : '') +
          (formModal.error ? '<div class="modal-error" style="margin-top:10px"><p>' + esc(formModal.error.message || '') + '</p></div>' : '') +
          '<p class="form-modal-note">همه نتایج از بازی‌های واقعی برگشتی API-Football محاسبه شده‌اند.</p>';
      }
    }
    el.formModalContent.innerHTML = head + body;
  }

  function loadFormMatches(force) {
    if (!formModal.open || !formModal.teamId || !API) return;
    var seq = formModal.seq + 1;
    formModal.seq = seq;
    formModal.loading = true;
    formModal.error = null;
    if (force) formModal.data = null;
    renderFormModal();

    API.getTeamMatches(formModal.teamId, formModal.leagueId || null, { force: Boolean(force) }).then(function (data) {
      if (seq !== formModal.seq || !formModal.open) return;
      formModal.data = data;
      formModal.loading = false;
      formModal.error = null;
      renderFormModal();
    }).catch(function (err) {
      if (seq !== formModal.seq || !formModal.open) return;
      formModal.loading = false;
      formModal.error = (API && typeof API.toPublicError === 'function') ? API.toPublicError(err) : { title: 'خطا در دریافت فرم تیم', message: String((err && err.message) || err) };
      console.error('[FT.App] دریافت بازی‌های اخیر تیم ناموفق بود:', err);
      renderFormModal();
    });
  }

  function openFormModal(options) {
    ui.lastFocus = document.activeElement;
    formModal.open = true;
    formModal.teamId = Number(options.team);
    formModal.teamName = options.name || 'تیم';
    formModal.teamLogo = options.logo || '';
    formModal.leagueId = options.league || null;
    formModal.data = null;
    formModal.error = null;
    formModal.loading = true;
    formModal.seq += 1;
    el.formModal.hidden = false;
    document.body.classList.add('modal-open');
    renderFormModal();
    var dialog = el.formModal.querySelector('.modal-dialog');
    if (dialog) dialog.focus();
    loadFormMatches(false);
  }

  function closeFormModal() {
    if (!formModal.open) return;
    formModal.open = false;
    formModal.seq += 1;
    el.formModal.hidden = true;
    if (!modal.open) document.body.classList.remove('modal-open');
    if (ui.lastFocus && typeof ui.lastFocus.focus === 'function') {
      try { ui.lastFocus.focus(); } catch (err) { /* ignore */ }
    }
  }

  /* --------------------------------------------------------------------------
     رویدادها
     -------------------------------------------------------------------------- */
  function bindEvents() {
    el.tabs.forEach(function (tabBtn) {
      tabBtn.addEventListener('click', function () {
        var next = tabBtn.getAttribute('data-tab');
        if (!next || next === ui.tab) return;
        ui.tab = next;
        render();
      });
    });

    if (el.leagueFilters) {
      el.leagueFilters.addEventListener('click', function (event) {
        var btn = event.target.closest('.league-pill');
        if (!btn) return;
        var leagueId = btn.getAttribute('data-league');
        if (ui.tab === 'standings') {
          if (!leagueId || leagueId === 'all') return;
          ui.standingsLeague = leagueId;
        } else {
          ui.matchLeague = leagueId || 'all';
        }
        render();
      });
    }

    if (el.refreshBtn) el.refreshBtn.addEventListener('click', refreshAll);
    if (el.partialRetryBtn) el.partialRetryBtn.addEventListener('click', refreshAll);
    if (el.errorRetryBtn) el.errorRetryBtn.addEventListener('click', refreshAll);

    if (el.errorConsoleBtn) {
      el.errorConsoleBtn.addEventListener('click', function () {
        ui.detailsOpen = !ui.detailsOpen;
        el.errorDetails.hidden = !ui.detailsOpen;
        el.errorConsoleBtn.textContent = ui.detailsOpen ? 'بستن جزئیات فنی' : 'نمایش جزئیات فنی';
      });
    }

    if (el.matchesGrid) {
      el.matchesGrid.addEventListener('click', function (event) {
        var retryBtn = event.target.closest('[data-action="retry"]');
        if (retryBtn) {
          refreshAll();
          return;
        }
        var card = event.target.closest('.match-card');
        if (!card) return;
        var id = card.getAttribute('data-match-id');
        var match = findMatch(id);
        if (match) openMatchModal(match);
      });
    }

    if (el.standingsGrid) {
      el.standingsGrid.addEventListener('click', function (event) {
        var retryBtn = event.target.closest('[data-action="retry"]');
        if (retryBtn) {
          refreshAll();
          return;
        }
        var formBtn = event.target.closest('[data-action="open-form"]');
        if (!formBtn) return;
        openFormModal({
          team: formBtn.getAttribute('data-team'),
          name: formBtn.getAttribute('data-name'),
          logo: formBtn.getAttribute('data-logo'),
          league: formBtn.getAttribute('data-league')
        });
      });
    }

    if (el.matchModal) {
      el.matchModal.addEventListener('click', function (event) {
        if (event.target.closest('[data-close="match"]')) {
          closeMatchModal();
          return;
        }
        var actionEl = event.target.closest('[data-action]');
        if (!actionEl) return;
        var action = actionEl.getAttribute('data-action');
        if (action === 'match-tab') {
          modal.tab = actionEl.getAttribute('data-tab') || 'stats';
          modal.pitchSelected = null;
          renderMatchModal();
        } else if (action === 'modal-retry') {
          loadMatchDetails(true);
        } else if (action === 'pitch-mode') {
          var nextMode = actionEl.getAttribute('data-mode');
          if (nextMode === modal.pitchMode) return;
          modal.pitchMode = nextMode;
          modal.pitchSelected = null;
          renderMatchModalBody();
        } else if (action === 'pitch-filter') {
          modal.pitchFilter = actionEl.getAttribute('data-value') || 'both';
          modal.pitchSelected = null;
          renderMatchModalBody();
        } else if (action === 'pitch-marker') {
          var side = actionEl.getAttribute('data-side');
          var index = Number(actionEl.getAttribute('data-index'));
          if ((side !== 'home' && side !== 'away') || !Number.isFinite(index)) return;
          if (modal.pitchSelected && modal.pitchSelected.side === side && modal.pitchSelected.index === index) {
            modal.pitchSelected = null;
          } else {
            modal.pitchSelected = { side: side, index: index };
          }
          renderMatchModalBody();
          var again = el.matchModal.querySelector('.pitch-marker[data-side="' + side + '"][data-index="' + index + '"]');
          if (again && typeof again.focus === 'function') {
            try { again.focus(); } catch (err) { /* ignore */ }
          }
        }
      });

      el.matchModal.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        var marker = event.target.closest ? event.target.closest('.pitch-marker') : null;
        if (!marker) return;
        event.preventDefault();
        marker.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    }

    if (el.formModal) {
      el.formModal.addEventListener('click', function (event) {
        if (event.target.closest('[data-close="form"]')) {
          closeFormModal();
          return;
        }
        var retryBtn = event.target.closest('[data-action="form-retry"]');
        if (retryBtn) loadFormMatches(true);
      });
    }

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (formModal.open) closeFormModal();
      else if (modal.open) closeMatchModal();
    });
  }

  /* --------------------------------------------------------------------------
     راه‌اندازی
     -------------------------------------------------------------------------- */
  function boot() {
    cacheElements();
    bindEvents();

    if (!API || typeof API.init !== 'function') {
      var missingError = {
        __public: true,
        title: 'فایل api.js بارگذاری نشد',
        message: 'لایه داده (api.js) در دسترس نیست.',
        hint: 'مطمئن شوید api.js در کنار index.html قرار دارد و بدون خطای نحوی بارگذاری شده است. Console مرورگر (F12) را بررسی کنید.',
        code: 'API_SCRIPT_MISSING',
        status: null,
        url: null,
        at: new Date().toISOString(),
        details: null,
        rawBody: null,
        partial: false
      };
      console.error('[FT.App] FT.API در دسترس نیست؛ بررسی کنید api.js بدون خطا بارگذاری شده باشد.');
      render({ status: 'error', loading: false, refreshing: false, snapshot: null, error: missingError, lastUpdated: null });
      return;
    }

    render();
    API.init({ onUpdate: render });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  FT.App = {
    refresh: refreshAll,
    getUiState: function () { return { tab: ui.tab, matchLeague: ui.matchLeague, standingsLeague: ui.standingsLeague }; }
  };
})(window);
