/* ==========================================================================
   api.js — لایه داده زنده «فوتبال اروپا»
   --------------------------------------------------------------------------
   • تنها منبع داده: Cloudflare Worker تنظیم‌شده در config.js → WORKER_URL
   • هیچ داده جایگزین یا محلی وجود ندارد؛ اگر Worker یا RapidAPI
     خطا بدهد، خطای واقعی با جزئیات کامل در console.error ثبت و به رابط کاربری
     برگردانده می‌شود تا با دکمه «تلاش مجدد» نمایش داده شود.
   • خروجی‌های عمومی:
       FT.API.init({ onUpdate })        → شروع Bootstrap و اتصال شنونده تغییرات
       FT.API.refresh()                 → بروزرسانی دستی همه داده‌ها
       FT.API.getMatchDetails(match)    → آمار و رویدادهای یک مسابقه
       FT.API.getTeamMatches(team, lg)  → ۵ بازی اخیر یک تیم برای مودال فرم
       FT.API.getState()                → وضعیت جاری برای رندر
   ========================================================================== */
(function (global) {
  'use strict';

  var FT = global.FT = global.FT || {};
  var CONFIG = FT.CONFIG || global.FOOTBALL_CONFIG || {};
  var LEAGUES = Array.isArray(CONFIG.LEAGUES) ? CONFIG.LEAGUES.slice() : [];

  var SEASON = clampInt(CONFIG.SEASON, 2000, 2100, new Date().getFullYear());
  var FORM_LENGTH = clampInt(CONFIG.FORM_LENGTH, 1, 10, 5);
  var REQUEST_TIMEOUT_MS = clampInt(CONFIG.REQUEST_TIMEOUT_MS, 3000, 120000, 20000);
  var REFRESH_MS = clampInt(CONFIG.REFRESH_MS, 5000, 3600000, 30000);
  var IDLE_REFRESH_MS = clampInt(CONFIG.IDLE_REFRESH_MS, 10000, 3600000, 120000);
  var STANDINGS_REFRESH_MS = clampInt(CONFIG.STANDINGS_REFRESH_MS, 10000, 86400000, 300000);
  var MAX_EVENTS = clampInt(CONFIG.MAX_EVENTS_RENDER, 10, 500, 80);
  var DETAIL_LIVE_TTL_MS = 15000;
  var DETAIL_FINISHED_TTL_MS = 10 * 60 * 1000;
  var TEAM_LAST_TTL_MS = 5 * 60 * 1000;

  var LIVE_PHASES = ['1H', 'HT', '2H', 'ET', 'BT', 'P', 'LIVE', 'INT'];
  var FINISHED_PHASES = ['FT', 'AET', 'PEN', 'AWD', 'WO'];
  var POSTPONED_PHASES = ['PST', 'CANC', 'ABD', 'TBD', 'SUSP'];

  var STAT_DEFS = [
    { key: 'possession', label: 'مالکیت توپ', unit: '%', aliases: ['Ball Possession', 'Possession'] },
    { key: 'shots', label: 'شوت', unit: '', aliases: ['Total Shots', 'Shots total', 'Shots'] },
    { key: 'shotsOnTarget', label: 'شوت در چارچوب', unit: '', aliases: ['Shots on Goal', 'Shots on target', 'Shots on Target'] },
    { key: 'corners', label: 'کرنر', unit: '', aliases: ['Corner Kicks', 'Corners'] },
    { key: 'fouls', label: 'خطا', unit: '', aliases: ['Fouls'] },
    { key: 'yellowCards', label: 'کارت زرد', unit: '', aliases: ['Yellow Cards'] },
    { key: 'redCards', label: 'کارت قرمز', unit: '', aliases: ['Red Cards'] },
    { key: 'saves', label: 'سیو دروازه‌بان', unit: '', aliases: ['Goalkeeper Saves', 'Saves'] },
    { key: 'passes', label: 'پاس صحیح', unit: '', aliases: ['Passes accurate'] },
    { key: 'passesPct', label: 'دقت پاس', unit: '%', aliases: ['Passes %'] }
  ];

  /* متن‌های خطای کاربرپسند بر اساس کد خطا */
  var ERROR_TEXT = {
    CONFIG_MISSING: {
      title: 'آدرس Worker تنظیم نشده است',
      message: 'آدرس Cloudflare Worker در config.js معتبر نیست.',
      hint: 'در فایل config.js مقدار WORKER_URL را با آدرس کامل Worker خود جایگزین کنید (مثلاً https://hamidfootball.dh1847837.workers.dev).'
    },
    NETWORK: {
      title: 'اتصال به Worker برقرار نشد',
      message: 'درخواست به Cloudflare Worker ارسال نشد.',
      hint: 'اینترنت دستگاه، صحت آدرس WORKER_URL و منتشر بودن Worker را بررسی کنید. اگر در ایران هستید، دسترسی به دامنه workers.dev ممکن است نیاز به DNS یا ابزار مناسب داشته باشد.'
    },
    OFFLINE: {
      title: 'اینترنت قطع است',
      message: 'دستگاه به اینترنت متصل نیست.',
      hint: 'اتصال اینترنت را برقرار کنید؛ صفحه پس از وصل شدن دوباره تلاش می‌کند.'
    },
    TIMEOUT: {
      title: 'پاسخ Worker دیر رسید',
      message: 'زمان انتظار برای پاسخ Worker به پایان رسید.',
      hint: 'دوباره «تلاش مجدد» را بزنید؛ اگر تکرار شد، وضعیت Worker را در داشبورد Cloudflare بررسی کنید.'
    },
    WORKER_ROUTE_NOT_FOUND: {
      title: 'Worker یا مسیر API پیدا نشد (404)',
      message: 'پاسخ 404 از آدرس Worker دریافت شد.',
      hint: 'مطمئن شوید آخرین نسخه worker.js روی Cloudflare منتشر شده و در config.js آدرس درست (بدون /api در انتها) وارد شده است.'
    },
    WORKER_UNREACHABLE: {
      title: 'Cloudflare Worker در دسترس نیست',
      message: 'Cloudflare نتوانست Worker را اجرا کند.',
      hint: 'در داشبورد Cloudflare وضعیت Worker و لاگ‌ها (Logs) را بررسی کنید.'
    },
    WORKER_INTERNAL_ERROR: {
      title: 'خطای داخلی Worker',
      message: 'Worker در پردازش درخواست به خطای داخلی خورد.',
      hint: 'لاگ‌های Worker را در داشبورد Cloudflare بررسی کنید و دوباره تلاش کنید.'
    },
    RAPIDAPI_KEY_MISSING: {
      title: 'کلید RapidAPI روی Worker تنظیم نشده است',
      message: 'متغیر RAPIDAPI_KEY در Cloudflare Worker وجود ندارد.',
      hint: 'در داشبورد Cloudflare → Workers & Pages → Worker شما → Settings → Variables and Secrets یک Secret با نام دقیق RAPIDAPI_KEY بسازید و Worker را دوباره Deploy کنید.'
    },
    RAPIDAPI_AUTH: {
      title: 'خطای احراز هویت RapidAPI',
      message: 'کلید RapidAPI نامعتبر است یا اشتراک API-Football فعال نیست.',
      hint: 'کلید را از RapidAPI (صفحه API-Football → Endpoints → x-rapidapi-key) بردارید، اشتراک را فعال کنید و Secret با نام RAPIDAPI_KEY را به‌روز کنید.'
    },
    RAPIDAPI_RATE_LIMIT: {
      title: 'سهمیه RapidAPI تمام شد',
      message: 'به محدودیت درخواست یا سهمیه روزانه RapidAPI رسیده‌اید.',
      hint: 'تا ریست شدن سهمیه روزانه صبر کنید یا پلن RapidAPI را ارتقا دهید.'
    },
    UPSTREAM_SEASON: {
      title: 'دسترسی به فصل انتخاب‌شده ممکن نیست',
      message: 'پلن فعلی RapidAPI به فصل درخواستی دسترسی ندارد.',
      hint: 'مقدار SEASON را در config.js تغییر دهید (مثلاً 2025)؛ پلن‌های رایگان معمولاً فقط به فصل‌های گذشته دسترسی دارند.'
    },
    UPSTREAM_UNREACHABLE: {
      title: 'اتصال Worker به RapidAPI برقرار نشد',
      message: 'RapidAPI از سمت Worker پاسخ نداد.',
      hint: 'چند لحظه بعد دوباره تلاش کنید.'
    },
    UPSTREAM_HTTP_ERROR: {
      title: 'خطای سرویس RapidAPI',
      message: 'RapidAPI پاسخ ناموفق برگرداند.',
      hint: 'پاسخ کامل در Console مرورگر ثبت شده است؛ چند لحظه بعد دوباره تلاش کنید.'
    },
    UPSTREAM_INVALID_JSON: {
      title: 'پاسخ نامعتبر از RapidAPI',
      message: 'پاسخ RapidAPI JSON معتبر نبود.',
      hint: 'وضعیت سرویس API-Football را بررسی کنید و دوباره تلاش کنید.'
    },
    UPSTREAM_INVALID_SHAPE: {
      title: 'ساختار پاسخ API-Football غیرمنتظره بود',
      message: 'پاسخ API-Football با قالب مورد انتظار هم‌خوانی نداشت.',
      hint: 'Worker را با آخرین نسخه worker.js دوباره Deploy کنید.'
    },
    UPSTREAM_API_ERROR: {
      title: 'خطای API-Football',
      message: 'API-Football خطا برگرداند.',
      hint: 'جزئیات خطا در Console مرورگر ثبت شده است؛ دوباره تلاش کنید.'
    },
    FIXTURE_NOT_FOUND: {
      title: 'مسابقه پیدا نشد',
      message: 'API-Football این مسابقه را برنگرداند.',
      hint: 'صفحه را بروزرسانی کنید؛ شاید شناسه مسابقه تغییر کرده باشد.'
    },
    STANDINGS_EMPTY: {
      title: 'جدول لیگ دریافت نشد',
      message: 'API-Football برای این لیگ جدولی برنگرداند.',
      hint: 'دوباره تلاش کنید؛ اگر تکرار شد، فصل (SEASON) و دسترسی پلن RapidAPI را بررسی کنید.'
    },
    INVALID_MATCH: {
      title: 'شناسه مسابقه نامعتبر است',
      message: 'برای دریافت جزئیات، شناسه معتبر مسابقه لازم است.'
    },
    UNKNOWN: {
      title: 'خطای نامشخص',
      message: 'خطای پیش‌بینی‌نشده‌ای رخ داد.',
      hint: 'Console مرورگر (F12) را برای جزئیات کامل بررسی کنید.'
    }
  };

  /* --------------------------------------------------------------------------
     وضعیت و حافظه‌های موقت
     -------------------------------------------------------------------------- */
  var state = {
    status: 'idle',          // idle | booting | ready | error
    loading: false,
    refreshing: false,
    snapshot: null,          // { today, yesterday, standings, section errors, updatedAt }
    error: null,             // آخرین خطای سراسری (برای بنر یا صفحه خطا)
    lastUpdated: null,       // میلی‌ثانیه
    consecutiveFailures: 0
  };

  var onUpdate = null;
  var initialized = false;
  var pollTimer = null;
  var lastStandingsAt = 0;
  var detailCache = new Map();
  var teamLastCache = new Map();

  /* --------------------------------------------------------------------------
     ابزارهای کوچک
     -------------------------------------------------------------------------- */
  function clampInt(value, min, max, fallback) {
    var num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    num = Math.floor(num);
    if (num < min) return min;
    if (num > max) return max;
    return num;
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function localDateKey(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function localTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch (err) {
      return 'UTC';
    }
  }

  function leagueById(id) {
    for (var i = 0; i < LEAGUES.length; i += 1) {
      if (LEAGUES[i].id === id) return LEAGUES[i];
    }
    return null;
  }

  function leagueByApiId(apiId) {
    var num = Number(apiId);
    for (var i = 0; i < LEAGUES.length; i += 1) {
      if (Number(LEAGUES[i].apiId) === num) return LEAGUES[i];
    }
    return null;
  }

  function makeError(code, message, extra) {
    var err = new Error(message || code || 'FT_API_ERROR');
    err.name = 'FtApiError';
    err.code = code || 'UNKNOWN';
    if (extra && typeof extra === 'object') {
      Object.keys(extra).forEach(function (key) {
        if (key !== 'code' && key !== 'message') err[key] = extra[key];
      });
    }
    return err;
  }

  function toPublicError(err) {
    if (err && err.__public === true) return err;
    var code = (err && err.code) || 'UNKNOWN';
    var meta = ERROR_TEXT[code] || ERROR_TEXT.UNKNOWN;
    var title = meta.title;
    var status = (err && err.status) || null;
    if ((!ERROR_TEXT[code]) && status) title = 'خطای Worker (HTTP ' + status + ')';
    return {
      __public: true,
      title: title,
      message: (err && err.message) ? String(err.message) : meta.message,
      hint: meta.hint || '',
      code: code,
      status: status,
      details: (err && err.details) || null,
      url: (err && err.url) || null,
      rawBody: (err && err.rawBody) ? String(err.rawBody).slice(0, 400) : null,
      at: new Date().toISOString(),
      partial: false
    };
  }

  function mapPublicErrors(errorsObj) {
    var out = {};
    Object.keys(errorsObj || {}).forEach(function (key) {
      out[key] = toPublicError(errorsObj[key]);
    });
    return out;
  }

  function getWorkerUrl() {
    var raw = String((CONFIG && CONFIG.WORKER_URL) || '').trim().replace(/\/+$/, '');
    if (!raw || !/^https?:\/\/[^\s]+$/i.test(raw)) {
      throw makeError('CONFIG_MISSING', 'آدرس WORKER_URL در config.js خالی یا نامعتبر است.');
    }
    return raw;
  }

  /* --------------------------------------------------------------------------
     درخواست به Worker (تنها دروازه شبکه)
     -------------------------------------------------------------------------- */
  async function fetchWorker(path, params) {
    var workerUrl = getWorkerUrl();
    var url = new URL(workerUrl + path);
    if (params) {
      Object.keys(params).forEach(function (name) {
        var value = params[name];
        if (value !== null && value !== undefined && value !== '') url.searchParams.set(name, String(value));
      });
    }
    var target = url.toString();
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timedOut = false;
    var timer = null;
    if (controller) {
      timer = setTimeout(function () {
        timedOut = true;
        try { controller.abort(); } catch (abortErr) { /* ignore */ }
      }, REQUEST_TIMEOUT_MS);
    }

    var response = null;
    var text = '';
    try {
      try {
        response = await fetch(target, {
          method: 'GET',
          mode: 'cors',
          cache: 'no-store',
          headers: { 'Accept': 'application/json' },
          signal: controller ? controller.signal : undefined
        });
      } catch (networkErr) {
        var offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
        var netCode = timedOut ? 'TIMEOUT' : (offline ? 'OFFLINE' : 'NETWORK');
        var netMessage = timedOut
          ? 'زمان انتظار برای پاسخ Worker به پایان رسید.'
          : (offline ? 'دستگاه به اینترنت متصل نیست.' : 'اتصال به Cloudflare Worker برقرار نشد.');
        var wrapped = makeError(netCode, netMessage, { url: target, cause: networkErr });
        console.error('[FT.API] خطای شبکه در تماس با ' + target + ':', networkErr);
        throw wrapped;
      }
      try {
        text = await response.text();
      } catch (readErr) {
        var readError = makeError('NETWORK', 'خواندن پاسخ Worker ناموفق بود.', { url: target, status: response.status, cause: readErr });
        console.error('[FT.API] خطای خواندن پاسخ ' + target + ':', readErr);
        throw readError;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }

    var body = null;
    var parsed = false;
    if (text) {
      try {
        body = JSON.parse(text);
        parsed = true;
      } catch (parseErr) {
        parsed = false;
      }
    }

    var bodyFailed = parsed && body && body.ok === false;
    if (!response.ok || bodyFailed) {
      var info = (parsed && body && body.error && typeof body.error === 'object') ? body.error : {};
      var code = info.code || null;
      var message = info.message || '';
      if (!parsed) {
        if (response.status === 404) {
          code = 'WORKER_ROUTE_NOT_FOUND';
          message = 'آدرس Worker یا مسیر درخواستی پیدا نشد (HTTP 404).';
        } else if (response.status === 522 || response.status === 523 || response.status === 530) {
          code = 'WORKER_UNREACHABLE';
          message = 'Cloudflare نتوانست Worker را اجرا کند (HTTP ' + response.status + ').';
        } else {
          code = 'HTTP_' + response.status;
          message = 'Worker پاسخ غیر JSON با کد وضعیت ' + response.status + ' برگرداند.';
        }
      }
      if (!code) code = 'HTTP_' + response.status;
      if (!message) message = 'خطای Worker (HTTP ' + response.status + ')';
      var apiError = makeError(code, message, {
        status: response.status,
        url: target,
        details: info.details !== undefined ? info.details : null,
        rawBody: parsed ? null : String(text || '').slice(0, 400)
      });
      console.error('[FT.API] پاسخ خطا از Worker:', {
        url: target,
        httpStatus: response.status,
        code: apiError.code,
        message: apiError.message,
        details: apiError.details,
        rawBody: apiError.rawBody
      });
      throw apiError;
    }

    if (!parsed || !body || typeof body !== 'object') {
      var invalid = makeError('UPSTREAM_INVALID_JSON', 'پاسخ Worker JSON معتبر نبود.', { url: target, status: response.status, rawBody: String(text || '').slice(0, 400) });
      console.error('[FT.API] پاسخ نامعتبر از Worker برای ' + target + ':', {
        httpStatus: response.status,
        rawBody: invalid.rawBody
      });
      throw invalid;
    }
    return body;
  }

  async function checkHealth() {
    var health = await fetchWorker('/health', null);
    if (health && health.configured === false) {
      var missing = makeError('RAPIDAPI_KEY_MISSING', 'کلید RAPIDAPI_KEY روی Cloudflare Worker تنظیم نشده است.', { url: getWorkerUrl() + '/health', details: health });
      console.error('[FT.API] Worker reports that RAPIDAPI_KEY is not configured:', health);
      throw missing;
    }
    return health;
  }

  /* --------------------------------------------------------------------------
     نرمال‌سازی مسابقات
     -------------------------------------------------------------------------- */
  function classifyPhase(short) {
    var code = String(short || '').toUpperCase();
    if (LIVE_PHASES.indexOf(code) !== -1) return 'live';
    if (FINISHED_PHASES.indexOf(code) !== -1) return 'finished';
    return 'upcoming';
  }

  function teamInfo(rawTeam) {
    if (!rawTeam || rawTeam.id === null || rawTeam.id === undefined) return null;
    return {
      id: Number(rawTeam.id),
      name: String(rawTeam.name || ''),
      logo: rawTeam.logo || null,
      winner: rawTeam.winner === true
    };
  }

  function normalizeFixture(raw, day) {
    if (!raw || !raw.fixture || !raw.teams || !raw.teams.home || !raw.teams.away || !raw.league) return null;
    var league = leagueByApiId(raw.league.id);
    if (!league) return null;
    var home = teamInfo(raw.teams.home);
    var away = teamInfo(raw.teams.away);
    if (!home || !away) return null;

    var statusShort = String((raw.fixture.status && raw.fixture.status.short) || 'NS').toUpperCase();
    var status = classifyPhase(statusShort);
    var homeGoals = raw.goals ? raw.goals.home : null;
    var awayGoals = raw.goals ? raw.goals.away : null;
    var hasScore = typeof homeGoals === 'number' && typeof awayGoals === 'number';
    var kickoff = raw.fixture.date || null;
    var timestamp = Number(raw.fixture.timestamp) || (kickoff ? Math.floor(Date.parse(kickoff) / 1000) : 0);
    var elapsedRaw = raw.fixture.status ? raw.fixture.status.elapsed : null;
    var elapsed = (elapsedRaw === null || elapsedRaw === undefined) ? null : Number(elapsedRaw);

    return {
      id: raw.fixture.id,
      day: day || null,
      leagueId: league.id,
      league: league,
      kickoff: kickoff,
      timestamp: timestamp,
      status: status,
      phase: statusShort,
      phaseLong: (raw.fixture.status && raw.fixture.status.long) || statusShort,
      elapsed: Number.isFinite(elapsed) ? elapsed : null,
      postponed: POSTPONED_PHASES.indexOf(statusShort) !== -1,
      score: (hasScore && status !== 'upcoming') ? { home: homeGoals, away: awayGoals } : null,
      home: home,
      away: away,
      venue: (raw.fixture.venue && raw.fixture.venue.name) || null,
      city: (raw.fixture.venue && raw.fixture.venue.city) || null,
      round: raw.league.round || null,
      referee: raw.fixture.referee || null
    };
  }

  /* --------------------------------------------------------------------------
     نرمال‌سازی جدول
     -------------------------------------------------------------------------- */
  function zoneForRank(rank, total) {
    if (!rank || !total) return 'none';
    if (rank <= 4) return 'ucl';
    if (rank === 5) return 'uel';
    if (rank === 6) return 'uecl';
    if (rank > total - 3) return 'relegation';
    return 'none';
  }

  function normalizeStandings(league, response) {
    var entry = (Array.isArray(response) && response.length) ? response[0] : null;
    if (!entry || !entry.league || !Array.isArray(entry.league.standings) || !entry.league.standings.length) {
      throw makeError('STANDINGS_EMPTY', 'جدول لیگ ' + league.nameFa + ' از API-Football دریافت نشد.', { leagueId: league.id });
    }
    var groups = entry.league.standings.filter(function (group) { return Array.isArray(group) && group.length > 0; });
    var rawRows = groups.length ? groups[0] : [];
    if (!rawRows.length) {
      throw makeError('STANDINGS_EMPTY', 'جدول لیگ ' + league.nameFa + ' خالی بود.', { leagueId: league.id });
    }
    var total = rawRows.length;
    var rows = rawRows.map(function (row) {
      var all = row.all || {};
      var goals = all.goals || {};
      var formString = String(row.form || '').toUpperCase().replace(/[^WDL]/g, '');
      var rank = Number(row.rank) || 0;
      return {
        rank: rank,
        teamId: row.team ? Number(row.team.id) : null,
        teamName: (row.team && row.team.name) || '',
        logo: (row.team && row.team.logo) || null,
        played: Number(all.played) || 0,
        won: Number(all.win) || 0,
        drawn: Number(all.draw) || 0,
        lost: Number(all.lose) || 0,
        gf: Number(goals.for) || 0,
        ga: Number(goals.against) || 0,
        gd: (row.goalsDiff === null || row.goalsDiff === undefined) ? ((Number(goals.for) || 0) - (Number(goals.against) || 0)) : Number(row.goalsDiff),
        points: Number(row.points) || 0,
        formString: formString,
        form: formString.slice(0, FORM_LENGTH).split(''),
        zone: zoneForRank(rank, total),
        description: row.description || null
      };
    });
    return {
      leagueId: league.id,
      league: league,
      apiLeagueName: entry.league.name || league.nameEn,
      apiLeagueLogo: entry.league.logo || null,
      apiLeagueFlag: entry.league.flag || null,
      season: entry.league.season || SEASON,
      updatedAt: new Date().toISOString(),
      rows: rows
    };
  }

  /* --------------------------------------------------------------------------
     نرمال‌سازی رویدادها و آمار
     -------------------------------------------------------------------------- */
  function eventKind(type, detail) {
    var t = String(type || '').toLowerCase();
    var d = String(detail || '').toLowerCase();
    if (t === 'goal') {
      if (/missed|cancelled|disallowed/.test(d)) return 'goal_void';
      return 'goal';
    }
    if (t === 'card') return /second yellow|red/.test(d) ? 'red' : 'yellow';
    if (t === 'subst') return 'sub';
    if (t === 'var') return 'var';
    return 'other';
  }

  function normalizeEvents(rawEvents, fixture) {
    var out = [];
    (rawEvents || []).forEach(function (raw, index) {
      if (!raw || typeof raw !== 'object') return;
      var time = raw.time || {};
      var minute = Number(time.elapsed);
      if (!Number.isFinite(minute)) minute = 0;
      var extraRaw = (time.extra === null || time.extra === undefined) ? null : Number(time.extra);
      var extra = Number.isFinite(extraRaw) ? extraRaw : null;
      var teamId = raw.team ? raw.team.id : null;
      var side = null;
      if (fixture && teamId !== null && teamId !== undefined) {
        if (Number(teamId) === fixture.home.id) side = 'home';
        else if (Number(teamId) === fixture.away.id) side = 'away';
      }
      out.push({
        order: index,
        minute: minute,
        extra: extra,
        kind: eventKind(raw.type, raw.detail),
        rawType: raw.type || '',
        rawDetail: raw.detail || '',
        side: side,
        teamId: teamId,
        teamName: (raw.team && raw.team.name) || '',
        player: (raw.player && raw.player.name) || null,
        assist: (raw.assist && raw.assist.name) || null,
        comments: raw.comments || null,
        scoreAfter: null
      });
    });

    out.sort(function (a, b) {
      return (a.minute - b.minute) || ((a.extra || 0) - (b.extra || 0)) || (a.order - b.order);
    });

    /* امتیاز جاری فقط از روی گل‌های واقعی همان رویدادها ساخته می‌شود */
    if (fixture) {
      var homeGoals = 0;
      var awayGoals = 0;
      out.forEach(function (ev) {
        if (ev.kind !== 'goal') return;
        var ownGoal = /own goal/i.test(ev.rawDetail);
        var scoringSide = ownGoal ? (ev.side === 'home' ? 'away' : (ev.side === 'away' ? 'home' : null)) : ev.side;
        if (scoringSide === 'home') homeGoals += 1;
        else if (scoringSide === 'away') awayGoals += 1;
        else return;
        ev.scoreAfter = [homeGoals, awayGoals];
      });
    }

    return out.slice(0, MAX_EVENTS);
  }

  function statNumber(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    var text = String(value).replace('%', '').trim();
    if (!text) return null;
    var num = Number(text);
    return Number.isFinite(num) ? num : null;
  }

  function normalizeStats(rawStats, fixture) {
    if (!Array.isArray(rawStats) || !rawStats.length || !fixture) return { available: false, rows: [] };

    var homeEntry = null;
    var awayEntry = null;
    rawStats.forEach(function (entry) {
      if (!entry || !entry.team) return;
      if (Number(entry.team.id) === fixture.home.id) homeEntry = entry;
      else if (Number(entry.team.id) === fixture.away.id) awayEntry = entry;
    });
    if (!homeEntry && !awayEntry) {
      homeEntry = rawStats[0] || null;
      awayEntry = rawStats[1] || null;
    }
    if (!homeEntry && !awayEntry) return { available: false, rows: [] };

    function toMap(entry) {
      var map = {};
      if (!entry || !Array.isArray(entry.statistics)) return map;
      entry.statistics.forEach(function (item) {
        if (!item || !item.type) return;
        map[String(item.type).trim().toLowerCase()] = item.value;
      });
      return map;
    }

    var homeMap = toMap(homeEntry);
    var awayMap = toMap(awayEntry);
    var rows = [];
    STAT_DEFS.forEach(function (def) {
      var homeValue = null;
      var awayValue = null;
      for (var i = 0; i < def.aliases.length; i += 1) {
        var key = def.aliases[i].toLowerCase();
        if (homeValue === null && Object.prototype.hasOwnProperty.call(homeMap, key)) homeValue = statNumber(homeMap[key]);
        if (awayValue === null && Object.prototype.hasOwnProperty.call(awayMap, key)) awayValue = statNumber(awayMap[key]);
      }
      if (homeValue === null && awayValue === null) return;
      rows.push({ key: def.key, label: def.label, unit: def.unit || '', home: homeValue, away: awayValue });
    });

    return { available: rows.length > 0, rows: rows };
  }

  function normalizeDetails(body) {
    var rawFixture = (body && body.fixture) ? body.fixture : null;
    var fixture = rawFixture ? normalizeFixture(rawFixture, null) : null;
    if (!fixture) throw makeError('FIXTURE_NOT_FOUND', 'اطلاعات این مسابقه از API-Football دریافت نشد.');
    var events = normalizeEvents((body && Array.isArray(body.events)) ? body.events : [], fixture);
    var stats = normalizeStats((body && Array.isArray(body.statistics)) ? body.statistics : [], fixture);
    return {
      fixture: fixture,
      events: events,
      stats: stats,
      fetchedAt: Date.now()
    };
  }

  /* --------------------------------------------------------------------------
     دریافت داده‌های اصلی از Worker
     -------------------------------------------------------------------------- */
  async function fetchDay(day) {
    var now = new Date();
    var offset = day === 'yesterday' ? 1 : 0;
    var target = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    var date = localDateKey(target);
    var body = await fetchWorker('/api/fixtures', {
      date: date,
      leagues: LEAGUES.map(function (league) { return league.apiId; }).join(','),
      season: SEASON,
      timezone: localTimeZone()
    });
    var list = Array.isArray(body.response) ? body.response : [];
    var matches = [];
    list.forEach(function (raw) {
      var match = normalizeFixture(raw, day);
      if (match) matches.push(match);
    });
    return { date: date, matches: matches };
  }

  async function fetchStandingsAll() {
    var settled = await Promise.allSettled(LEAGUES.map(async function (league) {
      var body = await fetchWorker('/api/standings', { league: league.apiId, season: SEASON });
      return normalizeStandings(league, body.response);
    }));
    var tables = {};
    var errors = {};
    settled.forEach(function (result, index) {
      var league = LEAGUES[index];
      if (result.status === 'fulfilled') {
        tables[league.id] = result.value;
      } else {
        errors[league.id] = result.reason;
        console.error('[FT.API] دریافت جدول لیگ ' + league.nameFa + ' (' + league.id + ') ناموفق بود:', result.reason);
      }
    });
    return { tables: tables, errors: errors };
  }

  /* --------------------------------------------------------------------------
     Bootstrap / Refresh / Polling
     -------------------------------------------------------------------------- */
  function emit() {
    if (typeof onUpdate !== 'function') return;
    try {
      onUpdate(getState());
    } catch (uiError) {
      console.error('[FT.API] خطا در شنونده تغییرات (onUpdate):', uiError);
    }
  }

  async function bootstrap() {
    if (state.loading || state.refreshing) return;
    state.loading = true;
    state.error = null;
    if (!state.snapshot) state.status = 'booting';
    emit();

    var fatalError = null;
    try {
      await checkHealth();

      var results = await Promise.allSettled([fetchDay('today'), fetchDay('yesterday'), fetchStandingsAll()]);
      var todayResult = results[0];
      var yesterdayResult = results[1];
      var standingsResult = results[2];

      var tables = standingsResult.status === 'fulfilled' ? standingsResult.value.tables : {};
      var standingsErrors = standingsResult.status === 'fulfilled'
        ? mapPublicErrors(standingsResult.value.errors)
        : { all: toPublicError(standingsResult.reason) };

      var anyData = todayResult.status === 'fulfilled' || yesterdayResult.status === 'fulfilled' || Object.keys(tables).length > 0;
      if (!anyData) {
        var firstReason = (todayResult.status === 'rejected' && todayResult.reason)
          || (yesterdayResult.status === 'rejected' && yesterdayResult.reason)
          || (standingsResult.status === 'rejected' && standingsResult.reason)
          || makeError('UNKNOWN', 'هیچ داده‌ای از Worker دریافت نشد.');
        throw firstReason;
      }

      state.snapshot = {
        today: todayResult.status === 'fulfilled' ? todayResult.value.matches : null,
        todayDate: todayResult.status === 'fulfilled' ? todayResult.value.date : null,
        todayError: todayResult.status === 'rejected' ? toPublicError(todayResult.reason) : null,
        yesterday: yesterdayResult.status === 'fulfilled' ? yesterdayResult.value.matches : null,
        yesterdayDate: yesterdayResult.status === 'fulfilled' ? yesterdayResult.value.date : null,
        yesterdayError: yesterdayResult.status === 'rejected' ? toPublicError(yesterdayResult.reason) : null,
        standings: tables,
        standingsErrors: standingsErrors,
        updatedAt: new Date().toISOString()
      };
      state.status = 'ready';
      state.lastUpdated = Date.now();
      state.consecutiveFailures = 0;
      lastStandingsAt = Date.now();

      var partialError = null;
      if (todayResult.status === 'rejected') partialError = todayResult.reason;
      else if (yesterdayResult.status === 'rejected') partialError = yesterdayResult.reason;
      else {
        var failedLeagueIds = Object.keys(standingsErrors);
        if (failedLeagueIds.length) partialError = standingsErrors[failedLeagueIds[0]];
      }

      if (partialError) {
        state.error = Object.assign({}, toPublicError(partialError), { partial: true });
        console.error('[FT.API] Bootstrap with partial failures:', {
          today: todayResult.status,
          yesterday: yesterdayResult.status,
          standings: standingsResult.status,
          standingsErrors: standingsErrors
        });
      } else {
        state.error = null;
      }
    } catch (err) {
      fatalError = err;
      state.error = toPublicError(err);
      if (!state.snapshot) state.status = 'error';
      console.error('[FT.API] راه‌اندازی اولیه ناموفق بود:', err);
      console.error('[FT.API] جزئیات خطا برای نمایش:', state.error);
    } finally {
      state.loading = false;
      if (fatalError && !state.snapshot) state.status = 'error';
      emit();
      if (state.snapshot) scheduleNextPoll();
    }
  }

  async function refresh() {
    if (state.loading || state.refreshing) return;
    if (!state.snapshot) {
      await bootstrap();
      return;
    }
    state.refreshing = true;
    emit();

    var firstError = null;
    var anyOk = false;
    try {
      var results = await Promise.allSettled([fetchDay('today'), fetchDay('yesterday'), fetchStandingsAll()]);
      var todayResult = results[0];
      var yesterdayResult = results[1];
      var standingsResult = results[2];
      var prev = state.snapshot;

      var next = {
        today: prev.today,
        todayDate: prev.todayDate,
        todayError: prev.todayError,
        yesterday: prev.yesterday,
        yesterdayDate: prev.yesterdayDate,
        yesterdayError: prev.yesterdayError,
        standings: Object.assign({}, prev.standings),
        standingsErrors: prev.standingsErrors,
        updatedAt: prev.updatedAt
      };

      if (todayResult.status === 'fulfilled') {
        next.today = todayResult.value.matches;
        next.todayDate = todayResult.value.date;
        next.todayError = null;
        anyOk = true;
      } else {
        next.todayError = toPublicError(todayResult.reason);
        if (!firstError) firstError = todayResult.reason;
      }

      if (yesterdayResult.status === 'fulfilled') {
        next.yesterday = yesterdayResult.value.matches;
        next.yesterdayDate = yesterdayResult.value.date;
        next.yesterdayError = null;
        anyOk = true;
      } else {
        next.yesterdayError = toPublicError(yesterdayResult.reason);
        if (!firstError) firstError = yesterdayResult.reason;
      }

      if (standingsResult.status === 'fulfilled') {
        next.standings = Object.assign({}, prev.standings, standingsResult.value.tables);
        next.standingsErrors = mapPublicErrors(standingsResult.value.errors);
        lastStandingsAt = Date.now();
        if (Object.keys(standingsResult.value.tables).length) anyOk = true;
        var failedLeagueIds = Object.keys(standingsResult.value.errors);
        if (failedLeagueIds.length && !firstError) firstError = standingsResult.value.errors[failedLeagueIds[0]];
      } else {
        next.standingsErrors = { all: toPublicError(standingsResult.reason) };
        if (!firstError) firstError = standingsResult.reason;
      }

      if (anyOk) {
        next.updatedAt = new Date().toISOString();
        state.snapshot = next;
        state.lastUpdated = Date.now();
        state.status = 'ready';
      }

      if (firstError) {
        state.error = Object.assign({}, toPublicError(firstError), { partial: anyOk });
        state.consecutiveFailures = anyOk ? 0 : state.consecutiveFailures + 1;
        console.error('[FT.API] بروزرسانی با خطا مواجه شد:', firstError, {
          anyOk: anyOk,
          consecutiveFailures: state.consecutiveFailures,
          error: state.error
        });
      } else {
        state.error = null;
        state.consecutiveFailures = 0;
      }
    } catch (err) {
      state.consecutiveFailures += 1;
      state.error = toPublicError(err);
      console.error('[FT.API] بروزرسانی دستی/کامل شکست خورد:', err);
    } finally {
      state.refreshing = false;
      emit();
      scheduleNextPoll();
    }
  }

  async function pollTick() {
    pollTimer = null;
    if (state.loading || state.refreshing || !state.snapshot) {
      if (state.snapshot) scheduleNextPoll();
      return;
    }
    state.refreshing = true;
    emit();

    var firstError = null;
    var anyOk = false;
    try {
      var prev = state.snapshot;
      var next = Object.assign({}, prev, {
        standings: Object.assign({}, prev.standings),
        standingsErrors: prev.standingsErrors
      });

      try {
        var today = await fetchDay('today');
        next.today = today.matches;
        next.todayDate = today.date;
        next.todayError = null;
        anyOk = true;
      } catch (todayError) {
        next.todayError = toPublicError(todayError);
        firstError = todayError;
      }

      if (Date.now() - lastStandingsAt >= STANDINGS_REFRESH_MS) {
        var standings = await fetchStandingsAll();
        next.standings = Object.assign({}, prev.standings, standings.tables);
        next.standingsErrors = mapPublicErrors(standings.errors);
        lastStandingsAt = Date.now();
        if (Object.keys(standings.tables).length) anyOk = true;
        var failedIds = Object.keys(standings.errors);
        if (failedIds.length && !firstError) firstError = standings.errors[failedIds[0]];
      }

      if (anyOk) {
        next.updatedAt = new Date().toISOString();
        state.snapshot = next;
        state.lastUpdated = Date.now();
        state.status = 'ready';
      } else {
        state.consecutiveFailures += 1;
      }

      if (firstError) {
        state.error = Object.assign({}, toPublicError(firstError), { partial: anyOk });
        console.error('[FT.API] خطای بروزرسانی خودکار (تعداد خطاهای پشت‌سرهم: ' + state.consecutiveFailures + '):', firstError);
      } else {
        state.error = null;
        state.consecutiveFailures = 0;
      }
    } catch (err) {
      state.consecutiveFailures += 1;
      state.error = toPublicError(err);
      console.error('[FT.API] Polling شکست خورد:', err);
    } finally {
      state.refreshing = false;
      emit();
      scheduleNextPoll();
    }
  }

  function scheduleNextPoll() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!state.snapshot) return;
    var snapshot = state.snapshot;
    var hasLive = Array.isArray(snapshot.today) && snapshot.today.some(function (match) { return match.status === 'live'; });
    var base = hasLive ? REFRESH_MS : IDLE_REFRESH_MS;
    var failures = state.consecutiveFailures || 0;
    var delay = failures > 0 ? Math.min(base * Math.pow(2, Math.min(failures, 3)), 10 * 60 * 1000) : base;
    pollTimer = setTimeout(function () { pollTick(); }, delay);
  }

  /* --------------------------------------------------------------------------
     جزئیات مسابقه (آمار + رویدادها) — فقط با کلیک کاربر
     -------------------------------------------------------------------------- */
  async function getMatchDetails(match, options) {
    var opts = options || {};
    if (!match || match.id === null || match.id === undefined) {
      throw makeError('INVALID_MATCH', 'شناسه بازی برای دریافت جزئیات موجود نیست.');
    }
    var id = match.id;
    var status = match.status || 'finished';
    var ttl = status === 'live' ? DETAIL_LIVE_TTL_MS : (status === 'finished' ? DETAIL_FINISHED_TTL_MS : 60 * 1000);
    var cached = detailCache.get(id);
    if (!opts.force && cached && cached.snapshotStatus === status && (Date.now() - cached.ts) < ttl) {
      return cached.data;
    }

    var body;
    try {
      body = await fetchWorker('/api/fixture-details', { id: id });
    } catch (err) {
      console.error('[FT.API] دریافت جزئیات مسابقه ' + id + ' ناموفق بود:', err);
      throw err;
    }

    var data = normalizeDetails(body);
    detailCache.set(id, { data: data, ts: Date.now(), snapshotStatus: status });
    return data;
  }

  /* --------------------------------------------------------------------------
     ۵ بازی اخیر یک تیم (برای مودال فرم جدول)
     -------------------------------------------------------------------------- */
  async function getTeamMatches(teamId, league, options) {
    var opts = options || {};
    var tid = Number(teamId);
    if (!Number.isFinite(tid) || tid <= 0) {
      throw makeError('INVALID_MATCH', 'شناسه تیم برای دریافت بازی‌های اخیر موجود نیست.');
    }
    var lg = null;
    if (league && typeof league === 'object' && league.id) lg = league;
    else if (typeof league === 'string') lg = leagueById(league);
    else lg = leagueByApiId(league);

    var cacheKey = tid + ':' + (lg ? lg.id : 'all');
    var cached = teamLastCache.get(cacheKey);
    if (!opts.force && cached && (Date.now() - cached.ts) < TEAM_LAST_TTL_MS) return cached.data;

    var body;
    try {
      body = await fetchWorker('/api/team-last', {
        team: tid,
        league: lg ? lg.apiId : '',
        season: SEASON,
        last: Math.max(FORM_LENGTH, 5)
      });
    } catch (err) {
      console.error('[FT.API] دریافت بازی‌های اخیر تیم ' + tid + ' ناموفق بود:', err);
      throw err;
    }

    var finished = [];
    (Array.isArray(body.response) ? body.response : []).forEach(function (raw) {
      var match = normalizeFixture(raw, null);
      if (match && match.status === 'finished' && match.score) finished.push(match);
    });
    finished.sort(function (a, b) { return b.timestamp - a.timestamp; });

    var matches = finished.slice(0, FORM_LENGTH).map(function (match) {
      var isHome = match.home.id === tid;
      var opponent = isHome ? match.away : match.home;
      var scoreFor = isHome ? match.score.home : match.score.away;
      var scoreAgainst = isHome ? match.score.away : match.score.home;
      var result = scoreFor > scoreAgainst ? 'W' : (scoreFor === scoreAgainst ? 'D' : 'L');
      return {
        id: match.id,
        league: match.league,
        leagueId: match.leagueId,
        kickoff: match.kickoff,
        timestamp: match.timestamp,
        home: match.home,
        away: match.away,
        score: match.score,
        venue: match.venue,
        city: match.city,
        round: match.round,
        isHome: isHome,
        opponent: opponent,
        scoreFor: scoreFor,
        scoreAgainst: scoreAgainst,
        result: result
      };
    });

    var data = {
      teamId: tid,
      league: lg,
      matches: matches,
      fetchedAt: Date.now()
    };
    teamLastCache.set(cacheKey, { data: data, ts: Date.now() });
    return data;
  }

  /* --------------------------------------------------------------------------
     چرخه عمر و API عمومی
     -------------------------------------------------------------------------- */
  function getState() {
    return {
      status: state.status,
      loading: state.loading,
      refreshing: state.refreshing,
      snapshot: state.snapshot,
      error: state.error,
      lastUpdated: state.lastUpdated,
      consecutiveFailures: state.consecutiveFailures
    };
  }

  function handleOnline() {
    if (state.status === 'error' || state.error) refresh();
  }

  function handleVisibility() {
    if (typeof document === 'undefined' || document.hidden || !state.snapshot) return;
    if (state.loading || state.refreshing) return;
    var snapshot = state.snapshot;
    var hasLive = Array.isArray(snapshot.today) && snapshot.today.some(function (match) { return match.status === 'live'; });
    var maxAge = hasLive ? REFRESH_MS : IDLE_REFRESH_MS;
    if (state.lastUpdated && (Date.now() - state.lastUpdated) > maxAge) refresh();
  }

  function init(options) {
    options = options || {};
    if (typeof options.onUpdate === 'function') onUpdate = options.onUpdate;
    if (initialized) return getState();
    initialized = true;

    if (global.addEventListener) {
      global.addEventListener('online', handleOnline);
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    bootstrap();
    return getState();
  }

  FT.API = {
    init: init,
    refresh: refresh,
    getMatchDetails: getMatchDetails,
    getTeamMatches: getTeamMatches,
    getState: getState,
    toPublicError: toPublicError
  };
})(window);
