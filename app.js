/* ==========================================================================
   外商コンシェルジュ — Interactive Portfolio Application
   ========================================================================== */

(function () {
  "use strict";

  const MONTHS_12 = [
    { key: "2026-12", jp: "2026年 12月", en: "DEC 2026", season: "冬" },
    { key: "2027-01", jp: "2027年 1月", en: "JAN 2027", season: "冬" },
    { key: "2027-02", jp: "2027年 2月", en: "FEB 2027", season: "冬" },
    { key: "2027-03", jp: "2027年 3月", en: "MAR 2027", season: "春" },
    { key: "2027-04", jp: "2027年 4月", en: "APR 2027", season: "春" },
    { key: "2027-05", jp: "2027年 5月", en: "MAY 2027", season: "春" },
    { key: "2027-06", jp: "2027年 6月", en: "JUN 2027", season: "夏" },
    { key: "2027-07", jp: "2027年 7月", en: "JUL 2027", season: "夏" },
    { key: "2027-08", jp: "2027年 8月", en: "AUG 2027", season: "夏" },
    { key: "2027-09", jp: "2027年 9月", en: "SEP 2027", season: "秋" },
    { key: "2027-10", jp: "2027年 10月", en: "OCT 2027", season: "秋" },
    { key: "2027-11", jp: "2027年 11月", en: "NOV 2027", season: "秋" }
  ];

  const state = {
    raw: null,
    budget: {
      total_cap_jpy: 1000000,
      spent_jpy: 108500,
      remaining_jpy: 891500,
      furunavi_instant_bonus_pct: 5,
      furunavi_deferred_bonus_jpy: 14000,
      yahoo_bonus_jpy: 6200,
      move_month: "2027-06"
    },
    existingOrders: [],
    catalog: [],
    catalogById: new Map(),
    catalogIndexById: new Map(),
    plans: [],
    activePlanId: null,
    selectedIds: new Set(),
    monthOverrides: new Map(),
    customItems: [],
    activePickerMonth: null,
    monthPickerSearch: "",
    isCustomized: false,
    customizeMode: false,
    filters: {
      search: "",
      category: "all",
      month: "all",
      minRebate: 0,
      sort: "rebate-desc"
    },
    drawerSearch: ""
  };

  // Animated number cache
  const animValues = new Map();

  // ========================================================================
  // Formatting & Helpers
  // ========================================================================

  const fmtJPY = (n) => {
    const val = Math.round(Number(n) || 0);
    return (val < 0 ? "-¥" : "¥") + Math.abs(val).toLocaleString("ja-JP");
  };

  const fmtPct = (n) => `${(Number(n) || 0).toFixed(1)}%`;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function animateText(el, key, targetValue, formatter) {
    if (!el) return;
    const startValue = animValues.has(key) ? animValues.get(key) : targetValue;
    animValues.set(key, targetValue);
    if (Math.abs(targetValue - startValue) < 0.05) {
      el.textContent = formatter(targetValue);
      return;
    }
    const duration = 380;
    const startTime = performance.now();
    function tick(now) {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = startValue + (targetValue - startValue) * eased;
      el.textContent = formatter(current);
      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        el.textContent = formatter(targetValue);
      }
    }
    requestAnimationFrame(tick);
  }

  function showToast(msg) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add("is-visible");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 2800);
  }

  // ========================================================================
  // Schema Normalization (handles flexible field names from plans.json)
  // ========================================================================

  function normalizeMonthKey(str) {
    if (!str) return null;
    const s = String(str).trim();
    const ym = s.match(/(202[67])[-\/](\d{1,2})/);
    if (ym) {
      return `${ym[1]}-${ym[2].padStart(2, "0")}`;
    }
    const mOnly = s.match(/^(\d{1,2})月?$/);
    if (mOnly) {
      const m = parseInt(mOnly[1], 10);
      if (m === 12) return "2026-12";
      if (m >= 1 && m <= 11) return `2027-${String(m).padStart(2, "0")}`;
    }
    return null;
  }

  function extractMonthsFromItem(item) {
    const out = new Set();
    if (Array.isArray(item.delivery_months)) {
      item.delivery_months.forEach((m) => {
        const k = normalizeMonthKey(m);
        if (k) out.add(k);
      });
    }
    if (item.delivery_month) {
      const k = normalizeMonthKey(item.delivery_month);
      if (k) out.add(k);
    }
    if (item.delivery_start_date) {
      const k = normalizeMonthKey(item.delivery_start_date);
      if (k) out.add(k);
    }
    if (item.delivery_end_date && out.size === 0) {
      const k = normalizeMonthKey(item.delivery_end_date);
      if (k) out.add(k);
    }
    // Parse Japanese month mentions in delivery_window / delivery_note if still empty
    if (out.size === 0) {
      const text = `${item.delivery_window || ""} ${item.delivery_note || ""}`;
      const matches = text.matchAll(/(?:(202[67])年)?\s*(\d{1,2})月/g);
      for (const match of matches) {
        const yr = match[1] ? match[1] : parseInt(match[2], 10) === 12 ? "2026" : "2027";
        out.add(`${yr}-${match[2].padStart(2, "0")}`);
      }
      if (out.size === 0) {
        const enMap = {
          dec: "2026-12", jan: "2027-01", feb: "2027-02", mar: "2027-03",
          apr: "2027-04", may: "2027-05", jun: "2027-06", jul: "2027-07",
          aug: "2027-08", sep: "2027-09", oct: "2027-10", nov: "2027-11"
        };
        const lower = text.toLowerCase();
        Object.keys(enMap).forEach((abbr) => {
          if (new RegExp(`\\b${abbr}`).test(lower)) out.add(enMap[abbr]);
        });
      }
    }
    if (out.size === 0) {
      out.add("2027-01");
    }
    return Array.from(out).sort();
  }

  function normalizeCatalogItem(raw, idx) {
    const id = String(raw.id || raw.item_id || raw.slug || `item-${idx}`);
    const donation = Number(
      raw.donation_jpy ?? raw.fn_price_jpy ?? raw.price_jpy ?? raw.donation ?? 0
    );
    const retail = Number(
      raw.retail_price_jpy ?? raw.retail_jpy ?? raw.verified_retail_jpy ?? raw.retail_mid_jpy ?? 0
    );
    const rebate =
      raw.rebate_pct ??
      raw.retail_rebate_pct ??
      raw.effective_rebate_pct ??
      (donation > 0 && retail > 0 ? (retail / donation) * 100 : 0);

    const months = extractMonthsFromItem(raw);
    const moveMonth = state.budget.move_month || "2027-06";
    const moveRisk =
      Boolean(raw.move_alert || raw.move_month_flag || raw.move_risk) ||
      months.includes(moveMonth);

    const shelfText = `${raw.shelf_life || ""} ${raw.shelf_life_warning || ""} ${raw.delivery_note || ""} ${raw.concierge_note || ""}`;
    const shortShelf =
      typeof raw.short_shelf_life === "boolean"
        ? raw.short_shelf_life
        : /冷蔵|生鮮|賞味期限|到着後|数日|3日|4日|5日|食べ頃|perishable|short shelf/i.test(shelfText);

    return {
      id,
      name: raw.name || raw.title || raw.item_name || "Unnamed Item",
      municipality: raw.municipality || raw.city || raw.prefecture || "",
      category: raw.category || "その他",
      donation_jpy: donation,
      retail_jpy: retail,
      retail_range: raw.retail_price_range || raw.retail_range || "",
      rebate_pct: Number(rebate) || 0,
      delivery_window: raw.delivery_window || raw.delivery_note || months.join(", "),
      months,
      primary_month: months[0] || "2027-01",
      move_risk: moveRisk,
      short_shelf_life: shortShelf,
      shelf_note: raw.shelf_life_warning || raw.shelf_life || "",
      note: raw.concierge_note || raw.rationale || raw.notes || raw.description || "",
      source_label: raw.retail_source || raw.price_source || raw.source || "",
      source_url: raw.retail_source_url || raw.source_url || raw.url || "",
      furunavi_url: raw.furunavi_url || raw.product_url || "",
      image_url: raw.image_url || raw.thumbnail_url || raw.img_url || "",
      raw
    };
  }

  function normalizeExistingOrder(raw, idx) {
    const donation = Number(raw.fn_price_jpy ?? raw.donation_jpy ?? raw.price_jpy ?? 0);
    const retail = Number(raw.retail_price_jpy ?? raw.retail_jpy ?? 0);
    const rebate =
      raw.retail_rebate_pct ??
      raw.rebate_pct ??
      (donation > 0 && retail > 0 ? (retail / donation) * 100 : 0);

    const months = extractMonthsFromItem(raw);
    const moveMonth = state.budget.move_month || "2027-06";
    const moveRisk =
      Boolean(raw.move_alert || raw.move_month_flag) ||
      months.includes(moveMonth) ||
      (raw.delivery_start_date && raw.delivery_end_date &&
        raw.delivery_start_date <= "2027-06-30" && raw.delivery_end_date >= "2027-06-01");

    const noteText = `${raw.delivery_note || ""} ${raw.notes || ""}`;
    const shortShelf = /冷蔵|生鮮|賞味期限|食べ頃|メロン|いちご|桃|梨|マンゴー|ぶどう|シャインマスカット|さくらんぼ/i.test(
      `${raw.item_name || raw.name || ""} ${noteText}`
    );

    return {
      id: `yahoo-${raw.id || idx}`,
      name: raw.item_name || raw.name || raw.title || "Yahoo! Order",
      municipality: raw.municipality || raw.city || "",
      donation_jpy: donation,
      retail_jpy: retail,
      rebate_pct: Number(rebate) || 0,
      delivery_start_date: raw.delivery_start_date || "",
      delivery_end_date: raw.delivery_end_date || "",
      delivery_note: raw.delivery_note || `${raw.delivery_start_date || ""} 〜 ${raw.delivery_end_date || ""}`.trim(),
      months,
      primary_month: months[0] || "2027-01",
      move_risk: moveRisk,
      short_shelf_life: shortShelf
    };
  }

  function normalizePlan(raw, idx) {
    const code = raw.code || raw.plan_code || `PLAN ${String.fromCharCode(65 + idx)}`;
    const id = String(raw.id || raw.plan_id || code.toLowerCase().replace(/\s+/g, "-"));
    let itemIds = [];
    if (Array.isArray(raw.item_ids)) {
      itemIds = raw.item_ids.map(String);
    } else if (Array.isArray(raw.items)) {
      itemIds = raw.items.map((it) => {
        if (typeof it === "string") return it;
        const cid = String(it.id || it.item_id || it.slug || "");
        if (cid && state.catalogById.has(cid)) return cid;
        // If plan embeds an item not in catalog, register it
        const norm = normalizeCatalogItem(it, state.catalog.length);
        state.catalog.push(norm);
        state.catalogById.set(norm.id, norm);
        return norm.id;
      });
    }
    return {
      id,
      code,
      title_jp: raw.title_jp || raw.name_jp || raw.title || code,
      title_en: raw.title_en || raw.name_en || raw.subtitle || "",
      rationale: raw.rationale || raw.concierge_rationale || raw.description || "",
      item_ids: itemIds.filter((iid) => state.catalogById.has(iid)),
      raw
    };
  }

  // ========================================================================
  // Financial Calculations
  // ========================================================================

  function computeMetricsForIds(itemIds, includeCustom = true) {
    const items = Array.from(itemIds)
      .map((id) => state.catalogById.get(id))
      .filter(Boolean);
    const customList = includeCustom ? state.customItems : [];

    const yahooDonation = state.existingOrders.reduce((s, o) => s + o.donation_jpy, 0) || state.budget.spent_jpy;
    const yahooRetail = state.existingOrders.reduce((s, o) => s + o.retail_jpy, 0);
    const yahooBonus = Number(state.budget.yahoo_bonus_jpy ?? 6200);

    const fnDonation =
      items.reduce((s, i) => s + i.donation_jpy, 0) +
      customList.reduce((s, c) => s + (Number(c.donation_jpy) || 0), 0);
    const fnRetail =
      items.reduce((s, i) => s + i.retail_jpy, 0) +
      customList.reduce((s, c) => s + (Number(c.retail_jpy) || 0), 0);

    const instantPct = Number(state.budget.furunavi_instant_bonus_pct ?? 5);
    const deferredBonus = Number(state.budget.furunavi_deferred_bonus_jpy ?? 14000);

    const fnChargeCash = fnDonation > 0 ? Math.ceil(fnDonation / (1 + instantPct / 100)) : 0;
    const fnInstantBonus = fnDonation - fnChargeCash;

    const grandDonation = yahooDonation + fnDonation;
    const totalCap = Number(state.budget.total_cap_jpy ?? 1000000);
    const remainingCap = totalCap - grandDonation;

    const yahooNetCash = yahooDonation - yahooBonus;
    const netOutOfPocket = yahooNetCash + fnChargeCash - (fnDonation > 0 ? deferredBonus : 0);
    const totalBonus = yahooBonus + fnInstantBonus + (fnDonation > 0 ? deferredBonus : 0);

    const totalRetail = yahooRetail + fnRetail;
    const blendedRebatePct = grandDonation > 0 ? (totalRetail / grandDonation) * 100 : 0;
    const fnRebatePct = fnDonation > 0 ? (fnRetail / fnDonation) * 100 : 0;
    const cashValueRatioPct = netOutOfPocket > 0 ? (totalRetail / netOutOfPocket) * 100 : 0;

    return {
      items,
      yahooDonation,
      yahooRetail,
      yahooBonus,
      fnDonation,
      fnRetail,
      fnChargeCash,
      fnInstantBonus,
      deferredBonus: fnDonation > 0 ? deferredBonus : 0,
      grandDonation,
      totalCap,
      remainingCap,
      netOutOfPocket,
      totalBonus,
      totalRetail,
      blendedRebatePct,
      fnRebatePct,
      cashValueRatioPct
    };
  }

  // ========================================================================
  // Rendering
  // ========================================================================

  function renderAll(opts = {}) {
    const rebuildVault = opts.rebuildVault !== false;
    const m = computeMetricsForIds(state.selectedIds);
    renderHeaderAndKPIs(m);
    renderPlanSelector();
    renderPlanStage(m);
    renderCalendar(m);
    renderExistingOrdersTable();
    if (rebuildVault) {
      renderVault();
    } else {
      syncVaultButtons();
    }
    renderDrawer(m);
  }

  function renderHeaderAndKPIs(m) {
    const yahooPct = Math.min(100, (m.yahooDonation / m.totalCap) * 100);
    const fnPct = Math.min(100 - yahooPct, (m.fnDonation / m.totalCap) * 100);
    const isOver = m.remainingCap < 0;

    // Sticky bar
    animateText(document.getElementById("bar-total-donation"), "bar-total", m.grandDonation, fmtJPY);
    document.getElementById("bar-yahoo-amt").textContent = fmtJPY(m.yahooDonation);
    document.getElementById("bar-fn-amt").textContent = fmtJPY(m.fnDonation);
    const remLabel = document.getElementById("bar-remaining-label");
    if (isOver) {
      remLabel.textContent = `上限超過 ${fmtJPY(Math.abs(m.remainingCap))}`;
      remLabel.style.color = "#f3a68e";
    } else {
      remLabel.textContent = `残枠 ${fmtJPY(m.remainingCap)}`;
      remLabel.style.color = "";
    }

    const segY = document.getElementById("bar-seg-yahoo");
    const segF = document.getElementById("bar-seg-fn");
    segY.style.width = `${yahooPct}%`;
    segF.style.width = `${fnPct}%`;
    segF.classList.toggle("over", isOver);

    // KPI Cards
    animateText(document.getElementById("kpi-total-donation"), "kpi-total", m.grandDonation, fmtJPY);
    document.getElementById("kpi-cap-status").textContent = isOver
      ? `上限 ${fmtJPY(m.totalCap)} を ${fmtJPY(Math.abs(m.remainingCap))} 超過しています`
      : `上限 ${fmtJPY(m.totalCap)} に対して 残枠 ${fmtJPY(m.remainingCap)}`;

    animateText(document.getElementById("kpi-net-cash"), "kpi-cash", m.netOutOfPocket, fmtJPY);
    document.getElementById("kpi-cash-breakdown").textContent =
      `総ボーナス ${fmtJPY(m.totalBonus)} 差引後（Yahoo! 10万金券 + ふるなび5%即時）`;

    animateText(document.getElementById("kpi-retail-value"), "kpi-retail", m.totalRetail, fmtJPY);
    document.getElementById("kpi-retail-split").textContent =
      `Yahoo!既注文 ${fmtJPY(m.yahooRetail)} + ふるなび新規 ${fmtJPY(m.fnRetail)}`;

    animateText(document.getElementById("kpi-rebate-pct"), "kpi-rebate", m.blendedRebatePct, fmtPct);
    document.getElementById("kpi-rebate-detail").textContent =
      `実勢価格 ÷ 寄付総額（実質負担比 ${fmtPct(m.cashValueRatioPct)}）`;

    // Bonus math strip
    document.getElementById("math-fn-donation").textContent = fmtJPY(m.fnDonation);
    document.getElementById("math-fn-charge").textContent = fmtJPY(m.fnChargeCash);
    document.getElementById("math-fn-deferred").textContent = fmtJPY(m.deferredBonus);
    document.getElementById("math-yahoo-bonus").textContent = fmtJPY(m.yahooBonus);
    document.getElementById("math-total-bonus").textContent = fmtJPY(m.totalBonus);
  }

  function renderPlanSelector() {
    const grid = document.getElementById("plan-selector-grid");
    grid.innerHTML = state.plans
      .map((plan) => {
        const pm = computeMetricsForIds(new Set(plan.item_ids), false);
        const active = plan.id === state.activePlanId;
        return `
          <button type="button" class="plan-tab ${active ? "is-active" : ""}" data-plan-id="${escapeHtml(plan.id)}" role="tab" aria-selected="${active}">
            <div class="plan-tab-code">
              <span>${escapeHtml(plan.code)}</span>
              <span class="plan-tab-rebate">還元 ${fmtPct(pm.blendedRebatePct)}</span>
            </div>
            <h3 class="plan-tab-title-jp">${escapeHtml(plan.title_jp)}</h3>
            <p class="plan-tab-title-en">${escapeHtml(plan.title_en)}</p>
            <div class="plan-tab-meta">
              <span>寄付計 <strong>${fmtJPY(pm.grandDonation)}</strong></span>
              <span>実勢 <strong>${fmtJPY(pm.totalRetail)}</strong></span>
            </div>
          </button>
        `;
      })
      .join("");
  }

  function renderPlanStage(m) {
    const plan = state.plans.find((p) => p.id === state.activePlanId) || state.plans[0];
    if (!plan) return;

    document.getElementById("stage-plan-code").textContent = plan.code;
    document.getElementById("stage-title-jp").textContent = plan.title_jp;
    document.getElementById("stage-title-en").textContent = plan.title_en;
    document.getElementById("stage-rationale").textContent = plan.rationale;

    document.getElementById("stage-item-count").textContent = `${m.items.length + state.customItems.length}件`;
    animateText(document.getElementById("stage-fn-total"), "stage-fn", m.fnDonation, fmtJPY);
    animateText(document.getElementById("stage-rebate"), "stage-reb", m.fnRebatePct, fmtPct);

    document.getElementById("stage-custom-badge").classList.toggle("is-hidden", !state.isCustomized);
    document.getElementById("stage-overcap-badge").classList.toggle("is-hidden", m.remainingCap >= 0);
    document.getElementById("btn-reset-plan").classList.toggle("is-hidden", !state.isCustomized);

    const custBtn = document.getElementById("btn-toggle-customize");
    custBtn.classList.toggle("is-active", state.customizeMode);
    document.getElementById("customize-btn-label").textContent = state.customizeMode
      ? "カスタマイズ中（完了）"
      : "プランをカスタマイズ";

    const container = document.getElementById("selected-items-grid");
    if (m.items.length === 0) {
      container.innerHTML = `<div class="item-card"><p class="item-note">現在選択されている返礼品はありません。「+ カタログから追加・入替」または下の特選カタログから追加してください。</p></div>`;
      return;
    }

    container.innerHTML = m.items
      .map((item, idx) => renderItemCard(item, { inPlan: true, showRemove: true, delayMs: idx * 25 }))
      .join("");
  }

  function renderItemCard(item, opts = {}) {
    const inPlan = Boolean(opts.inPlan);
    const sourceHtml = item.furunavi_url
      ? `<a href="${escapeHtml(item.furunavi_url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(item.source_label || "ふるなび商品ページ")}">ふるなびで見る ↗</a>${item.source_label ? ` · ${escapeHtml(item.source_label)}` : ""}`
      : item.source_url
        ? `<a href="${escapeHtml(item.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.source_label || "検証ソース")} ↗</a>`
        : `<span>${escapeHtml(item.source_label || "実勢価格検証済")}</span>`;

    const actionBtn = inPlan
      ? `<button type="button" class="btn-item-action ${opts.showRemove ? "remove" : "in-plan"}" data-toggle-item="${escapeHtml(item.id)}">${opts.showRemove ? "プランから外す" : "選択中 ✓"}</button>`
      : `<button type="button" class="btn-item-action" data-toggle-item="${escapeHtml(item.id)}">+ プランに追加</button>`;

    const thumbHtml = item.image_url
      ? `<div class="item-thumb-wrap"><img class="item-thumb" src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.remove()" /></div>`
      : "";

    return `
      <article class="item-card ${item.move_risk ? "is-move-risk" : ""}" style="animation-delay:${opts.delayMs || 0}ms">
        ${thumbHtml}
        <div class="item-card-top">
          <div class="item-tags">
            <span class="tag">${escapeHtml(item.category)}</span>
            <span class="tag rebate">還元 ${fmtPct(item.rebate_pct)}</span>
            <span class="tag month">${escapeHtml(item.delivery_window)}</span>
            ${item.move_risk ? `<span class="tag move">引越月・住所変更注意</span>` : ""}
            ${item.short_shelf_life ? `<span class="tag shelf">賞味期限注意</span>` : ""}
          </div>
        </div>
        <div>
          <h4 class="item-name">${escapeHtml(item.name)}</h4>
          <div class="item-muni">${escapeHtml(item.municipality)}</div>
        </div>
        ${item.note ? `<p class="item-note">${escapeHtml(item.note)}</p>` : ""}
        <div class="item-pricing">
          <div class="price-block">
            <span class="price-label">ふるなび寄付額</span>
            <span class="price-fn">${fmtJPY(item.donation_jpy)}</span>
          </div>
          <div class="price-block" style="text-align:right">
            <span class="price-label">検証済み実勢価格</span>
            <span class="price-retail">${item.retail_range ? escapeHtml(item.retail_range) : fmtJPY(item.retail_jpy)}</span>
          </div>
        </div>
        <div class="item-card-actions">
          <div class="item-source" title="${escapeHtml(item.source_label)}">${sourceHtml}</div>
          ${actionBtn}
        </div>
      </article>
    `;
  }

  function renderCalendar(m) {
    const moveMonth = state.budget.move_month || "2027-06";
    const buckets = new Map(MONTHS_12.map((mo) => [mo.key, []]));

    // Place existing Yahoo orders
    state.existingOrders.forEach((ord) => {
      const targetKey = buckets.has(ord.primary_month) ? ord.primary_month : "2027-01";
      buckets.get(targetKey).push({
        type: "yahoo",
        title: ord.name,
        note: ord.delivery_note || ord.municipality,
        move_risk: ord.move_risk,
        short_shelf_life: ord.short_shelf_life,
        donation_jpy: ord.donation_jpy
      });
    });

    // Place selected Furunavi items (respecting custom month overrides)
    m.items.forEach((item) => {
      const assignedMonth = state.monthOverrides.get(item.id) || item.primary_month;
      const targetKey = buckets.has(assignedMonth) ? assignedMonth : "2027-01";
      const isMoveOverride = targetKey === moveMonth;
      buckets.get(targetKey).push({
        type: "furunavi",
        id: item.id,
        title: item.name,
        note: `${item.municipality} · ${state.monthOverrides.has(item.id) ? `配置変更 (${targetKey})` : item.delivery_window}`,
        move_risk: item.move_risk || isMoveOverride,
        short_shelf_life: item.short_shelf_life,
        donation_jpy: item.donation_jpy
      });
    });

    // Place custom user-added items
    state.customItems.forEach((ci) => {
      const targetKey = buckets.has(ci.month) ? ci.month : "2027-01";
      buckets.get(targetKey).push({
        type: "custom",
        id: ci.id,
        title: ci.name,
        note: ci.municipality || "カスタムお届け項目",
        move_risk: targetKey === moveMonth,
        short_shelf_life: false,
        donation_jpy: Number(ci.donation_jpy) || 0
      });
    });

    // Update move advisory text
    const moveItems = [];
    buckets.forEach((list, k) => {
      list.forEach((entry) => {
        if (k === moveMonth || entry.move_risk) {
          moveItems.push(entry.title);
        }
      });
    });
    const advEl = document.getElementById("move-advisory-text");
    if (moveItems.length > 0) {
      advEl.textContent = `現在 ${moveItems.length} 件の返礼品（${moveItems.slice(0, 3).join("、")}${moveItems.length > 3 ? " 他" : ""}）が2027年6月のお引越し月前後に重なっています。発送前にお届け先住所の変更手続きを行ってください。`;
    } else {
      advEl.textContent = "現在の選択プランでは2027年6月のお引越し月に直接重なる返礼品はありません。発送遅延に備え、5月〜7月着の品も念のため住所変更をご確認ください。";
    }

    const grid = document.getElementById("calendar-grid");
    grid.innerHTML = MONTHS_12.map((mo) => {
      const entries = buckets.get(mo.key) || [];
      const isMove = mo.key === moveMonth;
      return `
        <article class="month-card ${isMove ? "is-move-month" : ""} ${entries.length === 0 ? "is-empty" : ""}">
          <div class="month-head">
            <div>
              <div class="month-name-jp">${mo.jp}</div>
              <div class="month-name-en">${mo.en} · ${mo.season}</div>
            </div>
            ${isMove ? `<span class="month-move-pill">お引越し月</span>` : `<span class="month-name-en">${entries.length}件</span>`}
          </div>
          <div class="month-items">
            ${
              entries.length === 0
                ? `<div class="month-empty-note">お届け予定なし</div>`
                : entries
                    .map((e) => {
                      const badge =
                        e.type === "yahoo"
                          ? "🔒 Yahoo! 注文済"
                          : e.type === "custom"
                            ? "✧ カスタム"
                            : "✦ ふるなび 選択中";
                      const removeBtn =
                        e.type === "furunavi"
                          ? `<button type="button" class="cal-chip-remove" data-cal-remove-item="${escapeHtml(e.id)}" title="プランから削除" aria-label="プランから削除">×</button>`
                          : e.type === "custom"
                            ? `<button type="button" class="cal-chip-remove" data-cal-remove-custom="${escapeHtml(e.id)}" title="カスタム項目を削除" aria-label="カスタム項目を削除">×</button>`
                            : "";
                      return `
                  <div class="cal-chip ${e.type}">
                    <div class="cal-chip-top">
                      <span class="cal-chip-badge">${badge}</span>
                      <span class="cal-chip-top-right">
                        <span class="cal-chip-badge">${e.donation_jpy > 0 ? fmtJPY(e.donation_jpy) : "メモ"}</span>
                        ${removeBtn}
                      </span>
                    </div>
                    <span class="cal-chip-title">${escapeHtml(e.title)}</span>
                    <span class="cal-chip-note">${escapeHtml(e.note)}</span>
                    ${
                      e.move_risk || e.short_shelf_life
                        ? `<div class="cal-chip-flags">
                            ${e.move_risk ? `<span class="cal-flag move">住所変更注意</span>` : ""}
                            ${e.short_shelf_life ? `<span class="cal-flag shelf">賞味期限注意</span>` : ""}
                          </div>`
                        : ""
                    }
                  </div>
                `;
                    })
                    .join("")
            }
          </div>
          <button type="button" class="cal-add-btn" data-cal-add-month="${mo.key}">+ お届けを追加</button>
        </article>
      `;
    }).join("");
  }

  function renderExistingOrdersTable() {
    const tbody = document.getElementById("existing-orders-tbody");
    tbody.innerHTML = state.existingOrders
      .map(
        (o) => `
      <tr>
        <td>${escapeHtml(o.name)}</td>
        <td>${escapeHtml(o.municipality)}</td>
        <td>${fmtJPY(o.donation_jpy)}</td>
        <td>${o.retail_jpy > 0 ? fmtJPY(o.retail_jpy) : "—"}</td>
        <td>${o.rebate_pct > 0 ? fmtPct(o.rebate_pct) : "—"}</td>
        <td>${escapeHtml(o.delivery_note || `${o.delivery_start_date} 〜 ${o.delivery_end_date}`)}</td>
      </tr>
    `
      )
      .join("");
  }

  function renderCategoryPills() {
    const cats = ["all", ...Array.from(new Set(state.catalog.map((i) => i.category)))];
    const wrap = document.getElementById("vault-category-pills");
    wrap.innerHTML = cats
      .map(
        (c) => `
      <button type="button" class="cat-pill ${state.filters.category === c ? "is-active" : ""}" data-cat="${escapeHtml(c)}">
        ${c === "all" ? "すべて" : escapeHtml(c)}
      </button>
    `
      )
      .join("");
  }

  function renderVault() {
    renderCategoryPills();
    const { search, category, month, minRebate, sort } = state.filters;
    const q = search.trim().toLowerCase();

    let list = state.catalog.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (month !== "all" && !item.months.includes(month)) return false;
      if (item.rebate_pct < minRebate) return false;
      if (q) {
        const hay = `${item.name} ${item.municipality} ${item.category} ${item.note} ${item.delivery_window}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sort === "rebate-desc") return b.rebate_pct - a.rebate_pct;
      if (sort === "price-desc") return b.donation_jpy - a.donation_jpy;
      if (sort === "price-asc") return a.donation_jpy - b.donation_jpy;
      if (sort === "retail-desc") return b.retail_jpy - a.retail_jpy;
      return 0;
    });

    document.getElementById("vault-count").textContent = `${list.length}件表示 / 全${state.catalog.length}件`;
    const grid = document.getElementById("vault-grid");
    if (list.length === 0) {
      grid.innerHTML = `<div class="item-card"><p class="item-note">条件に一致する返礼品が見つかりませんでした。</p></div>`;
      return;
    }

    grid.innerHTML = list
      .map((item) => renderItemCard(item, { inPlan: state.selectedIds.has(item.id), showRemove: false }))
      .join("");
  }

  function syncVaultButtons() {
    const grid = document.getElementById("vault-grid");
    if (!grid) return;
    grid.querySelectorAll("[data-toggle-item]").forEach((btn) => {
      const inPlan = state.selectedIds.has(btn.dataset.toggleItem);
      btn.classList.toggle("in-plan", inPlan);
      btn.textContent = inPlan ? "選択中 ✓" : "+ プランに追加";
    });
  }

  function renderDrawer(m) {
    const yahooPct = Math.min(100, (m.yahooDonation / m.totalCap) * 100);
    const fnPct = Math.min(100 - yahooPct, (m.fnDonation / m.totalCap) * 100);
    const remEl = document.getElementById("drawer-remaining-amt");
    remEl.textContent = m.remainingCap < 0 ? `-${fmtJPY(Math.abs(m.remainingCap))} (超過)` : fmtJPY(m.remainingCap);
    remEl.style.color = m.remainingCap < 0 ? "#f3a68e" : "var(--gold-bright)";

    document.getElementById("drawer-seg-yahoo").style.width = `${yahooPct}%`;
    const fnSeg = document.getElementById("drawer-seg-fn");
    fnSeg.style.width = `${fnPct}%`;
    fnSeg.classList.toggle("over", m.remainingCap < 0);

    const q = state.drawerSearch.trim().toLowerCase();
    const list = state.catalog
      .filter((i) => !q || `${i.name} ${i.municipality} ${i.category}`.toLowerCase().includes(q))
      .sort((a, b) => Number(state.selectedIds.has(b.id)) - Number(state.selectedIds.has(a.id)) || b.rebate_pct - a.rebate_pct);

    const wrap = document.getElementById("drawer-list");
    wrap.innerHTML = list
      .map((item) => {
        const selected = state.selectedIds.has(item.id);
        return `
          <div class="drawer-item ${selected ? "is-selected" : ""}">
            <div class="drawer-item-info">
              <div class="drawer-item-name">${escapeHtml(item.name)}</div>
              <div class="drawer-item-meta">
                ${escapeHtml(item.municipality)} · 寄付 ${fmtJPY(item.donation_jpy)} · 実勢 ${fmtJPY(item.retail_jpy)} (${fmtPct(item.rebate_pct)})
              </div>
            </div>
            <button type="button" class="btn-item-action ${selected ? "in-plan" : ""}" data-toggle-item="${escapeHtml(item.id)}">
              ${selected ? "選択中 ✓" : "+ 追加"}
            </button>
          </div>
        `;
      })
      .join("");
  }

  // ========================================================================
  // Actions & Checkout Export
  // ========================================================================

  function recomputeCustomizedFlag() {
    const basePlan = state.plans.find((p) => p.id === state.activePlanId);
    const baseSet = new Set(basePlan ? basePlan.item_ids : []);
    const sameItems =
      baseSet.size === state.selectedIds.size &&
      Array.from(state.selectedIds).every((id) => baseSet.has(id));
    state.isCustomized =
      !sameItems || state.monthOverrides.size > 0 || state.customItems.length > 0;
  }

  function selectPlan(planId) {
    const plan = state.plans.find((p) => p.id === planId);
    if (!plan) return;
    state.activePlanId = plan.id;
    state.selectedIds = new Set(plan.item_ids);
    state.monthOverrides.clear();
    state.customItems = [];
    state.isCustomized = false;
    renderAll();
  }

  function toggleItem(itemId, opts = {}) {
    if (!state.catalogById.has(itemId)) return;
    if (state.selectedIds.has(itemId)) {
      state.selectedIds.delete(itemId);
      state.monthOverrides.delete(itemId);
    } else {
      state.selectedIds.add(itemId);
    }
    recomputeCustomizedFlag();
    renderAll({ rebuildVault: opts.rebuildVault !== false });
  }

  function removeItemFromCalendar(itemId) {
    if (!state.selectedIds.has(itemId)) return;
    const item = state.catalogById.get(itemId);
    state.selectedIds.delete(itemId);
    state.monthOverrides.delete(itemId);
    recomputeCustomizedFlag();
    renderAll();
    showToast(`${item ? item.name.slice(0, 18) : "アイテム"} をプランから外しました`);
  }

  function removeCustomItem(customId) {
    state.customItems = state.customItems.filter((c) => c.id !== customId);
    recomputeCustomizedFlag();
    renderAll();
    showToast("カスタム項目を削除しました");
  }

  function slotItemIntoMonth(itemId, monthKey) {
    const item = state.catalogById.get(itemId);
    if (!item) return;
    state.selectedIds.add(itemId);
    if (monthKey === item.primary_month) {
      state.monthOverrides.delete(itemId);
    } else {
      state.monthOverrides.set(itemId, monthKey);
    }
    recomputeCustomizedFlag();
    renderAll();
    renderMonthPicker();
    showToast(`${item.name.slice(0, 18)} を ${monthKey} に設定しました`);
  }

  // ========================================================================
  // Month Quick-Pick Modal
  // ========================================================================

  function openMonthModal(monthKey) {
    state.activePickerMonth = monthKey;
    state.monthPickerSearch = "";
    const mo = MONTHS_12.find((m) => m.key === monthKey);
    document.getElementById("month-modal-eyebrow").textContent = mo ? `ADD DELIVERY · ${mo.en}` : `ADD DELIVERY · ${monthKey}`;
    document.getElementById("month-modal-title").textContent = mo ? `${mo.jp} にお届けを追加` : `${monthKey} にお届けを追加`;
    document.getElementById("month-picker-search-input").value = "";
    switchMonthModalTab("catalog");
    renderMonthPicker();
    document.getElementById("month-modal-backdrop").classList.add("is-open");
    document.getElementById("month-modal").classList.add("is-open");
    document.getElementById("month-modal").setAttribute("aria-hidden", "false");
  }

  function closeMonthModal() {
    document.getElementById("month-modal-backdrop").classList.remove("is-open");
    document.getElementById("month-modal").classList.remove("is-open");
    document.getElementById("month-modal").setAttribute("aria-hidden", "true");
    state.activePickerMonth = null;
  }

  function switchMonthModalTab(tab) {
    const isCat = tab === "catalog";
    document.getElementById("tab-month-catalog").classList.toggle("is-active", isCat);
    document.getElementById("tab-month-catalog").setAttribute("aria-selected", String(isCat));
    document.getElementById("tab-month-custom").classList.toggle("is-active", !isCat);
    document.getElementById("tab-month-custom").setAttribute("aria-selected", String(!isCat));
    document.getElementById("month-modal-body-catalog").classList.toggle("is-hidden", !isCat);
    document.getElementById("month-modal-body-custom").classList.toggle("is-hidden", isCat);
  }

  function renderMonthPicker() {
    const monthKey = state.activePickerMonth;
    if (!monthKey) return;
    const q = state.monthPickerSearch.trim().toLowerCase();
    const list = state.catalog
      .filter((i) => !q || `${i.name} ${i.municipality} ${i.category}`.toLowerCase().includes(q))
      .sort((a, b) => {
        const aNat = a.months.includes(monthKey) ? 1 : 0;
        const bNat = b.months.includes(monthKey) ? 1 : 0;
        if (bNat !== aNat) return bNat - aNat;
        return b.rebate_pct - a.rebate_pct;
      });

    const wrap = document.getElementById("month-picker-list");
    wrap.innerHTML = list
      .map((item) => {
        const inPlan = state.selectedIds.has(item.id);
        const curMonth = state.monthOverrides.get(item.id) || item.primary_month;
        const isHere = inPlan && curMonth === monthKey;
        const isNatural = item.months.includes(monthKey);
        const btnLabel = isHere ? "この月に配置済 ✓" : inPlan ? "この月に移動" : "+ この月に追加";
        return `
          <div class="month-picker-row ${isNatural ? "is-natural" : ""} ${isHere ? "is-here" : ""}">
            <div class="drawer-item-info">
              <div class="drawer-item-name">${escapeHtml(item.name)}</div>
              <div class="drawer-item-meta">
                ${escapeHtml(item.municipality)} · 寄付 ${fmtJPY(item.donation_jpy)} · 還元 ${fmtPct(item.rebate_pct)}${isNatural ? " · ✦ 旬・推奨月" : ""}
              </div>
            </div>
            <button type="button" class="btn-item-action ${isHere ? "in-plan" : ""}" data-slot-item="${escapeHtml(item.id)}" ${isHere ? "disabled" : ""}>
              ${btnLabel}
            </button>
          </div>
        `;
      })
      .join("");
  }

  // ========================================================================
  // Compact Share Code (FC26:<planLetter>:<idx[@YYMM],...>[|custom:<b64url>])
  // ========================================================================

  function toBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(b64) {
    const padded = b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function monthToYYMM(m) {
    const match = String(m || "").match(/^20(\d{2})-(\d{2})$/);
    return match ? `${match[1]}${match[2]}` : "";
  }

  function yymmToMonth(yymm) {
    const match = String(yymm || "").match(/^(\d{2})(\d{2})$/);
    return match ? `20${match[1]}-${match[2]}` : null;
  }

  function encodeShareCode() {
    const plan = state.plans.find((p) => p.id === state.activePlanId) || state.plans[0];
    const letterMatch = plan ? String(plan.code || "").match(/([A-Z])$/i) : null;
    const planLetter = letterMatch ? letterMatch[1].toUpperCase() : "A";

    const entries = Array.from(state.selectedIds)
      .map((id) => ({ id, idx: state.catalogIndexById.get(id) }))
      .filter((e) => typeof e.idx === "number")
      .sort((a, b) => a.idx - b.idx)
      .map(({ id, idx }) => {
        const ov = state.monthOverrides.get(id);
        const item = state.catalogById.get(id);
        if (ov && item && ov !== item.primary_month) {
          const yymm = monthToYYMM(ov);
          if (yymm) return `${idx}@${yymm}`;
        }
        return String(idx);
      });

    let code = `FC26:${planLetter}:${entries.join(",")}`;
    if (state.customItems.length > 0) {
      const compact = state.customItems.map((c) => [
        monthToYYMM(c.month) || "2701",
        c.name,
        Number(c.donation_jpy) || 0,
        Number(c.retail_jpy) || 0,
        c.municipality || ""
      ]);
      code += `|custom:${toBase64Url(JSON.stringify(compact))}`;
    }
    return code;
  }

  function decodeAndApplyShareCode(rawCode) {
    const trimmed = String(rawCode || "").trim();
    const parts = trimmed.split("|custom:");
    const mainPart = parts[0];
    const customPart = parts[1] || "";

    const m = mainPart.match(/^FC26:([A-Z]):([0-9,@]*)$/i);
    if (!m) {
      throw new Error("コード形式が正しくありません（例: FC26:C:0,3,7@2701,12）");
    }

    const planLetter = m[1].toUpperCase();
    const itemTokens = m[2] ? m[2].split(",").filter(Boolean) : [];

    const matchedPlan =
      state.plans.find((p) => String(p.code || "").toUpperCase().endsWith(planLetter)) ||
      state.plans[0];
    if (matchedPlan) state.activePlanId = matchedPlan.id;

    const newSelected = new Set();
    const newOverrides = new Map();
    itemTokens.forEach((tok) => {
      const [idxStr, yymm] = tok.split("@");
      const idx = parseInt(idxStr, 10);
      if (Number.isInteger(idx) && idx >= 0 && idx < state.catalog.length) {
        const item = state.catalog[idx];
        newSelected.add(item.id);
        if (yymm) {
          const mo = yymmToMonth(yymm);
          if (mo && mo !== item.primary_month) {
            newOverrides.set(item.id, mo);
          }
        }
      }
    });

    const newCustom = [];
    if (customPart) {
      const parsed = JSON.parse(fromBase64Url(customPart));
      if (Array.isArray(parsed)) {
        parsed.forEach((row, i) => {
          if (Array.isArray(row) && row[1]) {
            newCustom.push({
              id: `custom-${Date.now()}-${i}`,
              month: yymmToMonth(row[0]) || "2027-01",
              name: String(row[1]),
              donation_jpy: Number(row[2]) || 0,
              retail_jpy: Number(row[3]) || 0,
              municipality: String(row[4] || "")
            });
          }
        });
      }
    }

    state.selectedIds = newSelected;
    state.monthOverrides = newOverrides;
    state.customItems = newCustom;
    recomputeCustomizedFlag();
    renderAll();
  }

  function legacyCopySync(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    let ok = false;
    try {
      ta.focus({ preventScroll: true });
      ta.select();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    } finally {
      document.body.removeChild(ta);
    }
    return ok;
  }

  function copyTextToClipboard(text, onSuccess, onFailure) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(
        () => {
          if (onSuccess) onSuccess();
        },
        () => {
          if (legacyCopySync(text)) {
            if (onSuccess) onSuccess();
          } else if (onFailure) {
            onFailure();
          }
        }
      );
      return;
    }
    // Non-secure context (e.g. http://furusato.local): run synchronously inside user gesture tick
    if (legacyCopySync(text)) {
      if (onSuccess) onSuccess();
    } else if (onFailure) {
      onFailure();
    }
  }

  function openShareModal(autoCopy = false) {
    const code = encodeShareCode();
    document.getElementById("share-code-display").textContent = code;
    document.getElementById("share-code-input").value = "";
    document.getElementById("share-load-error").classList.add("is-hidden");
    if (autoCopy) {
      copyTextToClipboard(
        code,
        () => showToast("共有コードをコピーしました"),
        () => showToast("コードを選択してコピーしてください")
      );
    }
    document.getElementById("share-modal-backdrop").classList.add("is-open");
    document.getElementById("share-modal").classList.add("is-open");
    document.getElementById("share-modal").setAttribute("aria-hidden", "false");
  }

  function closeShareModal() {
    document.getElementById("share-modal-backdrop").classList.remove("is-open");
    document.getElementById("share-modal").classList.remove("is-open");
    document.getElementById("share-modal").setAttribute("aria-hidden", "true");
  }

  function buildShoppingListText() {
    const plan = state.plans.find((p) => p.id === state.activePlanId);
    const m = computeMetricsForIds(state.selectedIds);
    const lines = [
      `====================================================`,
      `2026年 ふるさと納税 ふるなびご注文リスト（外商コンシェルジュ）`,
      `ベースプラン: ${plan ? `${plan.code} ${plan.title_jp}` : "カスタム"}${state.isCustomized ? " [カスタマイズ済]" : ""}`,
      `====================================================`,
      ``,
      `【ご予算・実質負担サマリー】`,
      `- 2026年 寄付総額: ${fmtJPY(m.grandDonation)} / 上限 ${fmtJPY(m.totalCap)} (残枠 ${fmtJPY(m.remainingCap)})`,
      `  - Yahoo! 既注文 (8件): ${fmtJPY(m.yahooDonation)} (特典 ${fmtJPY(m.yahooBonus)} 獲得済)`,
      `  - ふるなび 新規 (${m.items.length}件): ${fmtJPY(m.fnDonation)}`,
      `- ふるなびマネー 5%即時チャージ必要額: ${fmtJPY(m.fnChargeCash)} (即時ボーナス ${fmtJPY(m.fnInstantBonus)})`,
      `- ふるなび 後日特典: ${fmtJPY(m.deferredBonus)}`,
      `- 実質キャッシュ負担見込: ${fmtJPY(m.netOutOfPocket)}`,
      `- 検証済み実勢価格計: ${fmtJPY(m.totalRetail)} (実質還元率 ${fmtPct(m.blendedRebatePct)} / 負担比 ${fmtPct(m.cashValueRatioPct)})`,
      ``,
      `【ふるなび ご注文予定アイテム (${m.items.length}件)】`
    ];

    m.items.forEach((item, i) => {
      const flags = [];
      if (item.move_risk) flags.push("★2027年6月引越・住所変更注意");
      if (item.short_shelf_life) flags.push("賞味期限注意");
      lines.push(
        `${i + 1}. ${item.name}（${item.municipality}）`,
        `   寄付額: ${fmtJPY(item.donation_jpy)} / 実勢: ${item.retail_range || fmtJPY(item.retail_jpy)} (${fmtPct(item.rebate_pct)}) / お届け: ${item.delivery_window}${flags.length ? " / " + flags.join("・") : ""}`
      );
      if (item.furunavi_url) {
        lines.push(`   URL: ${item.furunavi_url}`);
      }
    });

    if (state.customItems.length > 0) {
      lines.push(``, `【カスタム追加項目 (${state.customItems.length}件)】`);
      state.customItems.forEach((ci, i) => {
        lines.push(
          `${i + 1}. ${ci.name}${ci.municipality ? `（${ci.municipality}）` : ""} / お届け月: ${ci.month}${ci.donation_jpy > 0 ? ` / 寄付額: ${fmtJPY(ci.donation_jpy)}` : ""}`
        );
      });
    }

    lines.push(
      ``,
      `【共有コード】`,
      `${encodeShareCode()}`,
      ``,
      `【リマインダー】`,
      `- 2027年6月のお引越し前後に届く返礼品は、発送前に自治体またはふるなびマイページより住所変更を行ってください。`
    );

    return lines.join("\n");
  }

  function copyShoppingList() {
    const text = buildShoppingListText();
    copyTextToClipboard(
      text,
      () => showToast("ふるなび注文リストをクリップボードにコピーしました"),
      () => {
        openExportModal();
        showToast("プレビューを開きました（手動でコピーしてください）");
      }
    );
  }

  function openDrawer() {
    document.getElementById("drawer-backdrop").classList.add("is-open");
    document.getElementById("catalog-drawer").classList.add("is-open");
    document.getElementById("catalog-drawer").setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    document.getElementById("drawer-backdrop").classList.remove("is-open");
    document.getElementById("catalog-drawer").classList.remove("is-open");
    document.getElementById("catalog-drawer").setAttribute("aria-hidden", "true");
  }

  function openExportModal() {
    document.getElementById("export-preview-text").textContent = buildShoppingListText();
    document.getElementById("export-modal-backdrop").classList.add("is-open");
    document.getElementById("export-modal").classList.add("is-open");
    document.getElementById("export-modal").setAttribute("aria-hidden", "false");
  }

  function closeExportModal() {
    document.getElementById("export-modal-backdrop").classList.remove("is-open");
    document.getElementById("export-modal").classList.remove("is-open");
    document.getElementById("export-modal").setAttribute("aria-hidden", "true");
  }

  // ========================================================================
  // Event Binding
  // ========================================================================

  function bindEvents() {
    document.getElementById("plan-selector-grid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-plan-id]");
      if (btn) selectPlan(btn.dataset.planId);
    });

    document.body.addEventListener("click", (e) => {
      const toggleBtn = e.target.closest("[data-toggle-item]");
      if (toggleBtn) {
        const itemId = toggleBtn.dataset.toggleItem;
        const inVault = Boolean(toggleBtn.closest("#vault-grid"));
        const rectBefore = inVault ? toggleBtn.getBoundingClientRect().top : null;
        toggleItem(itemId, { rebuildVault: !inVault });
        if (inVault && rectBefore !== null) {
          const delta = toggleBtn.getBoundingClientRect().top - rectBefore;
          if (Math.abs(delta) > 0.5) {
            window.scrollBy({ top: delta, behavior: "instant" });
          }
        }
        return;
      }
      const calRemoveItem = e.target.closest("[data-cal-remove-item]");
      if (calRemoveItem) {
        removeItemFromCalendar(calRemoveItem.dataset.calRemoveItem);
        return;
      }
      const calRemoveCustom = e.target.closest("[data-cal-remove-custom]");
      if (calRemoveCustom) {
        removeCustomItem(calRemoveCustom.dataset.calRemoveCustom);
        return;
      }
      const calAddMonth = e.target.closest("[data-cal-add-month]");
      if (calAddMonth) {
        openMonthModal(calAddMonth.dataset.calAddMonth);
        return;
      }
      const slotBtn = e.target.closest("[data-slot-item]");
      if (slotBtn && state.activePickerMonth) {
        slotItemIntoMonth(slotBtn.dataset.slotItem, state.activePickerMonth);
        return;
      }
      const monthTab = e.target.closest("[data-month-tab]");
      if (monthTab) {
        switchMonthModalTab(monthTab.dataset.monthTab);
        return;
      }
      const catBtn = e.target.closest("[data-cat]");
      if (catBtn) {
        state.filters.category = catBtn.dataset.cat;
        renderVault();
      }
    });

    const calToggleBtn = document.getElementById("btn-toggle-calendar");
    if (calToggleBtn) {
      calToggleBtn.addEventListener("click", () => {
        const body = document.getElementById("calendar-collapsible");
        const label = document.getElementById("calendar-toggle-label");
        const collapsed = body.classList.toggle("is-collapsed");
        calToggleBtn.setAttribute("aria-expanded", String(!collapsed));
        label.textContent = collapsed ? "カレンダーを展開する" : "カレンダーを折りたたむ";
      });
    }

    document.getElementById("btn-toggle-customize").addEventListener("click", () => {
      state.customizeMode = !state.customizeMode;
      if (state.customizeMode) openDrawer();
      renderPlanStage(computeMetricsForIds(state.selectedIds));
    });

    document.getElementById("btn-reset-plan").addEventListener("click", () => {
      selectPlan(state.activePlanId);
      showToast("元の外商ご提案プランに戻しました");
    });

    document.getElementById("btn-open-drawer").addEventListener("click", openDrawer);
    document.getElementById("btn-close-drawer").addEventListener("click", closeDrawer);
    document.getElementById("drawer-backdrop").addEventListener("click", closeDrawer);

    document.getElementById("drawer-search-input").addEventListener("input", (e) => {
      state.drawerSearch = e.target.value;
      renderDrawer(computeMetricsForIds(state.selectedIds));
    });

    document.getElementById("vault-search").addEventListener("input", (e) => {
      state.filters.search = e.target.value;
      renderVault();
    });
    document.getElementById("vault-month-filter").addEventListener("change", (e) => {
      state.filters.month = e.target.value;
      renderVault();
    });
    document.getElementById("vault-rebate-filter").addEventListener("change", (e) => {
      state.filters.minRebate = Number(e.target.value) || 0;
      renderVault();
    });
    document.getElementById("vault-sort").addEventListener("change", (e) => {
      state.filters.sort = e.target.value;
      renderVault();
    });

    document.getElementById("btn-share-header").addEventListener("click", () => openShareModal(true));
    document.getElementById("btn-close-share-modal").addEventListener("click", closeShareModal);
    document.getElementById("share-modal-backdrop").addEventListener("click", closeShareModal);
    document.getElementById("btn-copy-share-code").addEventListener("click", () => {
      const code = encodeShareCode();
      copyTextToClipboard(
        code,
        () => showToast("共有コードをコピーしました"),
        () => showToast("コードを選択してコピーしてください")
      );
    });
    document.getElementById("btn-copy-share-url").addEventListener("click", () => {
      const url = new URL(window.location.href);
      url.searchParams.set("code", encodeShareCode());
      copyTextToClipboard(
        url.toString(),
        () => showToast("共有URLをコピーしました"),
        () => showToast("URLのコピーに失敗しました")
      );
    });
    document.getElementById("btn-load-share-code").addEventListener("click", () => {
      const input = document.getElementById("share-code-input").value;
      const errEl = document.getElementById("share-load-error");
      try {
        decodeAndApplyShareCode(input);
        errEl.classList.add("is-hidden");
        closeShareModal();
        showToast("共有コードからプランを復元しました");
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("is-hidden");
      }
    });

    document.getElementById("btn-close-month-modal").addEventListener("click", closeMonthModal);
    document.getElementById("month-modal-backdrop").addEventListener("click", closeMonthModal);
    document.getElementById("month-picker-search-input").addEventListener("input", (e) => {
      state.monthPickerSearch = e.target.value;
      renderMonthPicker();
    });
    document.getElementById("custom-delivery-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!state.activePickerMonth) return;
      const name = document.getElementById("custom-item-name").value.trim();
      if (!name) return;
      const municipality = document.getElementById("custom-item-muni").value.trim();
      const donation_jpy = Number(document.getElementById("custom-item-donation").value) || 0;
      const retail_jpy = Number(document.getElementById("custom-item-retail").value) || 0;
      state.customItems.push({
        id: `custom-${Date.now()}`,
        month: state.activePickerMonth,
        name,
        municipality,
        donation_jpy,
        retail_jpy
      });
      e.target.reset();
      recomputeCustomizedFlag();
      renderAll();
      closeMonthModal();
      showToast(`${name} をカレンダーに追加しました`);
    });

    document.getElementById("btn-export-header").addEventListener("click", copyShoppingList);
    document.getElementById("btn-copy-export").addEventListener("click", copyShoppingList);
    document.getElementById("btn-preview-export").addEventListener("click", openExportModal);
    document.getElementById("btn-copy-from-modal").addEventListener("click", copyShoppingList);
    document.getElementById("btn-close-modal").addEventListener("click", closeExportModal);
    document.getElementById("btn-close-modal-2").addEventListener("click", closeExportModal);
    document.getElementById("export-modal-backdrop").addEventListener("click", closeExportModal);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeDrawer();
        closeExportModal();
        closeMonthModal();
        closeShareModal();
      }
    });
  }

  // ========================================================================
  // Bootstrap
  // ========================================================================

  async function init() {
    bindEvents();
    const banner = document.getElementById("status-banner");
    const main = document.getElementById("app-main");

    try {
      const res = await fetch("./data/plans.json", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: data/plans.json がまだ準備されていません`);
      }
      const data = await res.json();
      state.raw = data;

      if (data.budget) {
        state.budget = { ...state.budget, ...data.budget };
      }

      state.existingOrders = (data.existing_orders || []).map(normalizeExistingOrder);
      state.catalog = (data.catalog || []).map(normalizeCatalogItem);
      state.catalogById = new Map(state.catalog.map((i) => [i.id, i]));
      state.catalogIndexById = new Map(state.catalog.map((i, idx) => [i.id, idx]));
      state.plans = (data.plans || []).map(normalizePlan);

      if (state.plans.length > 0) {
        state.activePlanId = state.plans[0].id;
        state.selectedIds = new Set(state.plans[0].item_ids);
      }

      const urlCode = new URLSearchParams(window.location.search).get("code");
      if (urlCode) {
        try {
          decodeAndApplyShareCode(urlCode);
        } catch {
          // Ignore malformed code in URL
        }
      }

      banner.classList.add("is-hidden");
      main.classList.remove("is-loading");
      renderAll();
    } catch (err) {
      banner.classList.add("is-error");
      banner.innerHTML = `<span>データの読み込みに失敗しました: ${escapeHtml(err.message)}</span>`;
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
