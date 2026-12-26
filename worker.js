/* ==========================================================================
   worker.js — Cloudflare Worker proxy for «فوتبال اروپا» (live data only)
   --------------------------------------------------------------------------
   • Reads the RapidAPI key ONLY from the Worker secret `RAPIDAPI_KEY`.
     Nothing is hardcoded here and no key is ever sent to the browser.
   • Talks to RapidAPI API-Football at https://v3.football.api-sports.io with:
       x-rapidapi-key : env.RAPIDAPI_KEY
       x-rapidapi-host: v3.football.api-sports.io
   • Every response (success, error, OPTIONS, 404, 405, 500) is JSON with
     `Access-Control-Allow-Origin: *` — never HTML.
   • Optional edge cache keeps RapidAPI quota usage low.

   Deploy (dashboard): Workers & Pages → Create Worker → paste this file →
     Settings → Variables and Secrets → add SECRET named RAPIDAPI_KEY
     (optional vars: SEASON, FIXTURES_TTL, STANDINGS_TTL, DETAILS_TTL,
      TEAM_LAST_TTL, LAST_MIN_TTL)

   Deploy (wrangler):
     wrangler deploy worker.js --name hamidfootball --compatibility-date 2024-11-01
     wrangler secret put RAPIDAPI_KEY

   Endpoints (GET only):
     GET /health
     GET /api/fixtures?date=YYYY-MM-DD&leagues=39,140,135,78,61&season=2026&timezone=Asia/Tehran
     GET /api/standings?league=39&season=2026
     GET /api/fixture-details?id=123456
     GET /api/team-last?team=42&league=39&season=2026&last=5
   ========================================================================== */

const API_BASE = 'https://v3.football.api-sports.io';
const RAPIDAPI_HOST = 'v3.football.api-sports.io';
const ALLOWED_LEAGUES = [39, 140, 135, 78, 61]; // Premier League, La Liga, Serie A, Bundesliga, Ligue 1
const DEFAULT_SEASON = 2026;
const SERVICE_NAME = 'football-europe-live-proxy';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
  'Access-Control-Max-Age': '86400'
};

/* --------------------------------------------------------------------------
   Errors
   -------------------------------------------------------------------------- */
class WorkerError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'WorkerError';
    this.status = status;
    this.code = code;
    this.details = details === undefined ? null : details;
  }
}

/* --------------------------------------------------------------------------
   Responses (always JSON + CORS)
   -------------------------------------------------------------------------- */
function jsonResponse(payload, status) {
  const headers = new Headers(CORS_HEADERS);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(payload), { status: status || 200, headers: headers });
}

function errorResponse(status, code, message, details) {
  return jsonResponse({
    ok: false,
    error: {
      code: code || 'WORKER_ERROR',
      message: message || 'خطای نامشخص در Worker',
      details: details === undefined ? null : details
    }
  }, status);
}

/* --------------------------------------------------------------------------
   Parameter helpers
   -------------------------------------------------------------------------- */
function normalizePath(pathname) {
  const trimmed = String(pathname || '/').replace(/\/+$/, '');
  return trimmed || '/';
}

function parseSeason(raw, env) {
  const value = (raw === null || raw === undefined || raw === '') ? String((env && env.SEASON) || DEFAULT_SEASON) : String(raw).trim();
  if (!/^\d{4}$/.test(value) || Number(value) < 2000 || Number(value) > 2100) {
    throw new WorkerError(400, 'INVALID_SEASON', 'پارامتر season باید یک سال چهاررقمی معتبر باشد (مثلاً 2026).', { received: value });
  }
  return Number(value);
}

function parseLeagues(raw, fallback) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return fallback.slice();
  const seen = new Set();
  const leagues = [];
  const parts = String(raw).split(',');
  for (let i = 0; i < parts.length; i += 1) {
    const value = Number(String(parts[i]).trim());
    if (!Number.isInteger(value) || ALLOWED_LEAGUES.indexOf(value) === -1) {
      throw new WorkerError(400, 'LEAGUE_NOT_ALLOWED', 'لیگ درخواستی مجاز نیست: ' + parts[i], { allowedLeagues: ALLOWED_LEAGUES });
    }
    if (!seen.has(value)) {
      seen.add(value);
      leagues.push(value);
    }
  }
  if (!leagues.length) throw new WorkerError(400, 'LEAGUE_REQUIRED', 'حداقل یک لیگ باید مشخص شود.', { allowedLeagues: ALLOWED_LEAGUES });
  return leagues;
}

function parsePositiveInt(raw, name, options) {
  const opts = options || {};
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    if (opts.required === false) return opts.defaultValue === undefined ? null : opts.defaultValue;
    throw new WorkerError(400, 'INVALID_' + String(name).toUpperCase(), 'پارامتر ' + name + ' الزامی است.');
  }
  const value = Number(String(raw).trim());
  const min = opts.min === undefined ? 1 : opts.min;
  const max = opts.max === undefined ? Number.MAX_SAFE_INTEGER : opts.max;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new WorkerError(400, 'INVALID_' + String(name).toUpperCase(), 'پارامتر ' + name + ' باید عدد صحیح بین ' + min + ' و ' + max + ' باشد.', { received: raw });
  }
  return value;
}

function parseTimezone(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return '';
  const value = String(raw).trim();
  if (value.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(value)) {
    throw new WorkerError(400, 'INVALID_TIMEZONE', 'پارامتر timezone معتبر نیست.', { received: value });
  }
  return value;
}

function parseDate(raw) {
  const value = String(raw || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new WorkerError(400, 'INVALID_DATE', 'پارامتر date الزامی است و باید به شکل YYYY-MM-DD باشد.');
  }
  const parsed = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new WorkerError(400, 'INVALID_DATE', 'تاریخ وارد شده معتبر نیست: ' + value);
  }
  return value;
}

function parseTtl(raw, fallback) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.min(Math.floor(value), 86400);
}

/* --------------------------------------------------------------------------
   Upstream error helpers
   -------------------------------------------------------------------------- */
function normalizeErrors(errors) {
  const out = [];
  if (!errors) return out;
  if (Array.isArray(errors)) {
    errors.forEach(function (item) { if (item !== null && item !== undefined && String(item).trim() !== '') out.push(String(item)); });
    return out;
  }
  if (typeof errors === 'object') {
    Object.keys(errors).forEach(function (key) {
      const value = errors[key];
      if (value === null || value === undefined || value === '') return;
      if (Array.isArray(value)) value.forEach(function (item) { out.push(key + ': ' + String(item)); });
      else out.push(key + ': ' + String(value));
    });
    return out;
  }
  out.push(String(errors));
  return out;
}

function extractUpstreamMessage(body, fallback) {
  if (body && typeof body === 'object') {
    if (typeof body.message === 'string' && body.message.trim()) return body.message.trim();
    if (body.error && typeof body.error === 'string' && body.error.trim()) return body.error.trim();
    if (body.error && typeof body.error === 'object' && typeof body.error.message === 'string') return body.error.message.trim();
    const errors = normalizeErrors(body.errors);
    if (errors.length) return errors.join(' | ');
  }
  return fallback || '';
}

function upstreamErrorFromBody(errors, body) {
  const joined = errors.join(' | ');
  const text = joined.toLowerCase();
  if (/token|key|unauthor|forbidden|subscri|application/.test(text)) {
    return new WorkerError(403, 'RAPIDAPI_AUTH', 'RapidAPI کلید را نپذیرفت یا اشتراک API-Football فعال نیست: ' + joined, { upstreamErrors: errors, upstreamMessage: extractUpstreamMessage(body, '') });
  }
  if (/rate|limit|quota|request/.test(text)) {
    return new WorkerError(429, 'RAPIDAPI_RATE_LIMIT', 'سهمیه درخواست‌های RapidAPI تمام شده یا به محدودیت نرخ خورده‌اید: ' + joined, { upstreamErrors: errors, upstreamMessage: extractUpstreamMessage(body, '') });
  }
  if (/season/.test(text)) {
    return new WorkerError(400, 'UPSTREAM_SEASON', 'فصل درخواستی برای این لیگ یا پلن فعلی در دسترس نیست: ' + joined, { upstreamErrors: errors, upstreamMessage: extractUpstreamMessage(body, '') });
  }
  return new WorkerError(502, 'UPSTREAM_API_ERROR', 'API-Football خطا برگرداند: ' + joined, { upstreamErrors: errors, upstreamMessage: extractUpstreamMessage(body, '') });
}

/* --------------------------------------------------------------------------
   RapidAPI call (the only place that touches the key)
   -------------------------------------------------------------------------- */
async function callRapidApi(env, path, params) {
  const key = env && env.RAPIDAPI_KEY ? String(env.RAPIDAPI_KEY).trim() : '';
  if (!key) {
    throw new WorkerError(500, 'RAPIDAPI_KEY_MISSING', 'کلید RAPIDAPI_KEY روی Cloudflare Worker تنظیم نشده است. در داشبورد Cloudflare یک Secret با نام RAPIDAPI_KEY بسازید و Worker را دوباره منتشر کنید.', { secretName: 'RAPIDAPI_KEY' });
  }

  const target = new URL(API_BASE + path);
  if (params) {
    Object.keys(params).forEach(function (name) {
      const value = params[name];
      if (value !== null && value !== undefined && value !== '') target.searchParams.set(name, String(value));
    });
  }

  let response;
  try {
    response = await fetch(target.toString(), {
      method: 'GET',
      headers: {
        'x-rapidapi-key': key,
        'x-rapidapi-host': RAPIDAPI_HOST,
        'Accept': 'application/json'
      }
    });
  } catch (networkError) {
    throw new WorkerError(502, 'UPSTREAM_UNREACHABLE', 'اتصال Worker به RapidAPI برقرار نشد.', { url: target.toString(), cause: String((networkError && networkError.message) || networkError) });
  }

  let text = '';
  try {
    text = await response.text();
  } catch (readError) {
    throw new WorkerError(502, 'UPSTREAM_READ_ERROR', 'خواندن پاسخ RapidAPI ناموفق بود.', { cause: String((readError && readError.message) || readError) });
  }

  let body = null;
  let parsed = false;
  if (text) {
    try {
      body = JSON.parse(text);
      parsed = true;
    } catch (parseError) {
      parsed = false;
    }
  }

  if (!response.ok) {
    const upstreamMessage = extractUpstreamMessage(body, text.slice(0, 240));
    if (response.status === 401 || response.status === 403) {
      throw new WorkerError(403, 'RAPIDAPI_AUTH', 'RapidAPI درخواست را رد کرد (HTTP ' + response.status + '): ' + upstreamMessage, { upstreamStatus: response.status, upstreamMessage: upstreamMessage });
    }
    if (response.status === 429) {
      throw new WorkerError(429, 'RAPIDAPI_RATE_LIMIT', 'سهمیه یا محدودیت نرخ RapidAPI پر شده است (HTTP 429): ' + upstreamMessage, { upstreamStatus: response.status, upstreamMessage: upstreamMessage });
    }
    throw new WorkerError(502, 'UPSTREAM_HTTP_ERROR', 'RapidAPI پاسخ ناموفق برگرداند (HTTP ' + response.status + '): ' + upstreamMessage, { upstreamStatus: response.status, upstreamMessage: upstreamMessage });
  }

  if (!parsed || !body || typeof body !== 'object') {
    throw new WorkerError(502, 'UPSTREAM_INVALID_JSON', 'پاسخ RapidAPI JSON معتبر نبود.', { preview: text.slice(0, 240) });
  }

  const errors = normalizeErrors(body.errors);
  if (errors.length) throw upstreamErrorFromBody(errors, body);

  if (!Array.isArray(body.response)) {
    throw new WorkerError(502, 'UPSTREAM_INVALID_SHAPE', 'ساختار پاسخ API-Football غیرمنتظره بود (فیلد response آرایه نبود).', { keys: Object.keys(body).slice(0, 12) });
  }
  return body.response;
}

/* --------------------------------------------------------------------------
   Optional edge cache (never caches errors)
   -------------------------------------------------------------------------- */
async function rapidGet(env, ctx, path, params, ttlSeconds) {
  const cache = (typeof caches !== 'undefined' && caches && caches.default) ? caches.default : null;
  const sortedKeys = Object.keys(params || {}).filter(function (name) {
    const value = params[name];
    return value !== null && value !== undefined && value !== '';
  }).sort();
  const query = sortedKeys.map(function (name) { return encodeURIComponent(name) + '=' + encodeURIComponent(String(params[name])); }).join('&');
  const cacheKey = new Request('https://ft-live-cache.internal/' + encodeURIComponent(path) + '?' + query, { method: 'GET' });

  if (cache && ttlSeconds > 0) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const cached = await hit.json();
        if (Array.isArray(cached)) return cached;
      }
    } catch (cacheReadError) {
      /* cache failures must never break the request */
    }
  }

  const fresh = await callRapidApi(env, path, params);

  if (cache && ttlSeconds > 0) {
    const put = cache.put(cacheKey, new Response(JSON.stringify(fresh), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + Math.max(1, Math.floor(ttlSeconds))
      }
    })).catch(function () { /* ignore cache write errors */ });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
    else await put;
  }

  return fresh;
}

/* --------------------------------------------------------------------------
   Route handlers
   -------------------------------------------------------------------------- */
function healthPayload(env) {
  return {
    ok: true,
    service: SERVICE_NAME,
    configured: Boolean(env && env.RAPIDAPI_KEY && String(env.RAPIDAPI_KEY).trim()),
    rapidApiHost: RAPIDAPI_HOST,
    secretName: 'RAPIDAPI_KEY',
    allowedLeagues: ALLOWED_LEAGUES.slice(),
    defaultSeason: Number((env && env.SEASON) || DEFAULT_SEASON) || DEFAULT_SEASON,
    time: new Date().toISOString()
  };
}

async function handleFixtures(url, env, ctx) {
  const date = parseDate(url.searchParams.get('date'));
  const leagues = parseLeagues(url.searchParams.get('leagues'), ALLOWED_LEAGUES);
  const season = parseSeason(url.searchParams.get('season'), env);
  const timezone = parseTimezone(url.searchParams.get('timezone'));
  const ttl = parseTtl(env && env.FIXTURES_TTL, 20);

  const lists = await Promise.all(leagues.map(function (leagueId) {
    const params = { league: leagueId, season: season, date: date };
    if (timezone) params.timezone = timezone;
    return rapidGet(env, ctx, '/fixtures', params, ttl);
  }));

  let merged = [];
  lists.forEach(function (list) { if (Array.isArray(list)) merged = merged.concat(list); });
  merged.sort(function (a, b) {
    const ta = (a && a.fixture && Number(a.fixture.timestamp)) || 0;
    const tb = (b && b.fixture && Number(b.fixture.timestamp)) || 0;
    return ta - tb;
  });

  return {
    ok: true,
    date: date,
    season: season,
    timezone: timezone || 'UTC',
    leagues: leagues,
    count: merged.length,
    response: merged
  };
}

async function handleStandings(url, env, ctx) {
  const league = parsePositiveInt(url.searchParams.get('league'), 'league', { required: true });
  if (ALLOWED_LEAGUES.indexOf(league) === -1) {
    throw new WorkerError(400, 'LEAGUE_NOT_ALLOWED', 'لیگ درخواستی مجاز نیست: ' + league, { allowedLeagues: ALLOWED_LEAGUES });
  }
  const season = parseSeason(url.searchParams.get('season'), env);
  const ttl = parseTtl(env && env.STANDINGS_TTL, 300);
  const response = await rapidGet(env, ctx, '/standings', { league: league, season: season }, ttl);
  return { ok: true, league: league, season: season, response: response };
}

async function handleFixtureDetails(url, env, ctx) {
  const id = parsePositiveInt(url.searchParams.get('id'), 'id', { required: true, max: 999999999999 });
  const ttl = parseTtl(env && env.DETAILS_TTL, 20);

  const results = await Promise.all([
    rapidGet(env, ctx, '/fixtures', { id: id }, ttl),
    rapidGet(env, ctx, '/fixtures/events', { fixture: id }, ttl),
    rapidGet(env, ctx, '/fixtures/statistics', { fixture: id }, ttl)
  ]);

  const fixtureList = Array.isArray(results[0]) ? results[0] : [];
  const fixture = fixtureList.length ? fixtureList[0] : null;
  if (!fixture) {
    throw new WorkerError(404, 'FIXTURE_NOT_FOUND', 'بازی با شناسه ' + id + ' در API-Football پیدا نشد.', { fixtureId: id });
  }

  return {
    ok: true,
    id: id,
    fixture: fixture,
    events: Array.isArray(results[1]) ? results[1] : [],
    statistics: Array.isArray(results[2]) ? results[2] : []
  };
}

async function handleTeamLast(url, env, ctx) {
  const team = parsePositiveInt(url.searchParams.get('team'), 'team', { required: true, max: 999999999 });
  const rawLeague = url.searchParams.get('league');
  let league = null;
  if (rawLeague !== null && rawLeague !== undefined && String(rawLeague).trim() !== '') {
    league = parsePositiveInt(rawLeague, 'league', { required: true });
    if (ALLOWED_LEAGUES.indexOf(league) === -1) {
      throw new WorkerError(400, 'LEAGUE_NOT_ALLOWED', 'لیگ درخواستی مجاز نیست: ' + league, { allowedLeagues: ALLOWED_LEAGUES });
    }
  }
  const season = parseSeason(url.searchParams.get('season'), env);
  const last = parsePositiveInt(url.searchParams.get('last'), 'last', { required: false, defaultValue: 5, min: 1, max: 20 });
  const ttl = parseTtl(env && env.TEAM_LAST_TTL, 300);

  const params = { team: team, season: season, last: last };
  if (league !== null) params.league = league;

  const response = await rapidGet(env, ctx, '/fixtures', params, ttl);
  return { ok: true, team: team, league: league, season: season, last: last, response: response };
}

/* --------------------------------------------------------------------------
   Worker entry point
   -------------------------------------------------------------------------- */
export default {
  async fetch(request, env, ctx) {
    try {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: new Headers(CORS_HEADERS) });
      }

      if (request.method !== 'GET') {
        const notAllowed = errorResponse(405, 'METHOD_NOT_ALLOWED', 'فقط درخواست‌های GET پشتیبانی می‌شوند.');
        notAllowed.headers.set('Allow', 'GET, OPTIONS');
        return notAllowed;
      }

      const url = new URL(request.url);
      const path = normalizePath(url.pathname);

      if (path === '/' || path === '/health') {
        return jsonResponse(healthPayload(env), 200);
      }
      if (path === '/api/fixtures') {
        return jsonResponse(await handleFixtures(url, env, ctx), 200);
      }
      if (path === '/api/standings') {
        return jsonResponse(await handleStandings(url, env, ctx), 200);
      }
      if (path === '/api/fixture-details') {
        return jsonResponse(await handleFixtureDetails(url, env, ctx), 200);
      }
      if (path === '/api/team-last') {
        return jsonResponse(await handleTeamLast(url, env, ctx), 200);
      }

      throw new WorkerError(404, 'ROUTE_NOT_FOUND', 'مسیر درخواستی در Worker تعریف نشده است: ' + path);
    } catch (err) {
      if (err instanceof WorkerError) {
        if (err.status >= 500) {
          console.error('[worker] ' + err.code + ': ' + err.message, err.details || '');
        }
        return errorResponse(err.status, err.code, err.message, err.details);
      }
      console.error('[worker] unhandled error:', err && err.stack ? err.stack : err);
      return errorResponse(500, 'WORKER_INTERNAL_ERROR', 'خطای داخلی در Worker رخ داد.', String((err && err.message) || err));
    }
  }
};
