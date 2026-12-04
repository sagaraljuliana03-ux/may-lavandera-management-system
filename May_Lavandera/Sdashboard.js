/* ============================================================
   SUPER ADMIN DASHBOARD
   Sales, payments, staff, top customers, shop settings.
   (The attendant's counter dashboard is Adashboard.html.)
   ============================================================ */

const peso  = n => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const peso0 = n => '₱' + Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 0 });
const esc = escapeHtml;

let rangeDays = 7;          // 0 = all time

function ymd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseDt(v) {
    if (!v) return null;
    const d = new Date(String(v).replace(' ', 'T'));
    return isNaN(d) ? null : d;
}
function rangeLabel() { return rangeDays === 0 ? 'all time' : `last ${rangeDays} days`; }
function rangeFrom() {
    if (rangeDays === 0) return '2000-01-01';
    const d = new Date();
    d.setDate(d.getDate() - (rangeDays - 1));
    return ymd(d);
}
const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
const setHtml = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
const empty = msg => `<div class="dash-empty">${msg}</div>`;

/* ---------- sales chart ---------- */
function renderChart(r) {
    const series = r.series || [];
    const unit = r.series_unit === 'month' ? 'Monthly' : 'Daily';
    set('chart-title', `${unit} sales · ${rangeLabel()}`);

    if (!series.length || !series.some(x => x.amount > 0)) {
        setHtml('sales-chart', empty('No sales in this period.'));
        return;
    }
    const max = Math.max(...series.map(x => x.amount), 1);
    const showValues = series.length <= 10;
    const AREA = 170;
    const bars = series.map(d => {
        const h = Math.max((d.amount / max) * AREA, d.amount > 0 ? 6 : 2);
        return `
            <div style="flex:1;min-width:${showValues ? 44 : 14}px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:6px;"
                 title="${esc(d.title)}: ${esc(peso(d.amount))} · ${d.orders} order${d.orders === 1 ? '' : 's'}">
                ${showValues ? `<span style="font-size:10px;font-weight:700;color:#8b93a7;white-space:nowrap;">${d.amount ? esc(peso0(d.amount)) : '0'}</span>` : ''}
                <div style="width:100%;height:${h}px;background:${d.amount > 0 ? 'linear-gradient(180deg,#14b8c4,#3b4785)' : '#ebe6db'};border-radius:8px 8px 0 0;"></div>
                <span style="font-size:${showValues ? 12 : 10}px;font-weight:700;color:#55607a;">${esc(d.label)}</span>
            </div>`;
    }).join('');
    setHtml('sales-chart', `
        <div style="display:flex;align-items:flex-end;gap:${showValues ? 12 : 5}px;height:${AREA + 46}px;min-width:${series.length * (showValues ? 56 : 18)}px;">${bars}</div>`);
}

/* ---------- payment mix + cashiers ---------- */
function renderPayments(t) {
    const by = t.by_method || {};
    const total = Number(t.total || 0);
    const rows = [['Cash', 'fa-money-bill-wave'], ['GCash', 'fa-mobile-screen'], ['Card', 'fa-credit-card']];

    if (!total) {
        setHtml('pay-mix', empty('No payments in this period.'));
    } else {
        setHtml('pay-mix', rows.map(([k, icon]) => {
            const v = Number(by[k] || 0);
            const pct = total ? Math.round((v / total) * 100) : 0;
            return `
                <div class="bar-row">
                    <div class="bar-top"><span><i class="fas ${icon}" style="color:#0e9aa7;width:20px;"></i> ${k}</span><span>${esc(peso(v))} · ${pct}%</span></div>
                    <div class="bar-track"><div class="bar-fill" style="width:${pct}%;"></div></div>
                </div>`;
        }).join('') + `<div class="row-sub" style="margin-top:6px;">${t.count} payment${t.count === 1 ? '' : 's'} · ${esc(peso(total))}</div>`);
    }

    // collected by each staff member
    const per = {};
    (t.transactions || []).forEach(x => {
        const name = x.cashier_name || 'Unknown';
        per[name] = per[name] || { amount: 0, count: 0 };
        per[name].amount += Number(x.amount || 0);
        per[name].count += 1;
    });
    const list = Object.entries(per).sort((a, b) => b[1].amount - a[1].amount);
    setHtml('cashier-list', list.length ? list.map(([name, v]) => `
        <div class="row-x">
            <div class="row-body"><div class="row-title">${esc(name)}</div><div class="row-sub">${v.count} payment${v.count === 1 ? '' : 's'}</div></div>
            <div class="row-amt">${esc(peso(v.amount))}</div>
        </div>`).join('') : empty('No payments in this period.'));
}

/* ---------- staff ---------- */
function renderStaff(staff) {
    if (!staff.length) { setHtml('staff-list', empty('No staff accounts.')); return; }
    const active = staff.filter(s => Number(s.is_active)).length;
    setHtml('staff-list', `<div class="row-sub" style="margin:-4px 0 6px;">${active} active of ${staff.length} account${staff.length === 1 ? '' : 's'}</div>` +
        staff.map(s => `
        <div class="row-x">
            <div class="row-body"><div class="row-title">${esc(s.name)}</div><div class="row-sub">${esc(s.username)} · ${esc(s.email)}</div></div>
            ${Number(s.is_super) ? '<span class="pill-x dark">Super admin</span>' : '<span class="pill-x blue">Attendant</span>'}
            ${Number(s.is_active) ? '<span class="pill-x green">Active</span>' : '<span class="pill-x red">Off</span>'}
        </div>`).join(''));
}

/* ---------- top customers ---------- */
function renderTopCustomers(orders) {
    const from = rangeFrom();
    const per = {};
    orders.forEach(o => {
        const d = parseDt(o.receivedAt || o.received_at);
        if (!d || ymd(d) < from) return;
        const key = o.customer_id || o.customer_name;
        per[key] = per[key] || { name: o.customer_name || 'Customer', amount: 0, count: 0 };
        per[key].amount += Number(o.amount || 0);
        per[key].count += 1;
    });
    const top = Object.values(per).sort((a, b) => b.amount - a.amount).slice(0, 5);
    setHtml('top-customers', top.length ? top.map((c, i) => `
        <div class="row-x">
            <div style="width:26px;height:26px;border-radius:50%;background:#e0fafc;color:#0e9aa7;font-weight:800;font-size:12px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">${i + 1}</div>
            <div class="row-body"><div class="row-title">${esc(c.name)}</div><div class="row-sub">${c.count} order${c.count === 1 ? '' : 's'}</div></div>
            <div class="row-amt">${esc(peso(c.amount))}</div>
        </div>`).join('') : empty('No orders in this period.'));
}

/* ---------- shop settings ---------- */
function renderSettings(price, openLost, unpaidReady) {
    const last = (price.history || [])[0];
    setHtml('shop-settings', `
        <div class="setting-line"><span>Price per kilo</span><strong>${esc(peso(price.price_per_kg))}</strong></div>
        <div class="setting-line"><span>Last price change</span><strong>${last ? esc(formatTime(last.changed_at)) + ' · ' + esc(last.changed_by || '—') : 'Never'}</strong></div>
        <div class="setting-line"><span>Open lost-item cases</span><strong>${openLost}</strong></div>
        <div class="setting-line"><span>Ready orders unpaid</span><strong>${unpaidReady.count ? unpaidReady.count + ' · ' + esc(peso(unpaidReady.amount)) : 'None'}</strong></div>`);
}

/* ---------- load everything ---------- */
async function safe(promise, fallback) {
    try { return await promise; } catch (_) { return fallback; }
}

async function refreshAdmin() {
    const today = ymd(new Date());
    const [report, pay, staff, customers, orders, price, lost] = await Promise.all([
        safe(api('order_report', { query: `days=${rangeDays}` }), null),
        safe(api('pos_transactions', { query: `from=${rangeFrom()}&to=${today}` }), { transactions: [], count: 0, total: 0, by_method: {} }),
        safe(api('admin_attendant_list'), []),
        safe(api('customer_list'), []),
        safe(api('order_list'), []),
        safe(api('price_get'), { price_per_kg: 0, history: [] }),
        safe(api('lost_list'), []),
    ]);

    if (report) {
        set('k-sales', peso(report.net_sales));
        set('k-sales-sub', `${report.orders} order${report.orders === 1 ? '' : 's'} · ${Number(report.total_kg || 0).toLocaleString('en-PH', { maximumFractionDigits: 1 })} kg · ${rangeLabel()}`);
        set('k-unclaimed', peso(report.unclaimed_sales));
        renderChart(report);
    } else {
        showToast('Could not load the sales report.', 'error');
    }

    set('k-collected', peso(pay.total));
    set('k-collected-sub', `${pay.count} payment${pay.count === 1 ? '' : 's'} · ${rangeLabel()}`);
    renderPayments(pay);

    const from = rangeFrom();
    const newCustomers = customers.filter(c => { const d = parseDt(c.created_at); return d && ymd(d) >= from; }).length;
    set('k-customers', customers.length);
    set('k-customers-sub', rangeDays === 0 ? 'Registered in total' : `+${newCustomers} new · ${rangeLabel()}`);

    renderStaff(staff);
    renderTopCustomers(Array.isArray(orders) ? orders : []);

    const unpaid = (Array.isArray(orders) ? orders : []).filter(o => o.status === 'Ready' && !o.is_paid);
    renderSettings(price, (lost || []).filter(c => c.status === 'Investigating').length,
        { count: unpaid.length, amount: unpaid.reduce((s, o) => s + Math.max(0, Number(o.amount || 0) - Number(o.paid_amount || 0)), 0) });
}

document.addEventListener('DOMContentLoaded', async () => {
    const me = await requireRole('attendant');
    if (!me) return;
    if (!Number(me.is_super)) { window.location.replace('Adashboard.html'); return; }

    // the super admin is greeted by the full name ("Super Admin"), not just the first word
    set('dash-greeting', `Hello, ${me.name || 'Super Admin'}`);

    document.getElementById('range-tabs').addEventListener('click', e => {
        const b = e.target.closest('button[data-days]');
        if (!b) return;
        rangeDays = parseInt(b.dataset.days, 10);
        document.querySelectorAll('#range-tabs button').forEach(x => x.classList.toggle('active', x === b));
        refreshAdmin();
    });

    await refreshAdmin();
    setInterval(() => { if (!document.hidden) refreshAdmin(); }, 30000);
});