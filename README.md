# فوتبال اروپا — نسخه فقط داده زنده

وب‌اپلیکیشن تک‌صفحه‌ای فارسی و راست‌به‌چپ برای نمایش زنده نتایج، برنامه و جدول پنج لیگ برتر اروپا:

- لیگ برتر انگلیس (39)
- لالیگا اسپانیا (140)
- سری آ ایتالیا (135)
- بوندس‌لیگا آلمان (78)
- لیگ ۱ فرانسه (61)

> در این نسخه هیچ داده نمایشی یا جایگزین محلی وجود ندارد؛ همه داده‌ها به‌صورت زنده از **API-Football** (از طریق RapidAPI) و از مسیر **Cloudflare Worker** دریافت می‌شوند. اگر اتصال یا کلید RapidAPI مشکل داشته باشد، پیام خطای واقعی همراه دکمه «تلاش مجدد» نمایش داده می‌شود و جزئیات کامل در Console مرورگر (`F12`) ثبت می‌شود.

## فایل‌ها

| فایل | نقش |
| --- | --- |
| `index.html` | ساختار صفحه (بدون وابستگی خارجی و بدون مرحله Build) |
| `styles.css` | ظاهر شیشه‌ای/برفی، ریسپانسیو (۳ ستون دسکتاپ، ۲ تبلت، ۱ موبایل) و `prefers-reduced-motion` |
| `config.js` | تنظیمات قابل ویرایش: `WORKER_URL`، `SEASON`، لیگ‌ها، پلی‌لیست صوتی و برف. **هیچ کلید API در این فایل نیست.** |
| `api.js` | لایه داده زنده؛ دریافت بازی‌های امروز/دیروز، جدول‌ها، آمار و رویدادها، فرم تیم‌ها؛ لاگ کامل خطاها با `console.error` |
| `app.js` | رابط کاربری: تب‌ها، فیلتر لیگ‌ها، کارت‌ها، مودال بازی (آمار/رویدادها/زمین شماتیک)، مودال فرم تیم، پنل خطا |
| `audio.js` | موسیقی کلاسیک (Web Audio یا MP3 در صورت گذاشتن لینک در `PLAYLIST`) + جلوه‌های صوتی گل و سوت پایان + بی‌صدا/میزان صدا |
| `snow.js` | بارش برف سبک روی canvas |
| `worker.js` | Cloudflare Worker: پروکسی RapidAPI با Secret به نام `RAPIDAPI_KEY`، CORS کامل و پاسخ‌های همیشه JSON |

## ۱) استقرار Cloudflare Worker

1. وارد داشبورد Cloudflare شوید: **Workers & Pages**.
2. اگر Worker از قبل ساخته‌اید وارد آن شوید؛ در غیر این صورت **Create → Create Worker** بزنید (نام نمونه: `hamidfootball`).
3. محتوای کامل فایل `worker.js` این مخزن را در ویرایشگر Worker جایگزین کنید (Edit code → Deploy).
4. در Worker: **Settings → Variables and Secrets → Add**:
   - Type: **Secret**
   - Variable name: `RAPIDAPI_KEY` (دقیقاً با همین نام)
   - Value: کلید RapidAPI خود را قرار دهید و ذخیره کنید.
5. Worker را دوباره **Deploy** کنید. (تغییر Secret معمولاً بدون Deploy مجدد هم اعمال می‌شود، اما Deploy مجدد مطمئن‌تر است.)

نکته‌ها:

- کلید RapidAPI فقط از طریق Secret با نام `RAPIDAPI_KEY` خوانده می‌شود و در هیچ فایلی hardcode نمی‌شود. متغیرهای اختیاری: `SEASON` (پیش‌فرض 2026)، `FIXTURES_TTL`، `STANDINGS_TTL`، `DETAILS_TTL`، `TEAM_LAST_TTL`.
- هدرهای ارسالی به RapidAPI: `x-rapidapi-key: env.RAPIDAPI_KEY` و `x-rapidapi-host: v3.football.api-sports.io` روی پایه `https://v3.football.api-sports.io`.
- همه پاسخ‌ها JSON هستند (از جمله خطاها، 404 و 405) و همه آن‌ها به‌همراه پاسخ `OPTIONS` (کد 204) هدرهای کامل CORS از جمله `Access-Control-Allow-Origin: *` دارند.
- بررسی سلامت Worker: در مرورگر آدرس `https://<نام-worker>.workers.dev/health` را باز کنید؛ باید JSON مانند `{"ok":true,"configured":true,...}` ببینید. اگر `configured:false` بود یعنی Secret `RAPIDAPI_KEY` تنظیم نشده است.

### مسیرهای Worker

| متد | مسیر | توضیح |
| --- | --- | --- |
| GET | `/` یا `/health` | وضعیت Worker و تنظیم بودن `RAPIDAPI_KEY` |
| GET | `/api/fixtures?date=YYYY-MM-DD&leagues=39,140,135,78,61&season=2026&timezone=Asia/Tehran` | بازی‌های یک روز در لیگ‌های مجاز |
| GET | `/api/standings?league=39&season=2026` | جدول یک لیگ |
| GET | `/api/fixture-details?id=123456` | اطلاعات بازی + رویدادها + آمار |
| GET | `/api/team-last?team=42&league=39&season=2026&last=5` | بازی‌های اخیر یک تیم |

## ۲) گرفتن کلید RapidAPI

1. در سایت [rapidapi.com](https://rapidapi.com) حساب بسازید/وارد شوید.
2. صفحه **API-Football** را باز کنید (معمولاً با جست‌وجوی `API-Football` یا آدرس `https://rapidapi.com/api-sports/api/api-football`).
3. در بخش Pricing یکی از پلن‌ها را subscribe کنید (پلن رایگان سهمیه روزانه محدودی دارد؛ برای فصل جاری ممکن است نیاز به پلن بالاتر باشد).
4. در صفحه API کلید `X-RapidAPI-Key` را کپی کنید و آن را به‌عنوان مقدار Secret با نام `RAPIDAPI_KEY` در Cloudflare Worker قرار دهید. **این کلید را در `config.js`، `index.html` یا هیچ فایل فرانت‌اندی نگذارید.**

## ۳) تنظیم `config.js`

```js
WORKER_URL: 'https://hamidfootball.dh1847837.workers.dev',
SEASON: 2026,
```

- `WORKER_URL`: آدرس کامل Worker خودتان (بدون `/api` و بدون اسلش انتهایی). همین آدرس الان در `config.js` قرار دارد؛ اگر نام Worker شما متفاوت است آن را جایگزین کنید.
- `SEASON`: سال شروع فصل در API-Football. مثلاً `2026` یعنی فصل ۲۰۲۶/۲۷ و `2025` یعنی فصل ۲۰۲۵/۲۶. اگر پلن RapidAPI شما به فصل جاری دسترسی نداشت یا فصل جدید هنوز در API-Football کامل نشده، `SEASON` را یک سال عقب‌تر بگذارید و صفحه را دوباره باز کنید.
- `PLAYLIST`: برای هر قطعه کلاسیک می‌توانید لینک مستقیم `mp3`/`ogg` در `url` بگذارید؛ اگر خالی باشد نسخه تولیدشده با Web Audio (۱۵ تا ۲۰ ثانیه) پخش می‌شود.

## ۴) انتشار در GitHub Pages و آزمون پس از Push

فایل‌ها در ریشه همین مخزن (`MY`) قرار دارند. پس از Commit و Push در GitHub Desktop:

1. چند دقیقه صبر کنید تا GitHub Pages بیلد شود، سپس آدرس Pages را باز کنید (برای این مخزن: `https://hamidinia.github.io/MY/`).
2. در هدر صفحه باید نشان **«زنده (متصل به API)»** را ببینید.
3. در DevTools مرورگر (`F12`) → تب **Console** و **Network** درخواست‌های `workers.dev` را بررسی کنید:
   - `/health` و `/api/fixtures` و `/api/standings` باید HTTP 200 و JSON برگردانند.
   - هیچ پیام خطایی نباید در Console باشد.
4. روی یک کارت بازی کلیک کنید تا مودال آمار/رویدادها/زمین باز شود؛ اگر بازی زنده باشد قطعه کلاسیک هم پخش می‌شود.
5. برای آزمون حالت خطا: در `config.js` موقتاً یک آدرس اشتباه بگذارید یا Worker را با Secret تنظیم‌نشده Deploy کنید؛ باید پنل خطای فارسی با پیام واقعی و دکمه «تلاش مجدد» نمایش داده شود.

## عیب‌یابی سریع

| نشانه | علت محتمل | راه‌حل |
| --- | --- | --- |
| `RAPIDAPI_KEY_MISSING` یا پیام «کلید RapidAPI روی Worker تنظیم نشده» | Secret با نام `RAPIDAPI_KEY` در Worker نیست | در Settings → Variables and Secrets یک Secret دقیقاً با نام `RAPIDAPI_KEY` بسازید و Deploy کنید |
| `RAPIDAPI_AUTH` | کلید اشتباه است یا اشتراک API-Football فعال نیست | کلید را دوباره از RapidAPI کپی کنید و اشتراک پلن را فعال کنید |
| `RAPIDAPI_RATE_LIMIT` | سهمیه روزانه تمام شده | تا ریست شدن سهمیه صبر کنید یا پلن را ارتقا دهید |
| `UPSTREAM_SEASON` | پلن فعلی به فصل `SEASON` دسترسی ندارد | `SEASON` را در `config.js` یک سال عقب ببرید |
| `WORKER_ROUTE_NOT_FOUND` (404) | Worker قدیمی Deploy شده یا `WORKER_URL` اشتباه است | آخرین `worker.js` را Deploy کنید و `WORKER_URL` را بررسی کنید |
| `NETWORK` / `TIMEOUT` | اینترنت یا دسترسی به `workers.dev` برقرار نیست | اتصال و DNS را بررسی کنید؛ در صورت نیاز از دامنه/پروکسی جایگزین استفاده کنید |
| جدول یا بازی خالی است | آن روز/لیگ بازی ندارد یا `SEASON` اشتباه است | `SEASON` را بررسی کنید؛ پیام خالی بودن روی صفحه توضیح می‌دهد |
