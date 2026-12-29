/* Aaila Station — Simple Shop Frontend (Zero dependencies, CSP-safe) */
(() => {
  'use strict';

  const state = {
    user: null,
    setupDone: false,
    page: 'home',
    itemSection: 'LIQUOR',
    saleSection: 'LIQUOR',
    cart: [], // { itemId, name, saleUnit, unitPrice, quantity }
    items: [],
    suppliers: [],
    customers: [],
    stockInDraftLines: [],
    deferredInstallPrompt: null,
    selectedDate: null,
  };

  // ---------- Helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (v) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const rs = (n) => {
    const num = Number(n || 0);
    return `Rs ${num.toLocaleString('en-IN', {
      minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  };

  function nepalTimeLabel() {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kathmandu',
        dateStyle: 'medium',
        timeStyle: 'short',
        hour12: true,
      }).format(new Date());
    } catch {
      return new Date().toLocaleString();
    }
  }

  function showToast(msg, kind = 'ok') {
    const el = $('#toast');
    el.textContent = msg;
    el.className = `toast ${kind}`;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), kind === 'info' ? 5000 : 3200);
  }

  async function api(path, options = {}) {
    const res = await fetch(`/api${path}`, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { message: text };
    }
    if (!res.ok) {
      if (res.status === 401 && !path.startsWith('/auth/')) {
        state.user = null;
        showAuthScreen(true);
      }
      const msg = Array.isArray(data?.message)
        ? data.message.join(', ')
        : data?.message || `Error (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function openModal(html) {
    const root = $('#modalRoot');
    root.innerHTML = `<div class="modal-card">${html}</div>`;
    root.classList.remove('hidden');
  }

  function closeModal() {
    const root = $('#modalRoot');
    root.classList.add('hidden');
    root.innerHTML = '';
  }

  $('#modalRoot').addEventListener('click', (e) => {
    if (e.target.id === 'modalRoot') closeModal();
  });

  function askCancel(title, onConfirm) {
    openModal(`
      <h2>Cancel Entry?</h2>
      <p class="text-muted">${esc(title)}</p>
      <p class="alert alert-amber">Entries are never deleted. This entry will be marked as CANCELLED and stock/balance will be reversed.</p>
      <div class="field">
        <label for="cancelReasonInput">Reason (optional)</label>
        <input id="cancelReasonInput" type="text" placeholder="e.g. Wrong quantity entered" />
      </div>
      <div class="btn-row">
        <button id="confirmCancelBtn" class="btn btn-red" style="flex:1">Yes, Cancel Entry</button>
        <button id="dismissCancelBtn" class="btn btn-outline" style="flex:1">Keep It</button>
      </div>
    `);
    $('#dismissCancelBtn').onclick = closeModal;
    $('#confirmCancelBtn').onclick = async () => {
      const reason = $('#cancelReasonInput').value.trim();
      closeModal();
      try {
        await onConfirm(reason);
        showToast('Entry cancelled safely.', 'ok');
        await renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'err');
      }
    };
  }

  // ---------- Auth ----------
  function showAuthScreen(setupDone) {
    state.setupDone = setupDone;
    $('#appScreen').classList.add('hidden');
    $('#authScreen').classList.remove('hidden');
    $('#authError').classList.add('hidden');
    $('#recoveryBox').classList.add('hidden');
    $('#resetForm').classList.add('hidden');

    if (!setupDone) {
      $('#authSubtitle').textContent = 'First-time owner setup';
      $('#setupForm').classList.remove('hidden');
      $('#loginForm').classList.add('hidden');
    } else {
      $('#authSubtitle').textContent = 'Log in to your shop';
      $('#setupForm').classList.add('hidden');
      $('#loginForm').classList.remove('hidden');
    }
  }

  function showAuthError(msg) {
    const el = $('#authError');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function showAppScreen() {
    $('#authScreen').classList.add('hidden');
    $('#appScreen').classList.remove('hidden');
    buildNav();
    updateClock();
    renderCurrentPage();
  }

  function updateClock() {
    const el = $('#nepalClock');
    if (el) el.textContent = `${nepalTimeLabel()} (Nepal)`;
  }
  setInterval(updateClock, 30000);

  $('#setupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#authError').classList.add('hidden');
    try {
      const data = await api('/auth/setup', {
        method: 'POST',
        body: {
          username: $('#setupUsername').value.trim(),
          password: $('#setupPassword').value,
        },
      });
      state.user = data.user;
      state.setupDone = true;
      $('#setupForm').classList.add('hidden');
      $('#recoveryKeyText').textContent = data.recoveryKey;
      $('#recoveryBox').classList.remove('hidden');
      $('#authSubtitle').textContent = 'Account created — save your key';
    } catch (err) {
      showAuthError(err.message);
    }
  });

  $('#recoveryDoneBtn').addEventListener('click', () => {
    showAppScreen();
  });

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#authError').classList.add('hidden');
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: {
          username: $('#loginUsername').value.trim(),
          password: $('#loginPassword').value,
          label: navigator.userAgent.slice(0, 60),
        },
      });
      state.user = data.user;
      $('#loginPassword').value = '';
      showAppScreen();
    } catch (err) {
      showAuthError(err.message);
    }
  });

  $('#showResetBtn').addEventListener('click', () => {
    $('#authError').classList.add('hidden');
    $('#loginForm').classList.add('hidden');
    $('#resetForm').classList.remove('hidden');
    $('#authSubtitle').textContent = 'Reset your password';
  });

  $('#backToLoginBtn').addEventListener('click', () => {
    showAuthScreen(true);
  });

  $('#resetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#authError').classList.add('hidden');
    try {
      const data = await api('/auth/reset-password', {
        method: 'POST',
        body: {
          username: $('#resetUsername').value.trim(),
          recoveryKey: $('#resetKey').value.trim(),
          newPassword: $('#resetNewPassword').value,
        },
      });
      $('#resetForm').classList.add('hidden');
      $('#recoveryKeyText').textContent = data.recoveryKey;
      $('#recoveryBox').classList.remove('hidden');
      $('#authSubtitle').textContent = 'Password reset — save new key';
      const status = await api('/auth/status');
      state.user = status.user;
    } catch (err) {
      showAuthError(err.message);
    }
  });

  // ---------- Navigation ----------
  const MOBILE_TABS = [
    { id: 'home', label: 'Home', icon: '🏠' },
    { id: 'sale', label: 'Sale', icon: '💰' },
    { id: 'items', label: 'Items', icon: '🍾' },
    { id: 'udhar', label: 'Udhar', icon: '📒' },
    { id: 'more', label: 'More', icon: '☰' },
  ];

  const DESKTOP_TABS = [
    { id: 'home', label: 'Home', icon: '🏠' },
    { id: 'sale', label: 'Sale', icon: '💰' },
    { id: 'items', label: 'Items & Stock', icon: '🍾' },
    { id: 'stock-in', label: 'Stock In', icon: '📦' },
    { id: 'udhar', label: 'Udhar', icon: '📒' },
    { id: 'suppliers', label: 'Suppliers', icon: '🚚' },
    { id: 'losses', label: 'Breakage / Expired', icon: '⚠️' },
    { id: 'expenses', label: 'Expenses', icon: '💸' },
    { id: 'drawings', label: 'Drawing', icon: '👤' },
    { id: 'daily-cash', label: 'Daily Cash', icon: '🧮' },
    { id: 'settings', label: 'Settings & Backup', icon: '⚙️' },
  ];

  function go(page) {
    state.page = page;
    buildNav();
    renderCurrentPage();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function buildNav() {
    const isMoreSub = ['stock-in', 'suppliers', 'losses', 'expenses', 'drawings', 'daily-cash', 'settings'].includes(state.page);
    $('#bottomNav').innerHTML = MOBILE_TABS.map(
      (t) => `
      <button type="button" class="nav-btn ${state.page === t.id || (t.id === 'more' && isMoreSub) ? 'active' : ''}" data-go="${t.id}">
        <span class="nav-icon">${t.icon}</span>
        <span>${t.label}</span>
      </button>`,
    ).join('');

    $('#sidebarNav').innerHTML = DESKTOP_TABS.map(
      (t) => `
      <button type="button" class="nav-btn ${state.page === t.id ? 'active' : ''}" data-go="${t.id}">
        <span class="nav-icon">${t.icon}</span>
        <span>${t.label}</span>
      </button>`,
    ).join('');

    document.querySelectorAll('[data-go]').forEach((btn) => {
      btn.onclick = () => go(btn.dataset.go);
    });
  }

  $('#refreshBtn').addEventListener('click', () => renderCurrentPage());

  // ---------- Install prompt (PWA) ----------
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('#installAppBtn').classList.remove('hidden');
  });

  $('#installAppBtn').addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    $('#installAppBtn').classList.add('hidden');
  });

  // ---------- Shared Data Loader ----------
  async function loadCoreLists() {
    const [items, suppliers, customers] = await Promise.all([
      api('/items'),
      api('/suppliers'),
      api('/customers'),
    ]);
    state.items = items;
    state.suppliers = suppliers;
    state.customers = customers;
  }

  async function renderCurrentPage() {
    const container = $('#pageContent');
    try {
      switch (state.page) {
        case 'home': return await renderHome(container);
        case 'sale': return await renderSale(container);
        case 'items': return await renderItems(container);
        case 'stock-in': return await renderStockIn(container);
        case 'udhar': return await renderUdhar(container);
        case 'suppliers': return await renderSuppliers(container);
        case 'losses': return await renderLosses(container);
        case 'expenses': return await renderExpenses(container);
        case 'drawings': return await renderDrawings(container);
        case 'daily-cash': return await renderDailyCash(container);
        case 'settings': return await renderSettings(container);
        case 'more': return renderMore(container);
        default: return await renderHome(container);
      }
    } catch (err) {
      container.innerHTML = `<div class="alert alert-red">Could not load page: ${esc(err.message)}</div>`;
    }
  }

  // ---------- HOME (Shop Pulse Bento Dashboard) ----------
  function buildRingSvg(pct, strokeColor, trackColor = 'rgba(17,24,39,0.09)') {
    const r = 35;
    const c = 2 * Math.PI * r;
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const offset = c - (clamped / 100) * c;
    return `<svg class="ring-svg" viewBox="0 0 86 86" aria-hidden="true">
      <circle cx="43" cy="43" r="${r}" fill="none" stroke="${trackColor}" stroke-width="9"></circle>
      <circle cx="43" cy="43" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
    </svg>`;
  }

  async function renderHome(el) {
    const d = await api('/dashboard/today');
    const c = d.cash;
    const salesTotal = Number(d.sales.total || 0);
    const cashSales = Number(d.payments?.cashSales ?? d.sales.cash ?? 0);
    const onlineSales = Number(d.payments?.onlineSales ?? d.sales.online ?? 0);
    const udharSales = Number(d.payments?.udharSales ?? d.sales.udhar ?? 0);
    const totalCashIn = Number(d.payments?.totalCashIn ?? cashSales + Number(c.udharCashReceived || 0));
    const totalOnlineIn = Number(d.payments?.totalOnlineIn ?? onlineSales);
    const expensesTotal = Number(d.expenses?.total ?? d.profit.expenses ?? 0);
    const expensesCount = Number(d.expenses?.count ?? 0);
    const expensesCash = Number(d.expenses?.cash ?? 0);
    const expensesOnline = Number(d.expenses?.online ?? 0);
    const totalItems = Math.max(1, Number(d.totalItemsCount ?? d.lowStockItems.length));
    const lowCount = d.lowStockItems.length;

    const cashPct = salesTotal > 0 ? Math.round((cashSales / salesTotal) * 100) : 0;
    const onlinePct = salesTotal > 0 ? Math.round((onlineSales / salesTotal) * 100) : 0;
    const udharPct = salesTotal > 0 ? Math.max(0, 100 - cashPct - onlinePct) : 0;
    const expensePct = salesTotal > 0 ? Math.min(100, Math.round((expensesTotal / salesTotal) * 100)) : (expensesTotal > 0 ? 100 : 0);
    const lowPct = Math.round((lowCount / totalItems) * 100);

    const cashStatusLabel =
      c.status === 'OPEN'
        ? 'Day Open'
        : c.status === 'EXACT'
          ? 'Cash Exact'
          : c.status === 'SHORT'
            ? `Short ${rs(Math.abs(c.shortOrExtra))}`
            : `Extra ${rs(c.shortOrExtra)}`;

    const cashStatusClass =
      c.status === 'SHORT' ? 'warn' : c.status === 'EXACT' ? 'good' : '';

    el.innerHTML = `
      <section class="pulse-hero">
        <div class="pulse-top">
          <div>
            <div class="pulse-eyebrow">Aaila Station · ${esc(d.businessDate)}</div>
            <div class="pulse-amount">${rs(salesTotal)}</div>
            <div style="font-size:13px;color:#fde68a;font-weight:600;margin-top:2px;">
              Today's Sales · ${d.sales.count} bill${d.sales.count === 1 ? '' : 's'}
            </div>
          </div>
          <span class="pulse-pill ${d.profit.net >= 0 ? 'good' : 'warn'}">
            Profit ${rs(d.profit.net)}
          </span>
        </div>

        <div class="pulse-pill-row">
          <span class="pulse-pill">Drawer ${rs(c.expectedCash)}</span>
          <span class="pulse-pill ${cashStatusClass}">${esc(cashStatusLabel)}</span>
          ${d.profit.loss > 0 ? `<span class="pulse-pill warn">Loss ${rs(d.profit.loss)}</span>` : ''}
        </div>

        <div class="split-bar-wrap">
          <div class="split-bar-track" aria-label="Payment split">
            ${
              salesTotal > 0
                ? `<div class="split-seg cash" style="width:${cashPct}%"></div>
                   <div class="split-seg online" style="width:${onlinePct}%"></div>
                   <div class="split-seg udhar" style="width:${udharPct}%"></div>`
                : `<div class="split-seg" style="width:100%;background:rgba(255,255,255,0.12)"></div>`
            }
          </div>
          <div class="split-legend">
            <span><i class="split-dot" style="background:#34d399;"></i>Cash ${cashPct}% (${rs(cashSales)})</span>
            <span><i class="split-dot" style="background:#60a5fa;"></i>Online ${onlinePct}% (${rs(onlineSales)})</span>
            <span><i class="split-dot" style="background:#fbbf24;"></i>Udhar ${udharPct}% (${rs(udharSales)})</span>
          </div>
        </div>

        <div class="hero-actions">
          <button type="button" class="hero-action-btn primary" data-quick="sale">💰 + Sale</button>
          <button type="button" class="hero-action-btn" data-quick="stock-in">📦 Stock In</button>
          <button type="button" class="hero-action-btn" data-quick="expenses">💸 Expense</button>
          <button type="button" class="hero-action-btn" data-quick="daily-cash">🧮 Cash</button>
        </div>
      </section>

      <section class="bento-rings" aria-label="Shop metrics">
        <button type="button" class="ring-tile tone-cash" data-quick="daily-cash">
          <div class="ring-title">Cash Payment ↗</div>
          <div class="ring-wrap">
            ${buildRingSvg(cashPct, '#16a34a', '#dcfce7')}
            <div class="ring-center">${cashPct}%<small>of sales</small></div>
          </div>
          <div class="ring-value text-green">${rs(totalCashIn)}</div>
          <div class="ring-sub">Sales ${rs(cashSales)}${c.udharCashReceived > 0 ? `<br/>+ Udhar ${rs(c.udharCashReceived)}` : ''}</div>
        </button>

        <button type="button" class="ring-tile tone-online" data-quick="sale">
          <div class="ring-title">Online Payment ↗</div>
          <div class="ring-wrap">
            ${buildRingSvg(onlinePct, '#2563eb', '#dbeafe')}
            <div class="ring-center">${onlinePct}%<small>of sales</small></div>
          </div>
          <div class="ring-value text-blue">${rs(totalOnlineIn)}</div>
          <div class="ring-sub">eSewa / Fonepay / Bank${d.payments?.udharOnlineReceived > 0 ? `<br/>+ Udhar ${rs(d.payments.udharOnlineReceived)}` : ''}</div>
        </button>

        <button type="button" class="ring-tile tone-expense" data-quick="expenses">
          <div class="ring-title">Expenses ↗</div>
          <div class="ring-wrap">
            ${buildRingSvg(expensePct, '#d97706', '#fef3c7')}
            <div class="ring-center">${expensesCount}<small>${expensesCount === 1 ? 'entry' : 'entries'}</small></div>
          </div>
          <div class="ring-value text-amber">${rs(expensesTotal)}</div>
          <div class="ring-sub">Cash ${rs(expensesCash)} · Online ${rs(expensesOnline)}</div>
        </button>

        <button type="button" class="ring-tile ${lowCount > 0 ? 'tone-low' : 'tone-ok'}" data-quick="items">
          <div class="ring-title">Low Stocks ↗</div>
          <div class="ring-wrap">
            ${buildRingSvg(lowCount > 0 ? Math.max(8, lowPct) : 100, lowCount > 0 ? '#dc2626' : '#16a34a', lowCount > 0 ? '#fee2e2' : '#dcfce7')}
            <div class="ring-center">${lowCount}<small>of ${d.totalItemsCount ?? lowCount}</small></div>
          </div>
          <div class="ring-value ${lowCount > 0 ? 'text-red' : 'text-green'}">${lowCount > 0 ? `${lowCount} Low` : 'All OK'}</div>
          <div class="ring-sub">${lowCount > 0 ? 'Tap to check items' : 'Every item stocked'}</div>
        </button>
      </section>

      <section class="ledger-strip">
        <button type="button" class="ledger-card" data-quick="udhar">
          <div>
            <div class="ledger-label">Udhar (Owed to Me)</div>
            <div class="ledger-val text-blue">${rs(d.udhar.totalOwed)}</div>
            <div class="kpi-sub">${d.udhar.customerCount} customer(s)</div>
          </div>
          <span class="badge badge-blue">Open →</span>
        </button>

        <button type="button" class="ledger-card" data-quick="suppliers">
          <div>
            <div class="ledger-label">Suppliers Owed</div>
            <div class="ledger-val text-red">${rs(d.suppliers.totalOwed)}</div>
            <div class="kpi-sub">${d.suppliers.supplierCount} unpaid</div>
          </div>
          <span class="badge badge-red">Pay →</span>
        </button>

        <button type="button" class="ledger-card" data-quick="daily-cash">
          <div>
            <div class="ledger-label">Gross Profit</div>
            <div class="ledger-val ${d.profit.gross >= 0 ? 'text-green' : 'text-red'}">${rs(d.profit.gross)}</div>
            <div class="kpi-sub">Opening cash ${rs(c.openingCash)}</div>
          </div>
          <span class="badge badge-green">Cash →</span>
        </button>
      </section>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
          <h2 style="margin:0;">Low Stock Watchlist (${lowCount})</h2>
          ${lowCount > 0 ? `<button type="button" class="btn btn-soft btn-sm" data-quick="stock-in">Restock →</button>` : ''}
        </div>
        ${
          lowCount === 0
            ? '<p class="text-muted" style="margin:0;">All items have enough stock.</p>'
            : d.lowStockItems
                .map((i) => {
                  const cap = Math.max(1, i.lowStockThreshold || 1);
                  const pct = i.stockQty <= 0 ? 4 : Math.min(100, Math.round((i.stockQty / (cap * 2)) * 100));
                  const secLabel = i.section === 'CIGARETTE' ? 'Cigarettes' : i.section === 'SNACK' ? 'Snacks' : 'Liquor';
                  return `
                  <div class="stock-shelf-row">
                    <div style="flex:1;min-width:160px;">
                      <div class="list-item-title">${esc(i.name)} ${i.size ? `<span class="text-muted">(${esc(i.size)})</span>` : ''}</div>
                      <div class="list-item-meta">${secLabel}${i.brand ? ' · ' + esc(i.brand) : ''}</div>
                      <div class="stock-meter">
                        <div class="stock-meter-fill ${i.stockQty === 0 && (!i.openSticks || i.openSticks === 0) ? 'zero' : 'low'}" style="width:${pct}%"></div>
                      </div>
                    </div>
                    <div style="text-align:right;">
                      <span class="badge ${i.stockQty === 0 && (!i.openSticks || i.openSticks === 0) ? 'badge-red' : 'badge-amber'}">${esc(i.stockLabel)}</span>
                    </div>
                  </div>`;
                })
                .join('')
        }
      </div>
    `;

    el.querySelectorAll('[data-quick]').forEach((b) => {
      b.onclick = () => go(b.dataset.quick);
    });
  }

  // ---------- MORE MENU ----------
  function renderMore(el) {
    const tiles = [
      { id: 'stock-in', icon: '📦', title: 'Stock In' },
      { id: 'suppliers', icon: '🚚', title: 'Suppliers' },
      { id: 'losses', icon: '⚠️', title: 'Breakage / Expired' },
      { id: 'expenses', icon: '💸', title: 'Expenses' },
      { id: 'drawings', icon: '👤', title: 'Drawing' },
      { id: 'daily-cash', icon: '🧮', title: 'Daily Cash' },
      { id: 'settings', icon: '⚙️', title: 'Settings & Backup' },
    ];
    el.innerHTML = `
      <h1 class="page-title">More</h1>
      <div class="menu-grid">
        ${tiles
          .map(
            (t) => `<button type="button" class="menu-tile" data-more="${t.id}">
              <span class="tile-icon">${t.icon}</span>
              <span>${t.title}</span>
            </button>`,
          )
          .join('')}
      </div>
    `;
    el.querySelectorAll('[data-more]').forEach((b) => {
      b.onclick = () => go(b.dataset.more);
    });
  }

  // ---------- SALE ----------
  function addToCart(item, saleUnit) {
    const unitPrice = saleUnit === 'STICK' ? item.stickSellingPrice : item.sellingPrice;
    const existing = state.cart.find((c) => c.itemId === item.id && c.saleUnit === saleUnit);
    if (existing) {
      existing.quantity += 1;
    } else {
      state.cart.push({
        itemId: item.id,
        name: item.name,
        size: item.size,
        saleUnit,
        unitPrice,
        quantity: 1,
      });
    }
    renderSale($('#pageContent'), true);
  }

  async function renderSale(el, skipFetch = false) {
    if (!skipFetch) {
      await loadCoreLists();
    }
    const todaySales = await api('/sales');
    const visibleItems = state.items.filter((i) => i.section === state.saleSection);
    const cartTotal = state.cart.reduce((s, c) => s + c.unitPrice * c.quantity, 0);

    el.innerHTML = `
      <div class="page-title">
        <span>Record Sale</span>
        ${state.cart.length > 0 ? `<span class="badge badge-amber">Cart: ${rs(cartTotal)}</span>` : ''}
      </div>

      ${
        state.cart.length > 0
          ? `
        <div class="cart-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong style="font-size:18px;">Current Bill: ${rs(cartTotal)}</strong>
            <button id="clearCartBtn" type="button" class="btn btn-outline btn-sm">Clear</button>
          </div>
          ${state.cart
            .map(
              (c, idx) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #fed7aa;">
              <div>
                <strong>${esc(c.name)}</strong> (${esc(c.saleUnit)})
                <div class="text-muted" style="font-size:13px;">${rs(c.unitPrice)} each</div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <button type="button" class="btn btn-outline btn-sm" data-dec="${idx}">−</button>
                <strong style="min-width:26px;text-align:center;">${c.quantity}</strong>
                <button type="button" class="btn btn-outline btn-sm" data-inc="${idx}">+</button>
                <strong style="min-width:74px;text-align:right;">${rs(c.unitPrice * c.quantity)}</strong>
              </div>
            </div>`,
            )
            .join('')}

          <div class="form-row cols-3" style="margin-top:12px;">
            <div class="field" style="margin:0;">
              <label for="saleCashInput">Cash Paid (Rs)</label>
              <input id="saleCashInput" type="number" step="0.01" min="0" value="${cartTotal}" />
            </div>
            <div class="field" style="margin:0;">
              <label for="saleOnlineInput">Online Paid (Rs)</label>
              <input id="saleOnlineInput" type="number" step="0.01" min="0" value="0" />
            </div>
            <div class="field" style="margin:0;">
              <label for="saleCustomerSelect">Customer (for Udhar)</label>
              <select id="saleCustomerSelect">
                <option value="">— Walk-in —</option>
                ${state.customers.map((cu) => `<option value="${cu.id}">${esc(cu.name)} (owes ${rs(cu.balance)})</option>`).join('')}
              </select>
            </div>
          </div>
          <div id="saleUdharPreview" class="text-muted" style="font-size:14px;font-weight:700;margin:8px 0;"></div>
          <div class="btn-row">
            <button id="payCashBtn" type="button" class="btn btn-green btn-sm">Full Cash</button>
            <button id="payOnlineBtn" type="button" class="btn btn-blue btn-sm">Full Online</button>
            <button id="payUdharBtn" type="button" class="btn btn-outline btn-sm">Full Udhar</button>
          </div>
          <div class="field" style="margin-top:10px;margin-bottom:10px;">
            <input id="saleNotesInput" type="text" placeholder="Notes (optional)" />
          </div>
          <button id="completeSaleBtn" type="button" class="btn btn-primary btn-block">Save Sale (${rs(cartTotal)})</button>
        </div>`
          : ''
      }

      <div class="tabs">
        <button type="button" class="tab-btn ${state.saleSection === 'LIQUOR' ? 'active' : ''}" data-ssec="LIQUOR">Liquor</button>
        <button type="button" class="tab-btn ${state.saleSection === 'CIGARETTE' ? 'active' : ''}" data-ssec="CIGARETTE">Cigarettes</button>
      </div>

      ${
        visibleItems.length === 0
          ? `<div class="card empty-state">
              No ${state.saleSection === 'CIGARETTE' ? 'cigarette' : 'liquor'} items yet.<br/>
              <button type="button" class="btn btn-primary btn-sm" style="margin-top:10px;" id="goItemsBtn">+ Add Items</button>
            </div>`
          : `<div class="item-pick-grid" style="margin-bottom:18px;">
              ${visibleItems
                .map((i) => {
                  const isCig = i.section === 'CIGARETTE';
                  const hasBox = i.stockQty > 0;
                  const hasSticks = isCig && i.totalSticks > 0;
                  return `
                  <div class="item-pick-card ${i.isLowStock ? 'low-stock' : ''}">
                    <div>
                      <div class="list-item-title">${esc(i.name)}</div>
                      <div class="list-item-meta">${esc(i.brand)}${i.size ? ' · ' + esc(i.size) : ''}</div>
                    </div>
                    <div><span class="badge ${i.stockQty === 0 && (!isCig || i.openSticks === 0) ? 'badge-red' : i.isLowStock ? 'badge-amber' : 'badge-green'}">${esc(i.stockLabel)}</span></div>
                    ${
                      isCig
                        ? `<div class="btn-row">
                            <button type="button" class="btn btn-primary btn-sm" style="flex:1" data-add="${i.id}" data-unit="STICK" ${hasSticks ? '' : 'disabled'}>+1 Stick (${rs(i.stickSellingPrice)})</button>
                            <button type="button" class="btn btn-soft btn-sm" style="flex:1" data-add="${i.id}" data-unit="BOX" ${hasBox ? '' : 'disabled'}>+1 Box (${rs(i.sellingPrice)})</button>
                          </div>`
                        : `<button type="button" class="btn btn-primary btn-sm btn-block" data-add="${i.id}" data-unit="${i.unitType}" ${hasBox ? '' : 'disabled'}>+1 ${i.unitType === 'CAN' ? 'Can' : 'Bottle'} (${rs(i.sellingPrice)})</button>`
                    }
                  </div>`;
                })
                .join('')}
            </div>`
      }

      <div class="card">
        <h2>Recent Sales</h2>
        ${
          todaySales.length === 0
            ? '<p class="text-muted" style="margin:0;">No sales recorded yet.</p>'
            : todaySales
                .slice(0, 40)
                .map(
                  (s) => `
          <div class="list-item ${s.status === 'CANCELLED' ? 'cancelled' : ''}">
            <div class="list-item-main">
              <div class="list-item-title">
                Sale #${s.id} — ${rs(s.totalAmount)}
                ${s.status === 'CANCELLED' ? '<span class="badge badge-red">CANCELLED</span>' : ''}
              </div>
              <div class="list-item-meta">
                ${esc(s.businessDate)} · ${s.lines.map((l) => `${esc(l.item.name)} ×${l.quantity} ${l.saleUnit} @ ${rs(l.unitPrice)}`).join(', ')}
              </div>
              <div class="list-item-meta">
                Cash ${rs(s.cashPaid)} · Online ${rs(s.onlinePaid)}${s.creditAmount > 0 ? ` · <strong>Udhar ${rs(s.creditAmount)}${s.customer ? ' (' + esc(s.customer.name) + ')' : ''}</strong>` : ''}
                · Profit ${rs(s.totalProfit)}
              </div>
            </div>
            <div class="list-item-right">
              ${s.status === 'ACTIVE' ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-sale="${s.id}">Cancel</button>` : ''}
            </div>
          </div>`,
                )
                .join('')
        }
      </div>
    `;

    el.querySelectorAll('[data-ssec]').forEach((b) => {
      b.onclick = () => {
        state.saleSection = b.dataset.ssec;
        renderSale(el, true);
      };
    });

    const goItems = $('#goItemsBtn');
    if (goItems) goItems.onclick = () => go('items');

    el.querySelectorAll('[data-add]').forEach((b) => {
      b.onclick = () => {
        const item = state.items.find((x) => x.id === Number(b.dataset.add));
        if (item) addToCart(item, b.dataset.unit);
      };
    });

    el.querySelectorAll('[data-inc]').forEach((b) => {
      b.onclick = () => {
        state.cart[Number(b.dataset.inc)].quantity += 1;
        renderSale(el, true);
      };
    });
    el.querySelectorAll('[data-dec]').forEach((b) => {
      b.onclick = () => {
        const idx = Number(b.dataset.dec);
        state.cart[idx].quantity -= 1;
        if (state.cart[idx].quantity <= 0) state.cart.splice(idx, 1);
        renderSale(el, true);
      };
    });

    const clearBtn = $('#clearCartBtn');
    if (clearBtn) {
      clearBtn.onclick = () => {
        state.cart = [];
        renderSale(el, true);
      };
    }

    const updateUdharPreview = () => {
      const prev = $('#saleUdharPreview');
      if (!prev) return;
      const cash = Number($('#saleCashInput').value || 0);
      const online = Number($('#saleOnlineInput').value || 0);
      const diff = Math.round((cartTotal - cash - online) * 100) / 100;
      if (diff > 0) {
        prev.innerHTML = `<span class="text-blue">Udhar remaining: ${rs(diff)} (select customer above)</span>`;
      } else if (diff < 0) {
        prev.innerHTML = `<span class="text-red">Paid amount is more than bill by ${rs(Math.abs(diff))}</span>`;
      } else {
        prev.innerHTML = `<span class="text-green">Paid in full.</span>`;
      }
    };

    if (state.cart.length > 0) {
      $('#saleCashInput').addEventListener('input', updateUdharPreview);
      $('#saleOnlineInput').addEventListener('input', updateUdharPreview);
      updateUdharPreview();

      $('#payCashBtn').onclick = () => {
        $('#saleCashInput').value = cartTotal;
        $('#saleOnlineInput').value = 0;
        updateUdharPreview();
      };
      $('#payOnlineBtn').onclick = () => {
        $('#saleCashInput').value = 0;
        $('#saleOnlineInput').value = cartTotal;
        updateUdharPreview();
      };
      $('#payUdharBtn').onclick = () => {
        $('#saleCashInput').value = 0;
        $('#saleOnlineInput').value = 0;
        updateUdharPreview();
      };

      $('#completeSaleBtn').onclick = async () => {
        try {
          const cashPaid = Number($('#saleCashInput').value || 0);
          const onlinePaid = Number($('#saleOnlineInput').value || 0);
          const custVal = $('#saleCustomerSelect').value;
          const result = await api('/sales', {
            method: 'POST',
            body: {
              lines: state.cart.map((c) => ({
                itemId: c.itemId,
                saleUnit: c.saleUnit,
                quantity: c.quantity,
              })),
              cashPaid,
              onlinePaid,
              customerId: custVal ? Number(custVal) : undefined,
              notes: $('#saleNotesInput').value.trim(),
            },
          });
          state.cart = [];
          if (result.boxOpenedAlerts && result.boxOpenedAlerts.length > 0) {
            const msg = result.boxOpenedAlerts
              .map((a) => `Opened ${a.openedBoxes} box of ${a.itemName} — ${a.sticksLeft} stick(s) left!`)
              .join(' | ');
            showToast(`Sale saved! ${msg}`, 'info');
          } else {
            showToast(`Sale #${result.id} saved (${rs(result.totalAmount)})`, 'ok');
          }
          await renderSale(el, false);
        } catch (err) {
          showToast(err.message, 'err');
        }
      };
    }

    el.querySelectorAll('[data-cancel-sale]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.cancelSale);
        askCancel(`Cancel Sale #${id}? Stock will be added back.`, async (reason) => {
          await api(`/sales/${id}/cancel`, { method: 'POST', body: { reason } });
        });
      };
    });
  }

  // ---------- ITEMS (LIQUOR & CIGARETTES) ----------
  async function renderItems(el) {
    const items = await api('/items?all=true');
    state.items = items;
    const filtered = items.filter((i) => i.section === state.itemSection);
    const isCig = state.itemSection === 'CIGARETTE';
    const isSnack = state.itemSection === 'SNACK';

    el.innerHTML = `
      <div class="page-title">
        <span>Items & Stock</span>
        <button id="addItemBtn" type="button" class="btn btn-primary btn-sm">+ Add ${isCig ? 'Cigarette' : isSnack ? 'Snack' : 'Liquor'}</button>
      </div>

      <div class="tabs">
        <button type="button" class="tab-btn ${state.itemSection === 'LIQUOR' ? 'active' : ''}" data-isec="LIQUOR">Liquor</button>
        <button type="button" class="tab-btn ${isCig ? 'active' : ''}" data-isec="CIGARETTE">Cigarettes</button>
        <button type="button" class="tab-btn ${isSnack ? 'active' : ''}" data-isec="SNACK">Snacks</button>
      </div>

      <div class="card">
        ${
          filtered.length === 0
            ? `<div class="empty-state">No ${isCig ? 'cigarettes' : isSnack ? 'snacks' : 'liquor items'} added yet. Tap the button above to add your first item.</div>`
            : filtered
                .map(
                  (i) => `
          <div class="list-item ${i.active ? '' : 'cancelled'}">
            <div class="list-item-main">
              <div class="list-item-title">${esc(i.name)} ${!i.active ? '<span class="badge badge-gray">Inactive</span>' : ''} ${i.sellingPrice <= 0 ? '<span class="badge badge-amber">Set Price</span>' : ''}</div>
              <div class="list-item-meta">${esc(i.brand)}${i.size ? ' · ' + esc(i.size) : ''} · ${isCig ? '20 sticks/box' : esc(i.unitType)}</div>
              <div class="list-item-meta">
                Buy: ${i.buyingPrice > 0 ? rs(i.buyingPrice) : '<em>not set</em>'} · Sell: <strong>${i.sellingPrice > 0 ? rs(i.sellingPrice) : '<em>not set</em>'}</strong>${isCig ? ` / box · Stick: <strong>${rs(i.stickSellingPrice)}</strong>` : ''}
              </div>
            </div>
            <div class="list-item-right">
              <span class="badge ${i.isLowStock ? 'badge-red' : 'badge-green'}">${esc(i.stockLabel)}</span>
              <button type="button" class="btn btn-outline btn-sm" data-edit-item="${i.id}">Edit / Price</button>
            </div>
          </div>`,
                )
                .join('')
        }
      </div>
    `;

    el.querySelectorAll('[data-isec]').forEach((b) => {
      b.onclick = () => {
        state.itemSection = b.dataset.isec;
        renderItems(el);
      };
    });

    $('#addItemBtn').onclick = () => openItemModal(null, state.itemSection);
    el.querySelectorAll('[data-edit-item]').forEach((b) => {
      b.onclick = () => {
        const item = items.find((x) => x.id === Number(b.dataset.editItem));
        openItemModal(item, item.section);
      };
    });
  }

  function openItemModal(item, section) {
    const isCig = section === 'CIGARETTE';
    const isSnack = section === 'SNACK';
    const isEdit = Boolean(item);
    openModal(`
      <h2>${isEdit ? 'Edit Item & Price' : `Add ${isCig ? 'Cigarette' : isSnack ? 'Snack' : 'Liquor'}`}</h2>
      ${isEdit ? '<p class="alert alert-blue">Changing the price only affects NEW sales. Old sales keep their old price.</p>' : ''}
      <form id="itemForm">
        <div class="field">
          <label>Name *</label>
          <input name="name" required value="${esc(item?.name || '')}" placeholder="${isCig ? 'e.g. Surya Red' : isSnack ? 'e.g. Green Lays' : 'e.g. Khukuri Rum'}" />
        </div>
        <div class="form-row cols-2">
          <div class="field">
            <label>Brand</label>
            <input name="brand" value="${esc(item?.brand || '')}" placeholder="Brand name" />
          </div>
          <div class="field">
            <label>Size</label>
            <input name="size" value="${esc(item?.size || (isCig ? '20 sticks/box' : ''))}" placeholder="${isCig ? '20 sticks/box' : isSnack ? 'e.g. Rs 50 pack' : 'e.g. 750ml'}" />
          </div>
        </div>
        ${
          !isCig && !isSnack && !isEdit
            ? `<div class="field">
                <label>Sold As</label>
                <select name="unitType">
                  <option value="BOTTLE">Bottle</option>
                  <option value="CAN">Can</option>
                </select>
              </div>`
            : ''
        }
        <div class="form-row cols-2">
          <div class="field">
            <label>Buying Price (${isCig ? 'per Box' : 'each'}) Rs *</label>
            <input name="buyingPrice" type="number" step="0.01" min="0" required value="${item ? item.buyingPrice : ''}" />
          </div>
          <div class="field">
            <label>Selling Price (${isCig ? 'per Box' : 'each'}) Rs *</label>
            <input name="sellingPrice" type="number" step="0.01" min="0" required value="${item ? item.sellingPrice : isCig ? 500 : ''}" />
          </div>
        </div>
        ${
          isCig
            ? `<div class="field">
                <label>Stick Selling Price (Rs) *</label>
                <input name="stickSellingPrice" type="number" step="0.01" min="0" required value="${item ? item.stickSellingPrice : 25}" />
              </div>`
            : ''
        }
        <div class="field">
          <label>Low Stock Alert (at or below ${isCig ? 'boxes' : 'units'})</label>
          <input name="lowStockThreshold" type="number" min="0" value="${item ? item.lowStockThreshold : isCig ? 2 : 5}" />
        </div>
        ${
          isEdit
            ? `<div class="field">
                <label>Status</label>
                <select name="active">
                  <option value="true" ${item.active ? 'selected' : ''}>Active</option>
                  <option value="false" ${!item.active ? 'selected' : ''}>Inactive (hidden from sale)</option>
                </select>
              </div>`
            : ''
        }
        <div class="btn-row">
          <button type="submit" class="btn btn-primary" style="flex:1">Save</button>
          <button type="button" id="closeModalBtn" class="btn btn-outline" style="flex:1">Close</button>
        </div>
      </form>
    `);
    $('#closeModalBtn').onclick = closeModal;
    $('#itemForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        name: fd.get('name').toString().trim(),
        brand: fd.get('brand').toString().trim(),
        size: fd.get('size').toString().trim(),
        buyingPrice: Number(fd.get('buyingPrice')),
        sellingPrice: Number(fd.get('sellingPrice')),
        lowStockThreshold: Number(fd.get('lowStockThreshold') || 0),
      };
      if (isCig) body.stickSellingPrice = Number(fd.get('stickSellingPrice'));
      if (!isEdit) {
        body.section = section;
        if (!isCig) body.unitType = fd.get('unitType');
      } else {
        body.active = fd.get('active') === 'true';
      }
      try {
        if (isEdit) {
          await api(`/items/${item.id}`, { method: 'PATCH', body });
        } else {
          await api('/items', { method: 'POST', body });
        }
        closeModal();
        showToast('Item saved!', 'ok');
        await renderItems($('#pageContent'));
      } catch (err) {
        showToast(err.message, 'err');
      }
    };
  }

  // ---------- STOCK IN ----------
  function calcStockInDraftLineTotal(l) {
    if (l.isCig) {
      const stickCost = l.buyingPrice / (l.sticksPerBox || 20);
      return Math.round((l.buyingPrice * l.quantity + stickCost * (l.extraSticks || 0)) * 100) / 100;
    }
    return Math.round(l.buyingPrice * l.quantity * 100) / 100;
  }

  function formatDraftStockInQty(l) {
    if (l.isCig) {
      const parts = [];
      if (l.quantity > 0) parts.push(`${l.quantity} box${l.quantity === 1 ? '' : 'es'}`);
      if (l.extraSticks > 0) parts.push(`${l.extraSticks} stick${l.extraSticks === 1 ? '' : 's'}`);
      return parts.join(' + ') || '0';
    }
    return `${l.quantity}`;
  }

  async function renderStockIn(el) {
    await loadCoreLists();
    const list = await api('/stock-in');
    const draftTotal = Math.round(
      state.stockInDraftLines.reduce((s, l) => s + calcStockInDraftLineTotal(l), 0) * 100,
    ) / 100;

    el.innerHTML = `
      <div class="page-title"><span>Stock In (Purchases)</span></div>

      <div class="card">
        <h2>Add Stock In</h2>
        ${
          state.suppliers.length === 0 || state.items.length === 0
            ? `<div class="alert alert-amber">
                You need at least 1 supplier and 1 item first.
                <div class="btn-row" style="margin-top:8px;">
                  <button type="button" class="btn btn-outline btn-sm" id="siGoSup">Add Supplier</button>
                  <button type="button" class="btn btn-outline btn-sm" id="siGoItem">Add Item</button>
                </div>
              </div>`
            : `
          <div class="field">
            <label>Item</label>
            <select id="siItemSelect">
              ${state.items.map((i) => `<option value="${i.id}" data-bp="${i.buyingPrice}" data-sec="${i.section}" data-spb="${i.sticksPerBox || 20}">${esc(i.name)}${i.size ? ' · ' + esc(i.size) : ''} (${i.section === 'CIGARETTE' ? 'Box + Stick' : i.unitType})</option>`).join('')}
            </select>
          </div>
          <div id="siQtyFields" class="form-row cols-3">
            <div class="field">
              <label id="siQtyLabel">Quantity</label>
              <input id="siQtyInput" type="number" min="0" value="1" />
            </div>
            <div id="siStickField" class="field hidden">
              <label>Extra Sticks (loose)</label>
              <input id="siStickInput" type="number" min="0" value="0" />
            </div>
            <div class="field">
              <label id="siPriceLabel">Buying Price each (Rs)</label>
              <input id="siPriceInput" type="number" step="0.01" min="0" value="${state.items[0]?.buyingPrice ?? 0}" />
            </div>
          </div>
          <div id="siLinePreview" class="text-muted" style="font-size:13px;font-weight:600;margin:-4px 0 10px;"></div>
          <button id="siAddLineBtn" type="button" class="btn btn-soft btn-block" style="margin-bottom:12px;">+ Add Item to Bill</button>

          ${
            state.stockInDraftLines.length > 0
              ? `
            <div style="border:1.5px solid var(--border);border-radius:10px;padding:10px;margin-bottom:12px;">
              ${state.stockInDraftLines
                .map(
                  (l, idx) => `
                <div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid #eee;gap:8px;">
                  <span><strong>${esc(l.name)}</strong> × ${esc(formatDraftStockInQty(l))} @ ${rs(l.buyingPrice)}${l.isCig ? '/box' : ''} = <strong>${rs(calcStockInDraftLineTotal(l))}</strong></span>
                  <button type="button" class="btn btn-outline btn-sm" data-rm-si="${idx}">✕</button>
                </div>`,
                )
                .join('')}
              <div style="text-align:right;font-weight:800;font-size:17px;margin-top:8px;">Total Bill: ${rs(draftTotal)}</div>
            </div>

            <div class="form-row cols-3">
              <div class="field">
                <label>Supplier *</label>
                <select id="siSupplierSelect">
                  ${state.suppliers.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>Paid Now (Rs)</label>
                <input id="siPaidInput" type="number" step="0.01" min="0" value="${draftTotal}" />
              </div>
              <div class="field">
                <label>Paid By</label>
                <select id="siMethodSelect">
                  <option value="CASH">Cash</option>
                  <option value="ONLINE">Online</option>
                </select>
              </div>
            </div>
            <div class="field">
              <input id="siNotesInput" type="text" placeholder="Bill number / notes (optional)" />
            </div>
            <div id="siUnpaidText" class="text-muted" style="font-weight:700;margin-bottom:10px;"></div>
            <button id="siSaveBtn" type="button" class="btn btn-green btn-block">Save Stock In</button>`
              : ''
          }`
        }
      </div>

      <div class="card">
        <h2>Stock In History</h2>
        ${
          list.length === 0
            ? '<p class="text-muted" style="margin:0;">No stock in entries yet.</p>'
            : list
                .map(
                  (r) => `
          <div class="list-item ${r.status === 'CANCELLED' ? 'cancelled' : ''}">
            <div class="list-item-main">
              <div class="list-item-title">
                ${esc(r.supplier.name)} — ${rs(r.totalAmount)}
                ${r.status === 'CANCELLED' ? '<span class="badge badge-red">CANCELLED</span>' : ''}
              </div>
              <div class="list-item-meta">${esc(r.businessDate)} · ${r.lines.map((l) => `${esc(l.item.name)} × ${esc(l.qtyLabel || l.quantity)} @ ${rs(l.buyingPrice)}`).join(', ')}</div>
              <div class="list-item-meta">Paid: ${rs(r.paidAmount)} (${esc(r.paidMethod)}) · Unpaid: <strong class="${r.unpaidAmount > 0 ? 'text-red' : 'text-green'}">${rs(r.unpaidAmount)}</strong></div>
            </div>
            <div class="list-item-right">
              ${r.status === 'ACTIVE' ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-si="${r.id}">Cancel</button>` : ''}
            </div>
          </div>`,
                )
                .join('')
        }
      </div>
    `;

    const siGoSup = $('#siGoSup');
    if (siGoSup) siGoSup.onclick = () => go('suppliers');
    const siGoItem = $('#siGoItem');
    if (siGoItem) siGoItem.onclick = () => go('items');

    const sel = $('#siItemSelect');
    if (sel) {
      const updateSiFields = () => {
        const opt = sel.options[sel.selectedIndex];
        const isCig = opt.dataset.sec === 'CIGARETTE';
        const spb = Number(opt.dataset.spb || 20);
        $('#siStickField').classList.toggle('hidden', !isCig);
        $('#siQtyFields').className = isCig ? 'form-row cols-3' : 'form-row cols-2';
        $('#siQtyLabel').textContent = isCig ? `Boxes (1 box = ${spb} sticks)` : 'Quantity';
        $('#siPriceLabel').textContent = isCig ? 'Buying Price per Box (Rs)' : 'Buying Price each (Rs)';
        updateLinePreview();
      };

      const updateLinePreview = () => {
        const opt = sel.options[sel.selectedIndex];
        const isCig = opt.dataset.sec === 'CIGARETTE';
        const spb = Number(opt.dataset.spb || 20);
        const qty = Number($('#siQtyInput').value || 0);
        const sticks = isCig ? Number($('#siStickInput').value || 0) : 0;
        const bp = Number($('#siPriceInput').value || 0);
        const prev = $('#siLinePreview');
        if (isCig) {
          const stickCost = Math.round((bp / spb) * 100) / 100;
          const total = Math.round((bp * qty + stickCost * sticks) * 100) / 100;
          prev.textContent = `Example: ${qty} box${qty === 1 ? '' : 'es'} + ${sticks} stick${sticks === 1 ? '' : 's'} · ${rs(stickCost)}/stick · Line total: ${rs(total)}`;
        } else {
          prev.textContent = `Line total: ${rs(Math.round(bp * qty * 100) / 100)}`;
        }
      };

      sel.onchange = () => {
        const opt = sel.options[sel.selectedIndex];
        $('#siPriceInput').value = opt.dataset.bp || 0;
        $('#siStickInput').value = 0;
        updateSiFields();
      };
      $('#siQtyInput').addEventListener('input', updateLinePreview);
      $('#siStickInput').addEventListener('input', updateLinePreview);
      $('#siPriceInput').addEventListener('input', updateLinePreview);
      updateSiFields();

      $('#siAddLineBtn').onclick = () => {
        const itemId = Number(sel.value);
        const item = state.items.find((x) => x.id === itemId);
        const isCig = item?.section === 'CIGARETTE';
        const qty = Number($('#siQtyInput').value || 0);
        const extraSticks = isCig ? Number($('#siStickInput').value || 0) : 0;
        const bp = Number($('#siPriceInput').value || 0);
        if (!item || bp < 0 || qty < 0 || extraSticks < 0) {
          return showToast('Enter valid quantity and buying price.', 'err');
        }
        if (isCig ? (qty + extraSticks < 1) : (qty < 1)) {
          return showToast(isCig ? 'Enter at least 1 box or 1 stick.' : 'Enter quantity of at least 1.', 'err');
        }
        state.stockInDraftLines.push({
          itemId,
          name: item.name,
          isCig,
          sticksPerBox: item.sticksPerBox || 20,
          quantity: Math.floor(qty),
          extraSticks: Math.floor(extraSticks),
          buyingPrice: bp,
        });
        renderStockIn(el);
      };
    }

    el.querySelectorAll('[data-rm-si]').forEach((b) => {
      b.onclick = () => {
        state.stockInDraftLines.splice(Number(b.dataset.rmSi), 1);
        renderStockIn(el);
      };
    });

    if ($('#siSaveBtn')) {
      const updateUnpaid = () => {
        const paid = Number($('#siPaidInput').value || 0);
        const unpaid = Math.round((draftTotal - paid) * 100) / 100;
        $('#siUnpaidText').textContent = unpaid >= 0 ? `Unpaid (owed to supplier): ${rs(unpaid)}` : 'Paid is more than bill!';
      };
      $('#siPaidInput').addEventListener('input', updateUnpaid);
      updateUnpaid();

      $('#siSaveBtn').onclick = async () => {
        try {
          await api('/stock-in', {
            method: 'POST',
            body: {
              supplierId: Number($('#siSupplierSelect').value),
              lines: state.stockInDraftLines.map((l) => ({
                itemId: l.itemId,
                unit: l.isCig ? 'BOX' : undefined,
                quantity: l.quantity,
                extraSticks: l.isCig ? l.extraSticks : 0,
                buyingPrice: l.buyingPrice,
              })),
              paidAmount: Number($('#siPaidInput').value || 0),
              paidMethod: $('#siMethodSelect').value,
              notes: $('#siNotesInput').value.trim(),
            },
          });
          state.stockInDraftLines = [];
          showToast('Stock In saved! Inventory updated.', 'ok');
          await renderStockIn(el);
        } catch (err) {
          showToast(err.message, 'err');
        }
      };
    }

    el.querySelectorAll('[data-cancel-si]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.cancelSi);
        askCancel(`Cancel Stock In #${id}? Stock will be removed.`, async (reason) => {
          await api(`/stock-in/${id}/cancel`, { method: 'POST', body: { reason } });
        });
      };
    });
  }

  // ---------- UDHAR (CUSTOMERS) ----------
  async function renderUdhar(el) {
    const customers = await api('/customers');
    state.customers = customers;
    const totalOwed = customers.reduce((s, c) => s + Math.max(0, c.balance), 0);

    el.innerHTML = `
      <div class="page-title">
        <span>Udhar — ${rs(totalOwed)}</span>
        <button id="addCustBtn" type="button" class="btn btn-primary btn-sm">+ Add Customer</button>
      </div>

      <div class="card">
        ${
          customers.length === 0
            ? '<div class="empty-state">No customers yet. Add a customer to track udhar.</div>'
            : customers
                .map(
                  (c) => `
          <div class="list-item">
            <div class="list-item-main">
              <div class="list-item-title">${esc(c.name)}</div>
              <div class="list-item-meta">${esc(c.phone || 'No phone')} · Total Udhar ${rs(c.openingBalance + c.totalCredit)} · Paid ${rs(c.totalPaid)}</div>
            </div>
            <div class="list-item-right">
              <strong class="${c.balance > 0 ? 'text-blue' : 'text-green'}" style="font-size:18px;">${rs(c.balance)}</strong>
              <div class="btn-row">
                <button type="button" class="btn btn-green btn-sm" data-pay-cust="${c.id}">Receive</button>
                <button type="button" class="btn btn-outline btn-sm" data-view-cust="${c.id}">History</button>
              </div>
            </div>
          </div>`,
                )
                .join('')
        }
      </div>
    `;

    $('#addCustBtn').onclick = () => openPartyModal('customer');
    el.querySelectorAll('[data-pay-cust]').forEach((b) => {
      const cust = customers.find((x) => x.id === Number(b.dataset.payCust));
      b.onclick = () => openPaymentModal('customer', cust);
    });
    el.querySelectorAll('[data-view-cust]').forEach((b) => {
      b.onclick = () => openCustomerDetail(Number(b.dataset.viewCust));
    });
  }

  async function openCustomerDetail(id) {
    const d = await api(`/customers/${id}`);
    openModal(`
      <h2>${esc(d.name)} — Owes ${rs(d.balance)}</h2>
      <p class="text-muted">${esc(d.phone)} ${d.openingBalance > 0 ? `· Old balance: ${rs(d.openingBalance)}` : ''}</p>
      <h3>Payments Received</h3>
      ${
        d.payments.length === 0
          ? '<p class="text-muted">No payments yet.</p>'
          : d.payments
              .map(
                (p) => `
        <div class="list-item ${p.status === 'CANCELLED' ? 'cancelled' : ''}">
          <div><strong>${rs(p.amount)}</strong> (${esc(p.method)}) · ${esc(p.businessDate)}<div class="list-item-meta">${esc(p.notes)}</div></div>
          ${p.status === 'ACTIVE' ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-upay="${p.id}">Cancel</button>` : '<span class="badge badge-red">CANCELLED</span>'}
        </div>`,
              )
              .join('')
      }
      <h3>Credit Sales</h3>
      ${
        d.creditSales.length === 0
          ? '<p class="text-muted">No credit sales.</p>'
          : d.creditSales
              .map(
                (s) => `
        <div class="list-item ${s.status === 'CANCELLED' ? 'cancelled' : ''}">
          <div>Sale #${s.id} · ${esc(s.businessDate)}<div class="list-item-meta">Udhar ${rs(s.creditAmount)} of ${rs(s.totalAmount)}</div></div>
        </div>`,
              )
              .join('')
      }
      <button id="closeModalBtn" type="button" class="btn btn-outline btn-block" style="margin-top:10px;">Close</button>
    `);
    $('#closeModalBtn').onclick = closeModal;
    $('#modalRoot').querySelectorAll('[data-cancel-upay]').forEach((b) => {
      b.onclick = () => {
        const pid = Number(b.dataset.cancelUpay);
        askCancel(`Cancel this Udhar payment?`, async (reason) => {
          await api(`/customers/payments/${pid}/cancel`, { method: 'POST', body: { reason } });
        });
      };
    });
  }

  // ---------- SUPPLIERS ----------
  async function renderSuppliers(el) {
    const suppliers = await api('/suppliers');
    state.suppliers = suppliers;
    const totalOwed = suppliers.reduce((s, x) => s + Math.max(0, x.owed), 0);

    el.innerHTML = `
      <div class="page-title">
        <span>Suppliers — ${rs(totalOwed)}</span>
        <button id="addSupBtn" type="button" class="btn btn-primary btn-sm">+ Add Supplier</button>
      </div>

      <div class="card">
        ${
          suppliers.length === 0
            ? '<div class="empty-state">No suppliers yet. Add a supplier before recording Stock In.</div>'
            : suppliers
                .map(
                  (s) => `
          <div class="list-item">
            <div class="list-item-main">
              <div class="list-item-title">${esc(s.name)}</div>
              <div class="list-item-meta">${esc(s.phone || 'No phone')}${s.address ? ' · ' + esc(s.address) : ''} · Bought ${rs(s.openingBalance + s.totalPurchased)} · Paid ${rs(s.totalPaid)}</div>
            </div>
            <div class="list-item-right">
              <strong class="${s.owed > 0 ? 'text-red' : 'text-green'}" style="font-size:18px;">${rs(s.owed)}</strong>
              <div class="btn-row">
                <button type="button" class="btn btn-primary btn-sm" data-pay-sup="${s.id}">Pay</button>
                <button type="button" class="btn btn-outline btn-sm" data-view-sup="${s.id}">History</button>
              </div>
            </div>
          </div>`,
                )
                .join('')
        }
      </div>
    `;

    $('#addSupBtn').onclick = () => openPartyModal('supplier');
    el.querySelectorAll('[data-pay-sup]').forEach((b) => {
      const sup = suppliers.find((x) => x.id === Number(b.dataset.paySup));
      b.onclick = () => openPaymentModal('supplier', sup);
    });
    el.querySelectorAll('[data-view-sup]').forEach((b) => {
      b.onclick = () => openSupplierDetail(Number(b.dataset.viewSup));
    });
  }

  async function openSupplierDetail(id) {
    const d = await api(`/suppliers/${id}`);
    openModal(`
      <h2>${esc(d.name)} — Owed ${rs(d.owed)}</h2>
      <p class="text-muted">${esc(d.phone)} ${esc(d.address)}</p>
      <h3>Payments Sent</h3>
      ${
        d.payments.length === 0
          ? '<p class="text-muted">No extra payments yet.</p>'
          : d.payments
              .map(
                (p) => `
        <div class="list-item ${p.status === 'CANCELLED' ? 'cancelled' : ''}">
          <div><strong>${rs(p.amount)}</strong> (${esc(p.method)}) · ${esc(p.businessDate)}<div class="list-item-meta">${esc(p.notes)}</div></div>
          ${p.status === 'ACTIVE' ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-spay="${p.id}">Cancel</button>` : '<span class="badge badge-red">CANCELLED</span>'}
        </div>`,
              )
              .join('')
      }
      <h3>Stock In Bills</h3>
      ${
        d.stockIns.length === 0
          ? '<p class="text-muted">No stock in bills yet.</p>'
          : d.stockIns
              .map(
                (si) => `
        <div class="list-item ${si.status === 'CANCELLED' ? 'cancelled' : ''}">
          <div>Bill #${si.id} · ${esc(si.businessDate)}<div class="list-item-meta">Total ${rs(si.totalAmount)} · Paid ${rs(si.paidAmount)} · Unpaid ${rs(si.unpaidAmount)}</div></div>
        </div>`,
              )
              .join('')
      }
      <button id="closeModalBtn" type="button" class="btn btn-outline btn-block" style="margin-top:10px;">Close</button>
    `);
    $('#closeModalBtn').onclick = closeModal;
    $('#modalRoot').querySelectorAll('[data-cancel-spay]').forEach((b) => {
      b.onclick = () => {
        const pid = Number(b.dataset.cancelSpay);
        askCancel(`Cancel this Supplier payment?`, async (reason) => {
          await api(`/suppliers/payments/${pid}/cancel`, { method: 'POST', body: { reason } });
        });
      };
    });
  }

  function openPartyModal(kind) {
    const isSup = kind === 'supplier';
    openModal(`
      <h2>Add ${isSup ? 'Supplier' : 'Customer'}</h2>
      <form id="partyForm">
        <div class="field"><label>Name *</label><input name="name" required /></div>
        <div class="field"><label>Phone</label><input name="phone" type="tel" /></div>
        ${isSup ? '<div class="field"><label>Address</label><input name="address" /></div>' : ''}
        <div class="field"><label>Old Balance ${isSup ? 'You Owe' : 'They Owe'} (Rs)</label><input name="openingBalance" type="number" step="0.01" min="0" value="0" /></div>
        <div class="field"><label>Notes</label><input name="notes" /></div>
        <div class="btn-row">
          <button type="submit" class="btn btn-primary" style="flex:1">Save</button>
          <button type="button" id="closeModalBtn" class="btn btn-outline" style="flex:1">Close</button>
        </div>
      </form>
    `);
    $('#closeModalBtn').onclick = closeModal;
    $('#partyForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        name: fd.get('name').toString().trim(),
        phone: fd.get('phone').toString().trim(),
        openingBalance: Number(fd.get('openingBalance') || 0),
        notes: fd.get('notes').toString().trim(),
      };
      if (isSup) body.address = fd.get('address').toString().trim();
      try {
        await api(isSup ? '/suppliers' : '/customers', { method: 'POST', body });
        closeModal();
        showToast(`${isSup ? 'Supplier' : 'Customer'} added!`, 'ok');
        await renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'err');
      }
    };
  }

  function openPaymentModal(kind, party) {
    const isSup = kind === 'supplier';
    const current = isSup ? party.owed : party.balance;
    openModal(`
      <h2>${isSup ? `Pay ${esc(party.name)}` : `Receive from ${esc(party.name)}`}</h2>
      <p class="text-muted">Current balance: <strong>${rs(current)}</strong></p>
      <form id="payForm">
        <div class="field"><label>Amount (Rs) *</label><input name="amount" type="number" step="0.01" min="0.01" required value="${current > 0 ? current : ''}" /></div>
        <div class="field"><label>Method</label><select name="method"><option value="CASH">Cash</option><option value="ONLINE">Online (eSewa / Fonepay / Bank)</option></select></div>
        <div class="field"><label>Notes</label><input name="notes" /></div>
        <div class="btn-row">
          <button type="submit" class="btn btn-green" style="flex:1">Save Payment</button>
          <button type="button" id="closeModalBtn" class="btn btn-outline" style="flex:1">Close</button>
        </div>
      </form>
    `);
    $('#closeModalBtn').onclick = closeModal;
    $('#payForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/${isSup ? 'suppliers' : 'customers'}/${party.id}/payments`, {
          method: 'POST',
          body: {
            amount: Number(fd.get('amount')),
            method: fd.get('method'),
            notes: fd.get('notes').toString().trim(),
          },
        });
        closeModal();
        showToast('Payment saved!', 'ok');
        await renderCurrentPage();
      } catch (err) {
        showToast(err.message, 'err');
      }
    };
  }

  // ---------- BREAKAGE / EXPIRED ----------
  async function renderLosses(el) {
    await loadCoreLists();
    const losses = await api('/losses');

    el.innerHTML = `
      <div class="page-title"><span>Breakage or Expired (Loss)</span></div>
      <div class="card">
        <h2>Record Loss</h2>
        ${
          state.items.length === 0
            ? '<p class="text-muted">Add items first.</p>'
            : `
        <form id="lossForm">
          <div class="form-row cols-2">
            <div class="field">
              <label>Item</label>
              <select id="lossItem" name="itemId">
                ${state.items.map((i) => `<option value="${i.id}" data-sec="${i.section}" data-unit="${i.unitType}">${esc(i.name)} (${esc(i.stockLabel)})</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Reason</label>
              <select name="reason">
                <option value="BREAKAGE">Breakage</option>
                <option value="EXPIRED">Expired</option>
                <option value="OTHER">Other Loss</option>
              </select>
            </div>
          </div>
          <div class="form-row cols-2">
            <div class="field">
              <label>Unit</label>
              <select id="lossUnit" name="unit"></select>
            </div>
            <div class="field">
              <label>Quantity</label>
              <input name="quantity" type="number" min="1" value="1" required />
            </div>
          </div>
          <div class="field"><input name="notes" placeholder="Notes (optional)" /></div>
          <button type="submit" class="btn btn-red btn-block">Record Loss & Remove Stock</button>
        </form>`
        }
      </div>

      <div class="card">
        <h2>Loss History</h2>
        ${
          losses.length === 0
            ? '<p class="text-muted" style="margin:0;">No losses recorded.</p>'
            : losses
                .map(
                  (l) => `
          <div class="list-item ${l.status === 'CANCELLED' ? 'cancelled' : ''}">
            <div class="list-item-main">
              <div class="list-item-title">${esc(l.item.name)} × ${l.quantity} ${esc(l.unit)} <span class="badge badge-red">${esc(l.reason)}</span></div>
              <div class="list-item-meta">${esc(l.businessDate)} · Loss: <strong>${rs(l.totalLoss)}</strong> ${l.notes ? '· ' + esc(l.notes) : ''}</div>
            </div>
            <div class="list-item-right">
              ${l.status === 'ACTIVE' ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-loss="${l.id}">Cancel</button>` : '<span class="badge badge-gray">CANCELLED</span>'}
            </div>
          </div>`,
                )
                .join('')
        }
      </div>
    `;

    const syncUnits = () => {
      const sel = $('#lossItem');
      const unitSel = $('#lossUnit');
      if (!sel || !unitSel) return;
      const opt = sel.options[sel.selectedIndex];
      if (opt.dataset.sec === 'CIGARETTE') {
        unitSel.innerHTML = '<option value="BOX">Box</option><option value="STICK">Stick</option>';
      } else {
        unitSel.innerHTML = `<option value="${opt.dataset.unit}">${opt.dataset.unit === 'CAN' ? 'Can' : opt.dataset.unit === 'PACK' ? 'Pack' : 'Bottle'}</option>`;
      }
    };
    if ($('#lossItem')) {
      $('#lossItem').onchange = syncUnits;
      syncUnits();
      $('#lossForm').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/losses', {
            method: 'POST',
            body: {
              itemId: Number(fd.get('itemId')),
              reason: fd.get('reason'),
              unit: fd.get('unit'),
              quantity: Number(fd.get('quantity')),
              notes: fd.get('notes').toString().trim(),
            },
          });
          showToast('Loss recorded and stock updated.', 'ok');
          await renderLosses(el);
        } catch (err) {
          showToast(err.message, 'err');
        }
      };
    }

    el.querySelectorAll('[data-cancel-loss]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.cancelLoss);
        askCancel(`Cancel Loss #${id}? Stock will be restored.`, async (reason) => {
          await api(`/losses/${id}/cancel`, { method: 'POST', body: { reason } });
        });
      };
    });
  }

  // ---------- EXPENSES ----------
  async function renderExpenses(el) {
    const expenses = await api('/expenses');
    el.innerHTML = `
      <div class="page-title"><span>Expenses</span></div>
      <div class="card">
        <h2>Add Expense</h2>
        <form id="expForm">
          <div class="form-row cols-3">
            <div class="field">
              <label>Category</label>
              <select name="category">
                <option value="RENT">Rent</option>
                <option value="SALARY">Salary</option>
                <option value="ELECTRICITY">Electricity</option>
                <option value="SHOP_ITEMS">Small Shop Items</option>
                <option value="OTHER">Others</option>
              </select>
            </div>
            <div class="field">
              <label>Amount (Rs)</label>
              <input name="amount" type="number" step="0.01" min="0.01" required />
            </div>
            <div class="field">
              <label>Paid By</label>
              <select name="method">
                <option value="CASH">Cash</option>
                <option value="ONLINE">Online</option>
              </select>
            </div>
          </div>
          <div class="field"><input name="notes" placeholder="Details (optional)" /></div>
          <button type="submit" class="btn btn-primary btn-block">Save Expense</button>
        </form>
      </div>
      <div class="card">
        <h2>Expense History</h2>
        ${
          expenses.length === 0
            ? '<p class="text-muted" style="margin:0;">No expenses recorded.</p>'
            : expenses
                .map(
                  (e) => `
          <div class="list-item ${e.status === 'CANCELLED' ? 'cancelled' : ''}">
            <div class="list-item-main">
              <div class="list-item-title">${esc(e.category.replace('_', ' '))} — ${rs(e.amount)}</div>
              <div class="list-item-meta">${esc(e.businessDate)} · ${esc(e.method)} ${e.notes ? '· ' + esc(e.notes) : ''}</div>
            </div>
            <div class="list-item-right">
              ${e.status === 'ACTIVE' ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-exp="${e.id}">Cancel</button>` : '<span class="badge badge-gray">CANCELLED</span>'}
            </div>
          </div>`,
                )
                .join('')
        }
      </div>
    `;
    $('#expForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/expenses', {
          method: 'POST',
          body: {
            category: fd.get('category'),
            amount: Number(fd.get('amount')),
            method: fd.get('method'),
            notes: fd.get('notes').toString().trim(),
          },
        });
        showToast('Expense saved!', 'ok');
        await renderExpenses(el);
      } catch (err) {
        showToast(err.message, 'err');
      }
    };
    el.querySelectorAll('[data-cancel-exp]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.cancelExp);
        askCancel(`Cancel Expense #${id}?`, async (reason) => {
          await api(`/expenses/${id}/cancel`, { method: 'POST', body: { reason } });
        });
      };
    });
  }

  // ---------- DRAWING ----------
  async function renderDrawings(el) {
    await loadCoreLists();
    const list = await api('/drawings');

    el.innerHTML = `
      <div class="page-title"><span>Owner Drawing</span></div>
      <div class="card">
        <h2>Take Cash or Item for Self</h2>
        <form id="drawForm">
          <div class="field">
            <label>Type</label>
            <select id="drawType" name="type">
              <option value="CASH">Cash</option>
              <option value="ITEM">Item from Stock</option>
            </select>
          </div>
          <div id="drawCashBox" class="field">
            <label>Amount (Rs)</label>
            <input name="amount" type="number" step="0.01" min="0.01" />
          </div>
          <div id="drawItemBox" class="hidden">
            <div class="form-row cols-3">
              <div class="field">
                <label>Item</label>
                <select id="drawItem" name="itemId">
                  ${state.items.map((i) => `<option value="${i.id}" data-sec="${i.section}" data-unit="${i.unitType}">${esc(i.name)} (${esc(i.stockLabel)})</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>Unit</label>
                <select id="drawUnit" name="unit"></select>
              </div>
              <div class="field">
                <label>Quantity</label>
                <input name="quantity" type="number" min="1" value="1" />
              </div>
            </div>
          </div>
          <div class="field"><input name="notes" placeholder="Notes (optional)" /></div>
          <button type="submit" class="btn btn-primary btn-block">Save Drawing</button>
        </form>
      </div>

      <div class="card">
        <h2>Drawing History</h2>
        ${
          list.length === 0
            ? '<p class="text-muted" style="margin:0;">No drawings yet.</p>'
            : list
                .map(
                  (d) => `
          <div class="list-item ${d.status === 'CANCELLED' ? 'cancelled' : ''}">
            <div class="list-item-main">
              <div class="list-item-title">${d.type === 'CASH' ? `Cash Drawing — ${rs(d.amount)}` : `${esc(d.item?.name || 'Item')} × ${d.quantity} ${esc(d.unit)} (cost ${rs(d.amount)})`}</div>
              <div class="list-item-meta">${esc(d.businessDate)} ${d.notes ? '· ' + esc(d.notes) : ''}</div>
            </div>
            <div class="list-item-right">
              ${d.status === 'ACTIVE' ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-draw="${d.id}">Cancel</button>` : '<span class="badge badge-gray">CANCELLED</span>'}
            </div>
          </div>`,
                )
                .join('')
        }
      </div>
    `;

    const syncDrawUnits = () => {
      const sel = $('#drawItem');
      const unitSel = $('#drawUnit');
      if (!sel || !unitSel || !sel.options.length) return;
      const opt = sel.options[sel.selectedIndex];
      if (opt.dataset.sec === 'CIGARETTE') {
        unitSel.innerHTML = '<option value="BOX">Box</option><option value="STICK">Stick</option>';
      } else {
        unitSel.innerHTML = `<option value="${opt.dataset.unit}">${opt.dataset.unit === 'CAN' ? 'Can' : opt.dataset.unit === 'PACK' ? 'Pack' : 'Bottle'}</option>`;
      }
    };
    $('#drawType').onchange = () => {
      const isItem = $('#drawType').value === 'ITEM';
      $('#drawCashBox').classList.toggle('hidden', isItem);
      $('#drawItemBox').classList.toggle('hidden', !isItem);
      if (isItem) syncDrawUnits();
    };
    if ($('#drawItem')) $('#drawItem').onchange = syncDrawUnits;

    $('#drawForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const type = fd.get('type');
      const body = { type, notes: fd.get('notes').toString().trim() };
      if (type === 'CASH') {
        body.amount = Number(fd.get('amount'));
      } else {
        body.itemId = Number(fd.get('itemId'));
        body.unit = fd.get('unit');
        body.quantity = Number(fd.get('quantity'));
      }
      try {
        await api('/drawings', { method: 'POST', body });
        showToast('Drawing saved!', 'ok');
        await renderDrawings(el);
      } catch (err) {
        showToast(err.message, 'err');
      }
    };

    el.querySelectorAll('[data-cancel-draw]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.cancelDraw);
        askCancel(`Cancel Drawing #${id}?`, async (reason) => {
          await api(`/drawings/${id}/cancel`, { method: 'POST', body: { reason } });
        });
      };
    });
  }

  // ---------- DAILY CASH ----------
  async function renderDailyCash(el) {
    const query = state.selectedDate ? `?date=${encodeURIComponent(state.selectedDate)}` : '';
    const [d, history] = await Promise.all([
      api(`/daily-cash${query}`),
      api('/daily-cash/history'),
    ]);

    const diffBanner =
      d.shortOrExtra === null
        ? '<div class="alert alert-blue">Enter Closing Cash at the end of the day to see Short or Extra.</div>'
        : d.shortOrExtra === 0
          ? '<div class="alert alert-green">Cash is EXACT! No short or extra.</div>'
          : d.shortOrExtra < 0
            ? `<div class="alert alert-red">Cash is SHORT by ${rs(Math.abs(d.shortOrExtra))}.</div>`
            : `<div class="alert alert-amber">Cash is EXTRA by ${rs(d.shortOrExtra)}.</div>`;

    el.innerHTML = `
      <div class="page-title">
        <span>Daily Cash — ${esc(d.businessDate)}</span>
        <input id="dcDateInput" type="date" value="${esc(d.businessDate)}" style="min-height:40px;padding:6px 10px;border-radius:8px;border:1.5px solid var(--border);font-size:15px;" />
      </div>

      ${diffBanner}

      <div class="grid grid-2" style="margin-bottom:14px;">
        <div class="card" style="margin:0;">
          <h2>Opening Cash</h2>
          <form id="openingForm">
            <div class="field"><input id="openingInput" type="number" step="0.01" min="0" value="${d.openingCash}" required /></div>
            <button type="submit" class="btn btn-primary btn-block">Save Opening Cash</button>
          </form>
        </div>
        <div class="card" style="margin:0;">
          <h2>Closing Cash (Counted)</h2>
          <form id="closingForm">
            <div class="field"><input id="closingInput" type="number" step="0.01" min="0" value="${d.closingCash ?? ''}" placeholder="Count cash drawer" required /></div>
            <button type="submit" class="btn btn-green btn-block">Save Closing Cash</button>
          </form>
        </div>
      </div>

      <div class="card">
        <h2>Cash Calculation Breakdown</h2>
        <div class="table-scroll">
          <table>
            <tbody>
              <tr><td>Opening Cash</td><td style="text-align:right;font-weight:700;">+ ${rs(d.openingCash)}</td></tr>
              <tr><td>Cash Sales</td><td style="text-align:right;color:var(--green);font-weight:700;">+ ${rs(d.cashSales)}</td></tr>
              <tr><td>Udhar Cash Received</td><td style="text-align:right;color:var(--green);font-weight:700;">+ ${rs(d.udharCashReceived)}</td></tr>
              <tr><td>Stock In Paid (Cash)</td><td style="text-align:right;color:var(--red);font-weight:700;">− ${rs(d.stockInCashPaid)}</td></tr>
              <tr><td>Supplier Paid (Cash)</td><td style="text-align:right;color:var(--red);font-weight:700;">− ${rs(d.supplierCashPaid)}</td></tr>
              <tr><td>Expenses (Cash)</td><td style="text-align:right;color:var(--red);font-weight:700;">− ${rs(d.expensesCash)}</td></tr>
              <tr><td>Owner Drawing (Cash)</td><td style="text-align:right;color:var(--red);font-weight:700;">− ${rs(d.drawingsCash)}</td></tr>
              <tr style="background:var(--surface-alt);font-size:16px;">
                <td><strong>Expected Cash in Drawer</strong></td>
                <td style="text-align:right;"><strong>${rs(d.expectedCash)}</strong></td>
              </tr>
              <tr><td>Actual Closing Cash</td><td style="text-align:right;font-weight:700;">${d.closingCash !== null ? rs(d.closingCash) : '—'}</td></tr>
              <tr><td>Online Sales (not in drawer)</td><td style="text-align:right;">${rs(d.onlineSales)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      ${
        history.length > 0
          ? `<div class="card">
              <h2>Past Days</h2>
              <div class="table-scroll">
                <table>
                  <thead><tr><th>Date</th><th>Opening</th><th>Expected</th><th>Closing</th><th>Short/Extra</th></tr></thead>
                  <tbody>
                    ${history
                      .map(
                        (h) => `<tr>
                          <td>${esc(h.businessDate)}</td>
                          <td>${rs(h.openingCash)}</td>
                          <td>${rs(h.expectedCash)}</td>
                          <td>${h.closingCash !== null ? rs(h.closingCash) : '—'}</td>
                          <td class="${h.shortOrExtra === null ? '' : h.shortOrExtra < 0 ? 'text-red' : h.shortOrExtra > 0 ? 'text-amber' : 'text-green'}" style="font-weight:700;">${h.shortOrExtra === null ? 'Open' : rs(h.shortOrExtra)}</td>
                        </tr>`,
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>`
          : ''
      }
    `;

    $('#dcDateInput').onchange = () => {
      state.selectedDate = $('#dcDateInput').value;
      renderDailyCash(el);
    };
    $('#openingForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/daily-cash/opening', {
          method: 'POST',
          body: { businessDate: d.businessDate, openingCash: Number($('#openingInput').value) },
        });
        showToast('Opening cash saved!', 'ok');
        await renderDailyCash(el);
      } catch (err) {
        showToast(err.message, 'err');
      }
    };
    $('#closingForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/daily-cash/closing', {
          method: 'POST',
          body: { businessDate: d.businessDate, closingCash: Number($('#closingInput').value) },
        });
        showToast('Closing cash saved!', 'ok');
        await renderDailyCash(el);
      } catch (err) {
        showToast(err.message, 'err');
      }
    };
  }

  // ---------- SETTINGS & BACKUP ----------
  async function renderSettings(el) {
    el.innerHTML = `
      <div class="page-title"><span>Settings & Backup</span></div>

      <div class="card">
        <h2>Backup Data</h2>
        <p class="text-muted">Download a full JSON copy of your shop data anytime. For automatic daily database backups, run <code>scripts/backup.sh</code> with cron (see README).</p>
        <a href="/api/backup/export" class="btn btn-green btn-block" download>Download Backup Now</a>
      </div>

      <div class="card">
        <h2>Add to Home Screen</h2>
        <p class="text-muted" style="margin:0;">
          <strong>Android (Chrome / Samsung Internet):</strong> Tap menu (⋮) → "Add to Home screen" or "Install app".<br/>
          <strong>iPhone (Safari):</strong> Tap Share (↑) → "Add to Home Screen".
        </p>
      </div>

      <div class="card">
        <h2>Change Password</h2>
        <p class="text-muted">Logged in as <strong>${esc(state.user?.username || '')}</strong>. Changing your password creates a new recovery key and signs out other devices.</p>
        <form id="pwForm">
          <div class="field"><label>Current Password</label><input name="currentPassword" type="password" required /></div>
          <div class="field"><label>New Password (min 6 chars)</label><input name="newPassword" type="password" minlength="6" required /></div>
          <button type="submit" class="btn btn-primary btn-block">Change Password</button>
        </form>
        <div id="newKeyResult" class="recovery-box hidden" style="margin-top:12px;">
          <strong>Save Your New Recovery Key!</strong>
          <div id="newKeyValue" class="recovery-key"></div>
        </div>
      </div>

      <div class="card">
        <button id="logoutBtn" type="button" class="btn btn-red btn-block">Log Out</button>
      </div>
    `;

    $('#pwForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api('/auth/change-password', {
          method: 'POST',
          body: {
            currentPassword: fd.get('currentPassword'),
            newPassword: fd.get('newPassword'),
          },
        });
        e.target.reset();
        $('#newKeyValue').textContent = res.recoveryKey;
        $('#newKeyResult').classList.remove('hidden');
        showToast('Password changed! Write down the new recovery key.', 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      }
    };

    $('#logoutBtn').onclick = async () => {
      try {
        await api('/auth/logout', { method: 'POST' });
      } finally {
        state.user = null;
        showAuthScreen(true);
      }
    };
  }

  // ---------- Boot ----------
  async function boot() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    try {
      const status = await api('/auth/status');
      state.setupDone = status.setupDone;
      if (status.loggedIn && status.user) {
        state.user = status.user;
        showAppScreen();
      } else {
        showAuthScreen(status.setupDone);
      }
    } catch (err) {
      showAuthScreen(true);
      showAuthError('Cannot reach server: ' + err.message);
    }
  }

  boot();
})();
