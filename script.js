/* ==========================================================================
   سفر محمد رستمی در دوزخ دانته — script.js
   بدون کتابخانه، بدون Build؛ فقط DOM، IntersectionObserver و localStorage
   ========================================================================== */
(function () {
  "use strict";

  document.documentElement.classList.add("js");

  /* ---------- ابزارهای کوچک ---------- */
  var STORAGE_KEY = "mohammad-dante-journey-v1";
  var FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];

  function $(selector, context) {
    return (context || document).querySelector(selector);
  }

  function $$(selector, context) {
    return Array.prototype.slice.call((context || document).querySelectorAll(selector));
  }

  function faDigits(value) {
    return String(value).replace(/\d/g, function (digit) {
      return FA_DIGITS[Number(digit)];
    });
  }

  function toPersianIndex(value) {
    return faDigits(value);
  }

  var prefersReducedMotion = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : { matches: false };

  var body = document.body;
  var hero = $("#hero");
  var layers = $$(".layer");
  var finale = $("#finale");
  var stops = [hero].concat(layers, [finale]);

  var header = $("#site-header");
  var readProgress = $("#read-progress");
  var layerMenu = $("#layer-menu");
  var progressRail = $("#progress-rail");
  var mobileDock = $("#mobile-dock");
  var dockStep = $("#dock-step");
  var dockTitle = $("#dock-title");
  var dockFill = $("#dock-fill");

  var drawer = $("#drawer");
  var drawerToggle = $("#drawer-toggle");
  var drawerPanel = drawer ? $(".drawer__panel", drawer) : null;
  var resumeHero = $("#resume-hero");
  var resumeHeroLabel = $("#resume-hero-label");
  var drawerResume = $("#drawer-resume");

  var focusToggle = $("#focus-toggle");
  var focusExit = $("#focus-exit");
  var focusBar = $("#focus-bar");

  /* ---------- خواندن و نوشتن حافظهٔ مرورگر ---------- */
  function readSaved() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || typeof data.id !== "string") return null;
      var el = document.getElementById(data.id);
      if (!el || el.className.indexOf("layer") === -1) return null;
      return data;
    } catch (error) {
      return null;
    }
  }

  function writeSaved(layer) {
    try {
      var payload = {
        id: layer.id,
        index: layer.getAttribute("data-index") || "",
        step: layer.getAttribute("data-step") || "",
        title: layer.getAttribute("data-title") || "",
        original: layer.getAttribute("data-original") || "",
        sin: layer.getAttribute("data-sin") || "",
        updatedAt: new Date().toISOString()
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return payload;
    } catch (error) {
      return null;
    }
  }

  var saved = readSaved();
  var lastLayerId = saved ? saved.id : "gate";

  function layerById(id) {
    for (var i = 0; i < layers.length; i++) {
      if (layers[i].id === id) return layers[i];
    }
    return null;
  }

  function stopTitle(stop) {
    if (!stop) return "";
    if (stop === hero) return "آغاز سفر";
    if (stop === finale) return "دیدن ستارگان";
    return stop.getAttribute("data-title") || "";
  }

  function stopStep(stop) {
    if (!stop) return "";
    if (stop === hero) return "آستانه";
    if (stop === finale) return "پایان";
    return stop.getAttribute("data-step") || "";
  }

  /* ---------- ساخت فهرست کشویی ---------- */
  function buildMenu() {
    if (!layerMenu) return;

    var fragment = document.createDocumentFragment();

    layers.forEach(function (layer, position) {
      var li = document.createElement("li");
      li.className = "layer-menu__item";

      var link = document.createElement("a");
      link.className = "layer-menu__link";
      link.href = "#" + layer.id;
      link.setAttribute("data-scroll", "");
      link.setAttribute("data-layer-link", layer.id);

      var number = document.createElement("span");
      number.className = "layer-menu__num";
      number.setAttribute("aria-hidden", "true");
      number.textContent = layer.getAttribute("data-index") === "0"
        ? "۰"
        : "۰" + faDigits(layer.getAttribute("data-index") || position + 1);

      var text = document.createElement("span");
      text.className = "layer-menu__text";

      var strong = document.createElement("strong");
      strong.textContent = layer.getAttribute("data-title") || "";

      var small = document.createElement("small");
      small.setAttribute("lang", "it");
      small.setAttribute("dir", "ltr");
      small.textContent = layer.getAttribute("data-original") || "";

      var em = document.createElement("em");
      em.textContent = layer.getAttribute("data-sin") || "";

      var badge = document.createElement("span");
      badge.className = "layer-menu__badge";
      badge.textContent = "آخرین توقف";
      badge.hidden = true;

      text.appendChild(strong);
      text.appendChild(small);
      text.appendChild(em);
      text.appendChild(badge);
      link.appendChild(number);
      link.appendChild(text);
      li.appendChild(link);
      fragment.appendChild(li);
    });

    layerMenu.appendChild(fragment);
  }

  /* ---------- ساخت نوار پیشرفت عمودی ---------- */
  var railFill = null;

  function buildRail() {
    if (!progressRail) return;

    railFill = document.createElement("span");
    railFill.className = "progress-rail__fill";
    railFill.setAttribute("aria-hidden", "true");
    progressRail.appendChild(railFill);

    layers.forEach(function (layer) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "rail-dot";
      button.setAttribute("data-target", layer.id);
      button.setAttribute("data-rail-target", layer.id);
      button.setAttribute(
        "aria-label",
        "رفتن به " + stopStep(layer) + "، " + stopTitle(layer)
      );

      var numeral = document.createElement("span");
      numeral.className = "rail-num";
      numeral.setAttribute("aria-hidden", "true");
      numeral.textContent = layer.getAttribute("data-numeral") || "";

      var tip = document.createElement("span");
      tip.className = "rail-dot__tip";
      tip.setAttribute("aria-hidden", "true");
      tip.textContent = stopStep(layer) + " • " + stopTitle(layer);

      button.appendChild(numeral);
      button.appendChild(tip);
      progressRail.appendChild(button);
    });
  }

  /* ---------- ساخت پیمایش پایین هر طبقه ---------- */
  function buildPagers() {
    layers.forEach(function (layer) {
      var position = stops.indexOf(layer);
      var previous = stops[position - 1];
      var next = stops[position + 1];
      var target = $(".layer-inner", layer);
      if (!target) return;

      var nav = document.createElement("nav");
      nav.className = "layer-pager reveal";
      nav.setAttribute("aria-label", "جابه‌جایی میان ایستگاه‌های سفر");

      if (previous) {
        var prevLink = document.createElement("a");
        prevLink.className = "pager-link pager-link--prev";
        prevLink.href = "#" + previous.id;
        prevLink.setAttribute("data-scroll", "");

        var prevSmall = document.createElement("small");
        prevSmall.textContent = previous === hero ? "بازگشت به" : "ایستگاه پیشین";
        var prevStrong = document.createElement("strong");
        prevStrong.textContent = "↑ " + stopTitle(previous) + (previous === hero ? "" : " • " + stopStep(previous));
        prevLink.appendChild(prevSmall);
        prevLink.appendChild(prevStrong);
        nav.appendChild(prevLink);
      } else {
        var prevPlaceholder = document.createElement("span");
        prevPlaceholder.className = "pager-link pager-link--placeholder";
        prevPlaceholder.setAttribute("aria-hidden", "true");
        nav.appendChild(prevPlaceholder);
      }

      if (next) {
        var nextLink = document.createElement("a");
        nextLink.className = "pager-link pager-link--next";
        nextLink.href = "#" + next.id;
        nextLink.setAttribute("data-scroll", "");

        var nextSmall = document.createElement("small");
        nextSmall.textContent = next === finale ? "پایان سفر" : "ایستگاه بعد";
        var nextStrong = document.createElement("strong");
        nextStrong.textContent = (next === finale ? "دیدن ستارگان" : stopTitle(next) + " • " + stopStep(next)) + " ↓";
        nextLink.appendChild(nextSmall);
        nextLink.appendChild(nextStrong);
        nav.appendChild(nextLink);
      } else {
        var nextPlaceholder = document.createElement("span");
        nextPlaceholder.className = "pager-link pager-link--placeholder";
        nextPlaceholder.setAttribute("aria-hidden", "true");
        nav.appendChild(nextPlaceholder);
      }

      target.appendChild(nav);
    });
  }

  /* ---------- به‌روزرسانی دکمه‌های «ادامهٔ سفر» ---------- */
  function updateResumeUI(data) {
    saved = data || null;

    if (resumeHero) {
      if (saved) {
        resumeHero.hidden = false;
        resumeHero.setAttribute("data-target", saved.id);
        if (resumeHeroLabel) {
          resumeHeroLabel.textContent =
            "ادامه از " + (saved.step || "آخرین توقف") + " — " + (saved.title || "");
        }
      } else {
        resumeHero.hidden = true;
        resumeHero.removeAttribute("data-target");
      }
    }

    if (drawerResume) {
      if (saved) {
        drawerResume.hidden = false;
        drawerResume.setAttribute("data-target", saved.id);
        var chipTitle = $(".resume-chip__title", drawerResume);
        if (chipTitle) {
          var stepAndTitle = (saved.step || "") + " • " + (saved.title || "");
          chipTitle.textContent = stepAndTitle.replace(/^ • /, "");
        }
        drawerResume.setAttribute(
          "aria-label",
          "ادامه از آخرین توقف: " + (saved.step || "") + " " + (saved.title || "")
        );
      } else {
        drawerResume.hidden = true;
        drawerResume.removeAttribute("data-target");
      }
    }

    $$(".layer-menu__badge").forEach(function (badge) {
      badge.hidden = true;
    });

    if (saved) {
      var link = $('.layer-menu__link[data-layer-link="' + saved.id + '"]');
      if (link) {
        var badge = $(".layer-menu__badge", link);
        if (badge) badge.hidden = false;
      }
    }
  }

  /* ---------- حرکت نرم میان ایستگاه‌ها ---------- */
  function scrollBehavior() {
    return prefersReducedMotion.matches ? "auto" : "smooth";
  }

  function scrollToId(id, instant) {
    var target = document.getElementById(id);
    if (!target) return;

    target.scrollIntoView({
      behavior: instant ? "auto" : scrollBehavior(),
      block: "start"
    });

    try {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, "", "#" + id);
      }
    } catch (error) {
      /* در برخی مرورگرها با file:// ممکن است خطا بدهد؛ اهمیتی ندارد */
    }
  }

  function jumpInstantly(id) {
    var target = document.getElementById(id);
    if (!target) return;
    try {
      target.scrollIntoView({ behavior: "instant", block: "start" });
    } catch (error) {
      target.scrollIntoView(true);
    }
  }

  /* ---------- کشوی فهرست ---------- */
  var lastFocusedBeforeDrawer = null;

  function drawerIsOpen() {
    return drawer && drawer.classList.contains("is-open");
  }

  function openDrawer() {
    if (!drawer || drawerIsOpen()) return;
    lastFocusedBeforeDrawer = document.activeElement;

    drawer.classList.add("is-open");
    drawer.setAttribute("aria-hidden", "false");
    body.classList.add("drawer-open");
    if (drawerToggle) drawerToggle.setAttribute("aria-expanded", "true");

    window.requestAnimationFrame(function () {
      if (drawerPanel) drawerPanel.focus({ preventScroll: true });
    });
  }

  function closeDrawer(returnFocus) {
    if (!drawer || !drawerIsOpen()) return;

    drawer.classList.remove("is-open");
    drawer.setAttribute("aria-hidden", "true");
    body.classList.remove("drawer-open");
    if (drawerToggle) drawerToggle.setAttribute("aria-expanded", "false");

    if (returnFocus !== false && lastFocusedBeforeDrawer && typeof lastFocusedBeforeDrawer.focus === "function") {
      lastFocusedBeforeDrawer.focus({ preventScroll: true });
    }
  }

  function trapDrawerFocus(event) {
    if (event.key !== "Tab" || !drawerIsOpen() || !drawerPanel) return;

    var focusable = $$(
      'a[href], button:not([disabled]), summary, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      drawerPanel
    ).filter(function (el) {
      return !el.hidden && el.offsetParent !== null;
    });

    if (!focusable.length) {
      event.preventDefault();
      drawerPanel.focus();
      return;
    }

    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    var active = document.activeElement;

    if (event.shiftKey) {
      if (active === first || active === drawerPanel || !drawerPanel.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ---------- حالت مطالعهٔ متمرکز ---------- */
  var activeStop = hero;

  function focusModeIsOn() {
    return body.classList.contains("focus-mode");
  }

  function enterFocusMode() {
    if (focusModeIsOn()) return;

    var targetId;
    if (activeStop && activeStop.classList.contains("layer")) {
      targetId = activeStop.id;
    } else {
      targetId = lastLayerId || "gate";
    }

    closeDrawer(false);
    body.classList.add("focus-mode");
    if (focusToggle) focusToggle.setAttribute("aria-pressed", "true");
    if (focusBar) focusBar.setAttribute("aria-hidden", "false");

    window.requestAnimationFrame(function () {
      jumpInstantly(targetId);
      updateScrollState();
    });
  }

  function exitFocusMode() {
    if (!focusModeIsOn()) return;

    var targetId = activeStop && activeStop.classList.contains("layer")
      ? activeStop.id
      : (lastLayerId || "gate");

    body.classList.remove("focus-mode");
    if (focusToggle) focusToggle.setAttribute("aria-pressed", "false");
    if (focusBar) focusBar.setAttribute("aria-hidden", "true");

    window.requestAnimationFrame(function () {
      jumpInstantly(targetId);
      updateScrollState();
      if (focusToggle) focusToggle.focus({ preventScroll: true });
    });
  }

  function toggleFocusMode() {
    if (focusModeIsOn()) {
      exitFocusMode();
    } else {
      enterFocusMode();
    }
  }

  /* ---------- وضعیت فعال، حافظه و نوارهای پیشرفت ---------- */
  var activeStopId = null;
  var scrollTicking = false;

  function setActiveStop(stop) {
    if (!stop) return;

    var order = stops.indexOf(stop);
    var isLayer = stop.classList.contains("layer");

    if (stop.id !== activeStopId) {
      var previousId = activeStopId;
      activeStopId = stop.id;
      activeStop = stop;

      body.setAttribute("data-group", stop.getAttribute("data-group") || "void");
      body.setAttribute("data-theme", stop.getAttribute("data-theme") || "");

      if (isLayer) {
        lastLayerId = stop.id;

        // فقط وقتی طبقه عوض می‌شود، در حافظه بنویس
        if (previousId !== stop.id) {
          var stored = writeSaved(stop);
          if (stored) updateResumeUI(stored);
        }
      } else if (stop === hero) {
        // در آغاز سفر، آخرین توقف ذخیره‌شده پاک نمی‌شود
        var existing = readSaved();
        if (existing) updateResumeUI(existing);
      }

      updateDock(stop);
      updateRail(stop, order, isLayer);
      updateMenuState(stop, isLayer);
    }
  }

  function updateDock(stop) {
    if (dockStep) {
      if (stop === hero) {
        dockStep.textContent = "آستانه • آغاز سفر";
      } else if (stop === finale) {
        dockStep.textContent = "پایان سفر • رهایی";
      } else {
        dockStep.textContent = stopStep(stop) + " • " + "از ۹ طبقه";
      }
    }

    if (dockTitle) dockTitle.textContent = stop === finale ? "ستارگان" : stopTitle(stop);

    var position = stops.indexOf(stop);
    var fraction = stops.length > 1 ? Math.max(0, Math.min(1, position / (stops.length - 1))) : 0;
    if (dockFill) dockFill.style.transform = "scaleX(" + fraction.toFixed(4) + ")";

    if (mobileDock) {
      mobileDock.setAttribute(
        "aria-label",
        "باز کردن فهرست طبقات. اکنون: " + stopStep(stop) + "، " + stopTitle(stop)
      );
    }
  }

  function updateRail(stop, order, isLayer) {
    if (!progressRail) return;

    var fraction = 0;
    if (stop === finale) {
      fraction = 1;
    } else if (isLayer) {
      var layerPosition = layers.indexOf(stop);
      fraction = layers.length > 1 ? layerPosition / (layers.length - 1) : 0;
    }

    progressRail.style.setProperty("--rail-progress", fraction.toFixed(4));

    $$(".rail-dot", progressRail).forEach(function (dot) {
      var targetId = dot.getAttribute("data-rail-target");
      var targetPosition = stops.findIndex(function (item) {
        return item.id === targetId;
      });
      var isActive = targetId === stop.id;
      var isDone = targetPosition > -1 && targetPosition < order;

      dot.classList.toggle("is-active", isActive);
      dot.classList.toggle("is-done", isDone && !isActive);

      if (isActive) {
        dot.setAttribute("aria-current", "location");
      } else {
        dot.removeAttribute("aria-current");
      }
    });
  }

  function updateMenuState(stop, isLayer) {
    $$(".layer-menu__link").forEach(function (link) {
      var isActive = link.getAttribute("data-layer-link") === stop.id;
      link.classList.toggle("is-active", isActive);
      if (isActive) {
        link.setAttribute("aria-current", "location");
      } else {
        link.removeAttribute("aria-current");
      }
    });
  }

  function updateScrollState() {
    var scrollY = window.pageYOffset || document.documentElement.scrollTop || 0;
    var viewport = window.innerHeight || document.documentElement.clientHeight || 0;
    var doc = document.documentElement;
    var maxScroll = Math.max(0, doc.scrollHeight - viewport);

    if (header) {
      header.classList.toggle("is-scrolled", scrollY > 24);
    }

    if (readProgress) {
      var pageFraction = maxScroll > 0 ? Math.min(1, Math.max(0, scrollY / maxScroll)) : 0;
      readProgress.style.transform = "scaleX(" + pageFraction.toFixed(4) + ")";
    }

    // ایستگاه فعال: نقطه‌ای کمی بالاتر از میانهٔ صفحه
    // در حالت تمرکز، آغاز و پایان پنهان‌اند؛ پس فقط ایستگاه‌های قابل‌مشاهده را می‌سنجیم
    var visibleStops = stops.filter(function (stop) {
      return stop.getClientRects().length > 0;
    });
    if (!visibleStops.length) return;

    var probe = scrollY + viewport * 0.42;
    var current = visibleStops[0];

    for (var i = 0; i < visibleStops.length; i++) {
      var rect = visibleStops[i].getBoundingClientRect();
      var top = rect.top + scrollY;
      if (top <= probe) {
        current = visibleStops[i];
      } else {
        break;
      }
    }

    // اگر به انتهای صفحه رسیدیم، آخرین ایستگاهِ قابل‌مشاهده فعال است
    if (maxScroll > 0 && maxScroll - scrollY < 6) {
      current = visibleStops[visibleStops.length - 1];
    }

    setActiveStop(current);
  }

  function requestScrollUpdate() {
    if (scrollTicking) return;
    scrollTicking = true;
    window.requestAnimationFrame(function () {
      scrollTicking = false;
      updateScrollState();
    });
  }

  /* ---------- ذرات آتش و ستارگان ---------- */
  function createEmbers() {
    var wrap = $("#embers");
    if (!wrap) return;

    var count = window.innerWidth < 700 ? 12 : 22;
    var fragment = document.createDocumentFragment();

    for (var i = 0; i < count; i++) {
      var ember = document.createElement("span");
      ember.className = "ember";
      ember.setAttribute("aria-hidden", "true");
      ember.style.setProperty("--x", (Math.random() * 100).toFixed(2) + "%");
      ember.style.setProperty("--s", (2 + Math.random() * 4).toFixed(2) + "px");
      ember.style.setProperty("--d", (10 + Math.random() * 12).toFixed(1) + "s");
      ember.style.setProperty("--delay", (-Math.random() * 22).toFixed(1) + "s");
      ember.style.setProperty("--drift", (-50 + Math.random() * 100).toFixed(0) + "px");
      fragment.appendChild(ember);
    }

    wrap.appendChild(fragment);
  }

  function createStars() {
    var wrap = $("#finale-stars");
    if (!wrap) return;

    var count = window.innerWidth < 700 ? 52 : 96;
    var fragment = document.createDocumentFragment();

    for (var i = 0; i < count; i++) {
      var star = document.createElement("span");
      var variant = i % 13 === 0 ? " star--gold" : (i % 8 === 0 ? " star--blue" : "");
      star.className = "star" + variant;
      star.setAttribute("aria-hidden", "true");
      star.style.setProperty("--x", (Math.random() * 100).toFixed(2) + "%");
      star.style.setProperty("--y", (Math.random() * 86).toFixed(2) + "%");
      star.style.setProperty("--s", (1 + Math.random() * 2.1).toFixed(2) + "px");
      star.style.setProperty("--o", (0.35 + Math.random() * 0.6).toFixed(2));
      star.style.setProperty("--t", (2.8 + Math.random() * 4.5).toFixed(1) + "s");
      star.style.setProperty("--delay", (-Math.random() * 7).toFixed(1) + "s");
      fragment.appendChild(star);
    }

    wrap.appendChild(fragment);
  }

  /* ---------- انیمیشن ظهور هنگام اسکرول ---------- */
  function setupReveal() {
    var revealElements = $$(".reveal");
    if (!revealElements.length) return;

    var reduce = prefersReducedMotion.matches || !("IntersectionObserver" in window);

    if (reduce) {
      revealElements.forEach(function (el) {
        el.classList.add("is-visible");
      });
      return;
    }

    var observer = new IntersectionObserver(
      function (entries, obs) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          obs.unobserve(entry.target);
        });
      },
      {
        root: null,
        rootMargin: "0px 0px -7% 0px",
        threshold: 0.08
      }
    );

    revealElements.forEach(function (el) {
      observer.observe(el);
    });

    // اگر کاربر بعداً «کاهش حرکت» را فعال کرد
    if (prefersReducedMotion.addEventListener) {
      prefersReducedMotion.addEventListener("change", function (event) {
        if (!event.matches) return;
        revealElements.forEach(function (el) {
          el.classList.add("is-visible");
        });
      });
    }
  }

  /* ---------- برچسب «گشودن / بستن» برای جزئیات بیشتر ---------- */
  function setupDetails() {
    $$("details.deep-dive").forEach(function (details) {
      var label = $(".deep-dive__toggle > span:first-child", details);
      if (!label) return;

      function sync() {
        label.textContent = details.open ? "بستن" : "گشودن";
      }

      details.addEventListener("toggle", sync);
      sync();
    });
  }

  /* ---------- رویدادها ---------- */
  var drawerToggleHandler = function () {
    if (drawerIsOpen()) {
      closeDrawer();
    } else {
      openDrawer();
    }
  };
  if (drawerToggle) drawerToggle.addEventListener("click", drawerToggleHandler);
  if (mobileDock) mobileDock.addEventListener("click", openDrawer);
  if (drawerPanel) drawerPanel.addEventListener("keydown", trapDrawerFocus);

  if (focusToggle) focusToggle.addEventListener("click", toggleFocusMode);
  if (focusExit) focusExit.addEventListener("click", exitFocusMode);

  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || !target.closest) return;

    var closeTrigger = target.closest("[data-drawer-close]");
    if (closeTrigger) {
      closeDrawer();
      return;
    }

    var scrollLink = target.closest("a[data-scroll]");
    if (scrollLink) {
      var href = scrollLink.getAttribute("href") || "";
      if (href.charAt(0) === "#") {
        event.preventDefault();
        closeDrawer(false);
        scrollToId(href.slice(1), false);
      }
      return;
    }

    var targetButton = target.closest("[data-target]");
    if (targetButton) {
      var destination = targetButton.getAttribute("data-target");
      if (destination) {
        closeDrawer(false);
        scrollToId(destination, false);
      }
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" || event.key === "Esc") {
      if (drawerIsOpen()) {
        closeDrawer();
      } else if (focusModeIsOn()) {
        exitFocusMode();
      }
    }
  });

  window.addEventListener("scroll", requestScrollUpdate, { passive: true });
  window.addEventListener("resize", requestScrollUpdate);

  window.addEventListener("hashchange", function () {
    // اگر کاربر از دکمه‌های مرورگر یا لینک مستقیم استفاده کرد
    requestScrollUpdate();
  });

  /* ---------- اجرا ---------- */
  buildMenu();
  buildRail();
  buildPagers();
  createEmbers();
  createStars();
  updateResumeUI(saved);
  setupReveal();
  setupDetails();
  updateScrollState();

  // پس از بارگذاری فونت‌ها، موقعیت‌ها ممکن است کمی جابه‌جا شوند
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      updateScrollState();
    });
  }

  window.addEventListener("load", function () {
    updateScrollState();
  });
})();
