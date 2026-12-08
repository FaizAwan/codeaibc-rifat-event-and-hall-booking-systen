/* ==========================================================================
   EventHall: shared behaviour
   Data layer (localStorage) is separated from UI wiring.
   ========================================================================== */
(function () {
  "use strict";

  /* ---------- Config ---------- */
  var STORE_KEY = "eventhall:v1:bookings";
  var HALLS = {
    "royal-orchid": { name: "Royal Orchid Banquet", seated: 600, price: 45000, href: "halls.html#hall-royal-orchid", type: "Wedding" },
    "skyline":      { name: "Skyline Conference Hall", seated: 250, price: 30000, href: "halls.html#hall-skyline", type: "Conference" },
    "garden":       { name: "Garden Pavilion", seated: 350, price: 38000, href: "halls.html#hall-garden", type: "Open air" },
    "lakeside":     { name: "Lakeside Workshop Studio", seated: 60, price: 12000, href: "halls.html#hall-lakeside", type: "Workshop" },
    "velvet":       { name: "Velvet Lounge", seated: 120, price: 22000, href: "halls.html#hall-velvet", type: "Engagement" },
    "heritage":     { name: "Heritage Courtyard", seated: 450, price: 52000, href: "halls.html#hall-heritage", type: "Banquet" }
  };
  var ADDON_PRICES = {
    catering: { label: "Catering", perGuest: 450 },
    decoration: { label: "Decoration", flat: 15000 },
    sound: { label: "Sound System", flat: 4500 },
    projector: { label: "Projector", flat: 2500 },
    parking: { label: "Parking", flat: 3000 },
    cleaning: { label: "Extra cleaning", flat: 2000 }
  };
  var GST_RATE = 0.18;
  var SLOT_LABELS = {
    morning: "Morning (9:00 AM – 1:00 PM)",
    afternoon: "Afternoon (2:00 PM – 6:00 PM)",
    evening: "Evening (7:00 PM – 11:00 PM)",
    fullday: "Full Day (9:00 AM – 11:00 PM)"
  };
  var STATUS_ORDER = { Pending: 0, Confirmed: 1, Cancelled: 2 };

  /* ---------- Utilities ---------- */
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function inr(n) {
    return "₹" + Math.round(n).toLocaleString("en-IN");
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function announce(message) {
    var region = $("#live-region");
    if (!region) {
      region = document.createElement("div");
      region.id = "live-region";
      region.className = "visually-hidden";
      region.setAttribute("aria-live", "polite");
      document.body.appendChild(region);
    }
    region.textContent = "";
    setTimeout(function () { region.textContent = message; }, 50);
  }

  function formatDate(iso) {
    if (!iso) return "";
    var d = new Date(iso + "T00:00:00");
    return isNaN(d) ? iso : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }
  function slotLabel(slot) {
    return SLOT_LABELS[slot] || slot;
  }
  function todayIso() {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  /* ---------- Data layer (localStorage) ---------- */
  var Store = {
    read: function () {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw); // throws on corruption; caller handles
      return Array.isArray(parsed) ? parsed.filter(function (b) { return b && typeof b === "object" && b.id; }) : [];
    },
    safeRead: function () {
      try { return { ok: true, list: Store.read() }; }
      catch (e) { return { ok: false, list: [] }; }
    },
    write: function (list) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(list)); return true; }
      catch (e) { return false; }
    },
    add: function (booking) {
      var list = Store.safeRead().list;
      list.unshift(booking);
      return Store.write(list);
    },
    update: function (id, patch) {
      var list = Store.safeRead().list.map(function (b) {
        return b.id === id ? Object.assign({}, b, patch) : b;
      });
      return Store.write(list);
    },
    remove: function (id) {
      return Store.write(Store.safeRead().list.filter(function (b) { return b.id !== id; }));
    },
    get: function (id) {
      return Store.safeRead().list.filter(function (b) { return b.id === id; })[0] || null;
    }
  };

  function makeRef() {
    var n = Math.floor(Math.random() * 90000) + 10000;
    return "EH-2025-" + n;
  }

  function priceBreakdown(hallKey, guests, addons) {
    var hall = HALLS[hallKey] || { name: "", price: 0 };
    var lines = [{ label: hall.name + " (1 slot)", amount: hall.price }];
    var subtotal = hall.price;
    (addons || []).forEach(function (key) {
      var a = ADDON_PRICES[key];
      if (!a) return;
      var amount = a.perGuest ? a.perGuest * guests : a.flat;
      var label = a.perGuest ? a.label + " (" + guests + " guests x " + inr(a.perGuest) + ")" : a.label;
      lines.push({ label: label, amount: amount });
      subtotal += amount;
    });
    var gst = Math.round(subtotal * GST_RATE);
    return { lines: lines, subtotal: subtotal, gst: gst, total: subtotal + gst };
  }

  /* ---------- Button busy helper ---------- */
  function setBusy(btn, busy) {
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.dataset.label || btn.textContent;
      btn.classList.add("btn--loading");
      btn.setAttribute("aria-disabled", "true");
      btn.disabled = true;
    } else {
      btn.classList.remove("btn--loading");
      btn.removeAttribute("aria-disabled");
      btn.disabled = false;
    }
  }

  /* ---------- Modal (focus trap + Escape + focus return) ---------- */
  var Modal = (function () {
    var lastTrigger = null;
    function getFocusable(root) {
      return $$("a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex='-1'])", root);
    }
    function open(modal, trigger) {
      lastTrigger = trigger || document.activeElement;
      modal.hidden = false;
      document.body.classList.add("no-scroll");
      var first = getFocusable(modal)[0];
      if (first) first.focus();
    }
    function close(modal) {
      modal.hidden = true;
      document.body.classList.remove("no-scroll");
      if (lastTrigger && typeof lastTrigger.focus === "function") lastTrigger.focus();
    }
    document.addEventListener("keydown", function (e) {
      var modal = $(".modal:not([hidden])");
      if (!modal) return;
      if (e.key === "Escape") { close(modal); return; }
      if (e.key === "Tab") {
        var items = getFocusable(modal);
        if (!items.length) return;
        var first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    document.addEventListener("click", function (e) {
      var closer = e.target.closest("[data-close-modal]");
      if (closer) close(closer.closest(".modal"));
      if (e.target.classList && e.target.classList.contains("modal")) close(e.target);
    });
    return { open: open, close: close };
  })();

  /* ---------- Toast ---------- */
  function toast(message, kind) {
    var el = document.createElement("div");
    el.className = "toast toast--" + (kind || "success");
    el.setAttribute("role", "status");
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add("is-leaving"); }, 2600);
    setTimeout(function () { el.remove(); }, 3000);
  }

  /* ---------- Page: booking form ---------- */
  function initBookingPage() {
    var form = $("#booking-form");
    if (!form) return;

    var hallSelect = $("#hall");
    var dateInput = $("#event-date");
    var guestsInput = $("#guests");
    var submitBtn = $("#submit-btn");

    // Minimum date = today
    if (dateInput) {
      dateInput.min = todayIso();
    }

    // Preselect hall from ?hall=
    var params = new URLSearchParams(window.location.search);
    var wanted = params.get("hall");
    if (hallSelect && wanted && HALLS[wanted]) hallSelect.value = wanted;
    if (hallSelect && !hallSelect.value) hallSelect.value = "royal-orchid";

    function refreshPreview() {
      var key = hallSelect ? hallSelect.value : "";
      var hall = HALLS[key];
      var title = $(".hall-preview__body h3");
      var sub = $(".hall-preview__body p");
      if (hall && title) title.textContent = hall.name;
      if (hall && sub) sub.textContent = hall.name.split(" ")[0] + " · Up to " + hall.seated + " seated";
      refreshSummary();
    }

    function selectedAddons() {
      return $$("input[name='addon']:checked", form).map(function (c) { return c.value; });
    }

    function refreshSummary() {
      var key = hallSelect ? hallSelect.value : "royal-orchid";
      var guests = parseInt(guestsInput && guestsInput.value, 10) || 0;
      var breakdown = priceBreakdown(key, guests, selectedAddons());
      var list = $(".price-summary ul");
      if (list) {
        list.innerHTML = breakdown.lines.map(function (l) {
          return "<li><span>" + esc(l.label) + "</span><span>" + inr(l.amount) + "</span></li>";
        }).join("") +
          "<li><span>Subtotal</span><span>" + inr(breakdown.subtotal) + "</span></li>" +
          "<li><span>GST (18%)</span><span>" + inr(breakdown.gst) + "</span></li>";
      }
      var total = $(".price-summary .total span:last-child");
      if (total) total.textContent = inr(breakdown.total);
    }

    if (hallSelect) hallSelect.addEventListener("change", refreshPreview);
    if (guestsInput) guestsInput.addEventListener("input", refreshSummary);
    $$("input[name='addon']", form).forEach(function (c) { c.addEventListener("change", refreshSummary); });

    // Calendar: clicking a free day fills the date field
    var calendar = $("#calendar");
    if (calendar) {
      calendar.addEventListener("click", function (e) {
        var day = e.target.closest(".day.is-free");
        if (!day) return;
        var num = parseInt(day.textContent, 10);
        var now = new Date();
        var d = new Date(now.getFullYear(), now.getMonth(), num);
        if (dateInput) {
          dateInput.value = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
          dateInput.dispatchEvent(new Event("change"));
        }
        $$(".calendar .day.is-selected").forEach(function (x) { x.classList.remove("is-selected"); });
        day.classList.add("is-selected");
        day.setAttribute("aria-pressed", "true");
      });
      calendar.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          if (e.target.classList.contains("is-free")) { e.preventDefault(); e.target.click(); }
        }
      });
    }

    // Prefill if returning from an edit
    var editId = params.get("edit");
    if (editId) {
      var existing = Store.get(editId);
      if (existing) {
        if (hallSelect) hallSelect.value = existing.hall;
        if (dateInput) dateInput.value = existing.date;
        if (guestsInput) guestsInput.value = existing.guests;
        var nameInput = $("#event-name"); if (nameInput) nameInput.value = existing.eventName;
        var typeSel = $("#event-type"); if (typeSel) typeSel.value = existing.eventType;
        var slot = $("input[name='slot'][value='" + existing.slot + "']");
        if (slot) slot.checked = true;
        (existing.addons || []).forEach(function (k) {
          var c = $("input[name='addon'][value='" + k + "']");
          if (c) c.checked = true;
        });
        var fullName = $("#full-name"); if (fullName) fullName.value = existing.name;
        var email = $("#email"); if (email) email.value = existing.email;
        var phone = $("#phone"); if (phone) phone.value = existing.phone;
      }
    }

    // Reset: confirm if the user has typed something
    var resetBtn = $("[data-reset-form]");
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        var dirty = $$("input[type=text], input[type=email], input[type=tel], input[type=number], textarea", form)
          .some(function (i) { return i.value.trim() !== ""; });
        if (dirty && !window.confirm("Clear everything you have entered in this form?")) return;
        form.reset();
        refreshPreview();
        clearErrors();
        toast("Form cleared", "info");
      });
    }

    function clearErrors() {
      $$(".field", form).forEach(function (f) { f.classList.remove("has-error"); });
      $$(".error-msg", form).forEach(function (m) { m.textContent = m.dataset.default || m.textContent; });
      var terms = $("#terms-err"); if (terms) terms.style.display = "none";
    }

    function setError(input, message) {
      if (!input) return;
      var wrap = input.closest(".field");
      var msg = wrap ? $(".error-msg", wrap) : null;
      if (msg) {
        if (!msg.dataset.default) msg.dataset.default = msg.textContent;
        msg.textContent = message;
        msg.style.display = "block";
      }
      if (wrap) wrap.classList.add("has-error");
      input.setAttribute("aria-invalid", "true");
    }

    function validate() {
      clearErrors();
      var firstBad = null;
      function bad(el, msg) { setError(el, msg); if (!firstBad) firstBad = el; }

      var type = $("#event-type");
      if (type && !type.value) bad(type, "Please choose an event type.");

      var name = $("#event-name");
      if (name && name.value.trim().length < 3) bad(name, "Event name must be at least 3 characters.");

      var guests = guestsInput;
      var g = parseInt(guests && guests.value, 10);
      if (guests && (isNaN(g) || g < 10 || g > 1000)) bad(guests, "Guest count must be between 10 and 1000.");

      var key = hallSelect ? hallSelect.value : "";
      if (hallSelect && !key) bad(hallSelect, "Please select a hall.");
      if (key && HALLS[key] && !isNaN(g) && g > HALLS[key].seated) {
        bad(guests, "This hall seats " + HALLS[key].seated + " guests. Please lower the count or choose a larger hall.");
      }

      if (dateInput) {
        var picked = dateInput.value ? new Date(dateInput.value + "T00:00:00") : null;
        if (!picked || isNaN(picked) || dateInput.value < todayIso()) bad(dateInput, "Please choose a valid future date.");
      }

      var slotChecked = $("input[name='slot']:checked", form);
      if (!slotChecked) {
        var firstSlot = $("input[name='slot']", form);
        bad(firstSlot, "Please choose a time slot.");
      }

      var fullName = $("#full-name");
      if (fullName && fullName.value.trim().length < 2) bad(fullName, "Please enter your full name.");

      var email = $("#email");
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) bad(email, "Enter a valid email address (name@example.com).");

      var phone = $("#phone");
      if (phone && !/^[0-9]{10}$/.test(phone.value.trim())) bad(phone, "The phone number must be 10 digits.");

      var terms = $("input[name='terms']", form);
      if (terms && !terms.checked) {
        var te = $("#terms-err"); if (te) te.style.display = "block";
        if (!firstBad) firstBad = terms;
      }

      if (firstBad) firstBad.focus();
      return !firstBad;
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (submitBtn && submitBtn.disabled) return;
      if (!validate()) {
        announce("Please fix the highlighted fields.");
        return;
      }
      setBusy(submitBtn, true);

      var key = hallSelect.value;
      var guests = parseInt(guestsInput.value, 10);
      var addons = selectedAddons();
      var breakdown = priceBreakdown(key, guests, addons);
      var editing = params.get("edit");
      var booking = {
        id: editing || makeRef(),
        status: "Pending",
        eventType: $("#event-type").value,
        eventName: $("#event-name").value.trim(),
        description: ($("#event-desc") || {}).value || "",
        hall: key,
        hallName: HALLS[key].name,
        date: dateInput.value,
        slot: $("input[name='slot']:checked", form).value,
        guests: guests,
        addons: addons,
        name: $("#full-name").value.trim(),
        email: $("#email").value.trim(),
        phone: $("#phone").value.trim(),
        company: ($("#company") || {}).value || "",
        total: breakdown.total,
        createdAt: new Date().toISOString()
      };

      setTimeout(function () {
        var ok = editing ? Store.update(editing, booking) : Store.add(booking);
        if (!ok) {
          setBusy(submitBtn, false);
          toast("Could not save your request. Storage may be full or blocked.", "error");
          return;
        }
        window.location.href = "confirmation.html?id=" + encodeURIComponent(booking.id);
      }, 500);
    });

    refreshPreview();
  }

  /* ---------- Page: confirmation ---------- */
  function initConfirmationPage() {
    var summary = $("#summary-title");
    if (!summary) return;
    var params = new URLSearchParams(window.location.search);
    var id = params.get("id");
    var list = Store.safeRead().list;
    var booking = id ? Store.get(id) : list[0];
    var card = summary.closest(".card");
    if (!booking) {
      if (card) card.innerHTML = '<div class="card__body"><p>No recent booking was found on this device. <a href="book.html">Send a new request</a>.</p></div>';
      var ref = $(".ref-code"); if (ref) ref.textContent = "Not available";
      return;
    }
    var ref2 = $(".ref-code"); if (ref2) ref2.textContent = booking.id;
    var dl = $("dl", card);
    if (dl) {
      var breakdown = priceBreakdown(booking.hall, booking.guests, booking.addons);
      dl.innerHTML =
        "<div><dt>Event</dt><dd>" + esc(booking.eventName) + " (" + esc(booking.eventType) + ")</dd></div>" +
        "<div><dt>Hall</dt><dd>" + esc(booking.hallName) + "</dd></div>" +
        "<div><dt>Date</dt><dd>" + esc(formatDate(booking.date)) + "</dd></div>" +
        "<div><dt>Slot</dt><dd>" + esc(slotLabel(booking.slot)) + "</dd></div>" +
        "<div><dt>Guests</dt><dd>" + esc(booking.guests) + "</dd></div>" +
        "<div><dt>Add-ons</dt><dd>" + esc((booking.addons || []).map(function (k) { return ADDON_PRICES[k] ? ADDON_PRICES[k].label : k; }).join(", ") || "None") + "</dd></div>" +
        "<div><dt>Estimated total</dt><dd>" + inr(breakdown.total) + " (incl. GST)</dd></div>";
    }
    var img = $(".summary-thumb img");
    if (img && booking.hallName) img.alt = booking.hallName + " hall thumbnail";
  }

  /* ---------- Page: halls listing (filters) ---------- */
  function initHallFilters() {
    var bar = $(".filter-bar");
    if (!bar) return;
    var cards = $$(".grid .card--photo");
    var countEl = $(".results-bar strong");
    var emptyEl = null;

    function apply() {
      var type = ($("#f-type") || {}).value || "";
      var min = parseInt(($("#f-cap-min") || {}).value, 10);
      var max = parseInt(($("#f-cap-max") || {}).value, 10);
      var priceSel = ($("#f-price") || {}).value || "";
      var amenities = $$("input[name='amenity']:checked", bar).map(function (c) { return c.value; });
      var shown = 0;

      cards.forEach(function (card) {
        var tag = ($(".card__tag", card) || {}).textContent || "";
        var seatedText = ($(".card__meta span:last-child", card) || {}).textContent || "";
        var seated = parseInt((seatedText.match(/\d+/) || [0])[0], 10);
        var priceText = ($(".card__price", card) || {}).textContent || "";
        var price = parseInt(priceText.replace(/[^\d]/g, ""), 10) || 0;
        var chips = $$(".chip", card).map(function (c) { return c.textContent.toLowerCase(); }).join(" ");

        var ok = true;
        if (type && tag.toLowerCase() !== type.toLowerCase() && !(type === "Wedding" && tag === "Banquet")) ok = false;
        if (!isNaN(min) && min > 0 && seated < min) ok = false;
        if (!isNaN(max) && max > 0 && seated > max) ok = false;
        if (priceSel === "Up to ₹25,000" && price > 25000) ok = false;
        if (priceSel === "₹25,000 to ₹40,000" && (price < 25000 || price > 40000)) ok = false;
        if (priceSel === "Above ₹40,000" && price <= 40000) ok = false;
        amenities.forEach(function (a) { if (chips.indexOf(a) === -1 && !(a === "wifi" && chips.indexOf("wi-fi") !== -1)) ok = false; });

        card.hidden = !ok;
        if (ok) shown++;
      });

      if (countEl) countEl.textContent = shown + " halls";
      if (!emptyEl) {
        emptyEl = document.createElement("div");
        emptyEl.className = "empty-state";
        emptyEl.setAttribute("aria-live", "polite");
        emptyEl.innerHTML = '<h3 style="margin:0">No halls match these filters</h3><p>Try widening the capacity or price range.</p><button type="button" class="btn btn--secondary" data-clear-filters>Clear filters</button>';
        var grid = $(".grid--3");
        if (grid) grid.after(emptyEl);
      }
      emptyEl.hidden = shown !== 0;
    }

    bar.addEventListener("change", apply);
    bar.addEventListener("input", apply);
    bar.addEventListener("submit", function (e) { e.preventDefault(); apply(); });
    document.addEventListener("click", function (e) {
      if (e.target.closest("[data-clear-filters]")) {
        bar.reset();
        apply();
      }
    });
    apply();
  }

  /* ---------- Page: owner dashboard ---------- */
  function initDashboard() {
    var root = $("#bookings-body");
    if (!root) return;

    var loadingEl = $(".dash-state[data-state='loading']");
    var errorEl = $(".dash-state[data-state='error']");
    var statsWrap = $("#dash-stats");
    var tableBody = $("#bookings-body");
    var cardsWrap = $("#bookings-cards");
    var countEl = $("#bookings-count");
    var emptyEl = $("#bookings-empty");
    var statusSel = $("#status-filter");
    var sortSel = $("#sort-by");
    var resetBtn = $("#reset-filters");
    var hallsWrap = $("#dash-halls");
    var modal = $("#confirm-modal");
    var okBtn = $("#confirm-ok");
    var pending = null;
    var loaded = false;

    function statusBadge(status) {
      var cls = status === "Confirmed" ? "success" : status === "Cancelled" ? "error" : "warning";
      return "<span class='badge badge--" + cls + "'>" + esc(status) + "</span>";
    }

    function actionButtons(b) {
      var cancel = b.status === "Cancelled" ? "" :
        "<button type='button' class='btn btn--ghost btn--sm' data-action='cancel' data-id='" + esc(b.id) + "' aria-label='Cancel booking " + esc(b.id) + "'>Cancel</button>";
      return "<div class='row-actions'>" +
        "<button type='button' class='btn btn--secondary btn--sm' data-action='view' data-id='" + esc(b.id) + "' aria-label='View booking " + esc(b.id) + "'>View</button>" +
        "<a class='btn btn--ghost btn--sm' href='book.html?edit=" + encodeURIComponent(b.id) + "' aria-label='Edit booking " + esc(b.id) + "'>Edit</a>" +
        cancel +
        "<button type='button' class='btn btn--ghost btn--sm' data-action='delete' data-id='" + esc(b.id) + "' aria-label='Delete booking " + esc(b.id) + "'>Delete</button>" +
        "</div>";
    }

    function normaliseList(list) {
      return list.map(function (b) {
        return {
          id: String(b.id),
          status: STATUS_ORDER[b.status] !== undefined ? b.status : "Pending",
          name: b.name || "",
          eventType: b.eventType || "",
          eventName: b.eventName || "",
          hall: b.hall || "",
          hallName: b.hallName || (HALLS[b.hall] ? HALLS[b.hall].name : "Unknown hall"),
          date: b.date || "",
          slot: b.slot || "",
          createdAt: b.createdAt || "",
          addons: b.addons || [],
          guests: b.guests || 0,
          total: b.total || 0
        };
      });
    }

    function computeStats(list) {
      var today = todayIso();
      var weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      var upcoming = list.filter(function (b) { return b.status !== "Cancelled" && b.date >= today; }).length;
      var week = list.filter(function (b) { return new Date(b.createdAt).getTime() >= weekAgo; }).length;
      return { total: list.length, upcoming: upcoming, week: week };
    }

    function renderStats(list) {
      var s = computeStats(list);
      var set = function (key, val) {
        var el = $("[data-stat='" + key + "']", statsWrap);
        if (el) el.textContent = val;
      };
      set("total", s.total);
      set("upcoming", s.upcoming);
      set("week", s.week);
      set("halls", Object.keys(HALLS).length);
    }

    function renderHalls(list) {
      if (!hallsWrap) return;
      var today = todayIso();
      hallsWrap.innerHTML = Object.keys(HALLS).map(function (key) {
        var h = HALLS[key];
        var upcomingForHall = list.filter(function (b) {
          return b.hall === key && b.status !== "Cancelled" && b.date >= today;
        }).length;
        var status = upcomingForHall > 0 ? "Booked soon" : "Available";
        var cls = upcomingForHall > 0 ? "warning" : "success";
        return "<article class='dash-hall'>" +
          "<div class='dash-hall__top'><h3>" + esc(h.name) + "</h3><span class='badge badge--" + cls + "'>" + esc(status) + "</span></div>" +
          "<p class='muted'>" + esc(h.type) + " · Up to " + esc(h.seated) + " guests</p>" +
          "<p class='dash-hall__meta'>" + inr(h.price) + " per slot · " + upcomingForHall + " upcoming booking" + (upcomingForHall === 1 ? "" : "s") + "</p>" +
          "<div class='dash-hall__actions'>" +
          "<a class='btn btn--secondary btn--sm' href='" + esc(h.href) + "'>View hall</a>" +
          "<a class='btn btn--primary btn--sm' href='book.html?hall=" + encodeURIComponent(key) + "'>Book this hall</a>" +
          "</div></article>";
      }).join("");
    }

    function applyFilterAndSort(list) {
      var status = statusSel ? statusSel.value : "all";
      var sort = sortSel ? sortSel.value : "date-asc";
      var rows = list.filter(function (b) { return status === "all" || b.status === status; });
      rows.sort(function (a, b) {
        if (sort === "date-asc") return (a.date || "").localeCompare(b.date || "");
        if (sort === "date-desc") return (b.date || "").localeCompare(a.date || "");
        if (sort === "created-desc") return (b.createdAt || "").localeCompare(a.createdAt || "");
        if (sort === "status") return (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || (a.date || "").localeCompare(b.date || "");
        return 0;
      });
      return rows;
    }

    function renderRows(rows) {
      tableBody.innerHTML = rows.map(function (b) {
        return "<tr>" +
          "<th scope='row'>" + esc(b.id) + "</th>" +
          "<td>" + esc(b.name) + "</td>" +
          "<td>" + esc(b.eventType) + "</td>" +
          "<td>" + esc(b.hallName) + "</td>" +
          "<td>" + esc(formatDate(b.date)) + "</td>" +
          "<td>" + esc(slotLabel(b.slot)) + "</td>" +
          "<td>" + statusBadge(b.status) + "</td>" +
          "<td>" + actionButtons(b) + "</td>" +
          "</tr>";
      }).join("");
      cardsWrap.innerHTML = rows.map(function (b) {
        return "<article class='booking-card'>" +
          "<div class='booking-card__top'><strong>" + esc(b.id) + "</strong>" + statusBadge(b.status) + "</div>" +
          "<dl>" +
          "<div><dt>Customer</dt><dd>" + esc(b.name) + "</dd></div>" +
          "<div><dt>Event</dt><dd>" + esc(b.eventType) + "</dd></div>" +
          "<div><dt>Hall</dt><dd>" + esc(b.hallName) + "</dd></div>" +
          "<div><dt>Date</dt><dd>" + esc(formatDate(b.date)) + "</dd></div>" +
          "<div><dt>Slot</dt><dd>" + esc(slotLabel(b.slot)) + "</dd></div>" +
          "</dl>" + actionButtons(b) + "</article>";
      }).join("");
    }

    function render() {
      var read = Store.safeRead();
      if (!read.ok) {
        showState("error");
        return;
      }
      var list = normaliseList(read.list);
      renderStats(list);
      renderHalls(list);
      var rows = applyFilterAndSort(list);
      renderRows(rows);
      if (countEl) {
        countEl.textContent = rows.length === 0
          ? ""
          : "Showing " + rows.length + " of " + list.length + " booking" + (list.length === 1 ? "" : "s") + ".";
      }
      if (emptyEl) emptyEl.hidden = list.length !== 0;
      var tableWrap = $(".table-wrap");
      if (tableWrap) tableWrap.hidden = list.length === 0;
      cardsWrap.hidden = list.length === 0;
      if (list.length > 0 && rows.length === 0 && countEl) {
        countEl.textContent = "No bookings match this filter.";
      }
      showState("ready");
    }

    function showState(state) {
      if (loadingEl) loadingEl.hidden = state !== "loading";
      if (errorEl) errorEl.hidden = state !== "error";
      if (state === "ready") loaded = true;
    }

    function askConfirm(title, text, confirmLabel, onConfirm, trigger) {
      if (!modal) {
        if (window.confirm(title + "\n" + text)) onConfirm();
        return;
      }
      $("#confirm-title").textContent = title;
      $("#confirm-text").textContent = text;
      okBtn.textContent = confirmLabel;
      pending = onConfirm;
      Modal.open(modal, trigger);
    }

    // Event delegation for row and card actions
    function handleAction(e) {
      var btn = e.target.closest("[data-action]");
      if (!btn) return;
      var id = btn.getAttribute("data-id");
      var action = btn.getAttribute("data-action");
      var b = Store.get(id);
      if (!b) { toast("That booking no longer exists.", "error"); render(); return; }

      if (action === "view") {
        announce(b.id + ", " + b.hallName + ", " + formatDate(b.date) + ", " + b.status);
        toast(b.id + " · " + b.hallName + " · " + formatDate(b.date) + " · " + b.status, "info");
      }
      if (action === "cancel") {
        askConfirm(
          "Cancel this booking?",
          "Booking " + id + " for " + b.hallName + " on " + formatDate(b.date) + " will be marked as cancelled.",
          "Cancel booking",
          function () {
            if (Store.update(id, { status: "Cancelled" })) {
              render();
              toast("Booking " + id + " cancelled", "success");
              announce("Booking " + id + " cancelled");
            } else {
              toast("Could not update the booking. Storage may be blocked.", "error");
            }
          },
          btn
        );
      }
      if (action === "delete") {
        askConfirm(
          "Delete this booking?",
          "Booking " + id + " will be permanently removed from this device.",
          "Delete booking",
          function () {
            if (Store.remove(id)) {
              render();
              toast("Booking " + id + " deleted", "success");
              announce("Booking " + id + " deleted");
            } else {
              toast("Could not delete the booking. Storage may be blocked.", "error");
            }
          },
          btn
        );
      }
    }

    if (tableBody) tableBody.addEventListener("click", handleAction);
    if (cardsWrap) cardsWrap.addEventListener("click", handleAction);

    if (statusSel) statusSel.addEventListener("change", render);
    if (sortSel) sortSel.addEventListener("change", render);
    if (resetBtn) resetBtn.addEventListener("click", function () {
      if (statusSel) statusSel.value = "all";
      if (sortSel) sortSel.value = "date-asc";
      render();
      announce("Filters reset");
    });

    var retry = $("[data-retry]");
    if (retry) retry.addEventListener("click", function () {
      showState("loading");
      setTimeout(render, 200);
    });

    if (okBtn) okBtn.addEventListener("click", function () {
      var fn = pending;
      pending = null;
      Modal.close(modal);
      if (fn) fn();
    });

    // Simulated short load so the loading state is visible and layout stays stable
    showState("loading");
    setTimeout(render, 150);
  }

  /* ---------- Global: menus, FAQ, placeholders ---------- */
  function initGlobal() {
    // Close mobile menus when clicking outside or following a link
    document.addEventListener("click", function (e) {
      $$("details.mobile-menu[open], details.sidebar-toggle[open]").forEach(function (d) {
        if (!d.contains(e.target)) d.removeAttribute("open");
      });
      if (e.target.closest(".mobile-menu__panel a, .sidebar-toggle nav a")) {
        var d = e.target.closest("details"); if (d) d.removeAttribute("open");
      }
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        $$("details.mobile-menu[open], details.sidebar-toggle[open]").forEach(function (d) { d.removeAttribute("open"); });
      }
    });
    // Placeholder social links (href="#") must not jump the page
    $$("a[href='#']").forEach(function (a) {
      a.addEventListener("click", function (e) {
        e.preventDefault();
        toast("Social profile links are placeholders in this prototype.", "info");
      });
    });
    // Hall pagination (sample)
    var pager = $(".pagination");
    if (pager) {
      pager.addEventListener("click", function (e) {
        var link = e.target.closest("a");
        if (!link) return;
        e.preventDefault();
        if (link.getAttribute("aria-disabled") === "true") return;
        var pages = $$("a", pager).filter(function (a) { return /^\d+$/.test(a.textContent.trim()); });
        var current = $("[aria-current='page']", pager);
        var idx = pages.indexOf(current);
        var text = link.textContent.trim();
        var target = text === "Next" ? idx + 1 : text === "Prev" ? idx - 1 : pages.indexOf(link);
        if (target < 0 || target >= pages.length) return;
        pages.forEach(function (a) { a.removeAttribute("aria-current"); });
        pages[target].setAttribute("aria-current", "page");
        toast("Showing page " + (target + 1) + " of " + pages.length + " (sample)", "info");
      });
    }
  }

  /* ---------- Boot ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    try { initGlobal(); } catch (e) { console.error(e); }
    try { initBookingPage(); } catch (e) { console.error(e); }
    try { initConfirmationPage(); } catch (e) { console.error(e); }
    try { initHallFilters(); } catch (e) { console.error(e); }
    try { initDashboard(); } catch (e) { console.error(e); }
  });
})();