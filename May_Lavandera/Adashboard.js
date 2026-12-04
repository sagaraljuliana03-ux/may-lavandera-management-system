/* ============================================================
   ATTENDANT DASHBOARD
   - stat cards, today's snapshot, what needs attention, recent orders
   ============================================================ */

const peso = n => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const peso0 = n => '₱' + Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 0 });

/* server times look like "2026-12-02 10:00:00" (Safari needs the T) */
function parseDt(v) {
    if (!v) return null;
    const d = new Date(String(v).replace(' ', 'T'));
    return isNaN(d) ? null : d;
}
function localDay(d) {
    return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
}
function agoText(d) {
    if (!d) return '';
    const mins = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} hr${hrs === 1 ? '' : 's'} ago`;
    const days = Math.floor(hrs / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
}

/* open an order on the Update Status page (or History if it is already claimed) */
function openOrder(id, status) {
    if (status === 'Claimed') { window.location.href = 'Sorder.html'; return; }
    try { sessionStorage.setItem('ml_selected_order', id); } catch (_) {}
    window.location.href = 'Ustatus.html';
}

/* ---------- stat cards ---------- */
async function loadStats() {
    const s = await api('order_stats');
    document.getElementById('stat-received').textContent = s.Received ?? 0;
    document.getElementById('stat-active').textContent   = (s.Washing ?? 0) + (s.Drying ?? 0);
    document.getElementById('stat-ready').textContent    = s.Ready ?? 0;
    document.getElementById('stat-claimed').textContent  = s.Claimed ?? 0;
}

/* ---------- today ---------- */
async function loadToday(orders) {
    const today = localDay(new Date());
    const received = orders.filter(o => localDay(parseDt(o.receivedAt || o.received_at)) === today).length;
    const claimed  = orders.filter(o => o.status === 'Claimed' && localDay(parseDt(o.claimedAt || o.claimed_at)) === today).length;
    document.getElementById('today-received').textContent = received;
    document.getElementById('today-claimed').textContent  = claimed;

    try {
        const d = await api('pos_transactions', { query: `from=${today}&to=${today}` });
        const m = d.by_method || {};
        document.getElementById('today-collected').textContent = peso(d.total);
        document.getElementById('today-payments').textContent  = d.count ?? 0;
        document.getElementById('today-methods').textContent =
            `Cash ${peso0(m.Cash)} · GCash ${peso0(m.GCash)} · Card ${peso0(m.Card)}`;
    } catch (_) { /* keep the previous numbers */ }
}

/* ---------- needs attention ---------- */
async function loadAttention(orders) {
    const wrap = document.getElementById('attention-list');
    const countEl = document.getElementById('attention-count');
    const rows = [];

    // new lost-item reports nobody has opened yet
    try {
        const lost = await api('lost_list');
        const fresh = (lost || []).filter(c => Number(c.is_seen) === 0).length;
        if (fresh) {
            rows.push({ weight: 0, html: `
                <div class="dash-row" onclick="window.location.href='LostItems.html'">
                    <div class="dash-ico alert"><i class="fas fa-box-open"></i></div>
                    <div class="dash-row-body">
                        <div class="dash-row-title">${fresh} new lost-item report${fresh === 1 ? '' : 's'}</div>
                        <div class="dash-row-sub">A customer is waiting for an answer</div>
                    </div>
                    <span class="dpill unpaid">Review</span>
                </div>` });
        }
    } catch (_) { /* ignore */ }

    // customer messages nobody has read yet
    try {
        const m = await api('msg_unseen');
        const n = Number(m.count) || 0;
        if (n) {
            rows.push({ weight: 0, html: `
                <div class="dash-row" onclick="window.location.href='Messages.html'">
                    <div class="dash-ico alert"><i class="fas fa-comments"></i></div>
                    <div class="dash-row-body">
                        <div class="dash-row-title">${n} unread customer message${n === 1 ? '' : 's'}</div>
                        <div class="dash-row-sub">A customer is waiting for a reply</div>
                    </div>
                    <span class="dpill unpaid">Reply</span>
                </div>` });
        }
    } catch (_) { /* ignore */ }

    // ready orders still waiting at the shop, longest wait first
    const ready = orders.filter(o => o.status === 'Ready')
        .sort((a, b) => (parseDt(a.readyAt || a.ready_at) || 0) - (parseDt(b.readyAt || b.ready_at) || 0));
    ready.slice(0, 5).forEach(o => {
        const since = parseDt(o.readyAt || o.ready_at);
        const days = since ? (Date.now() - since.getTime()) / 86400000 : 0;
        rows.push({ weight: 1, html: `
            <div class="dash-row" onclick="openOrder('${escapeHtml(o.id)}','Ready')">
                <div class="dash-ico ${days >= 2 ? 'warn' : 'ok'}"><i class="fas fa-box"></i></div>
                <div class="dash-row-body">
                    <div class="dash-row-title">${escapeHtml(o.id)} · ${escapeHtml(o.customer_name || '')}</div>
                    <div class="dash-row-sub">Ready ${escapeHtml(agoText(since) || '')} · ${escapeHtml(peso(o.amount))}</div>
                </div>
                <span class="dpill ${o.is_paid ? 'paid' : 'unpaid'}">${o.is_paid ? 'Paid' : 'Unpaid'}</span>
            </div>` });
    });
    const extra = ready.length - 5;
    if (extra > 0) {
        rows.push({ weight: 2, html: `
            <div class="dash-row" onclick="window.location.href='Ustatus.html'">
                <div class="dash-row-body"><div class="dash-row-sub" style="margin:0;">+ ${extra} more waiting for pickup</div></div>
                <span class="dash-link">View all <i class="fas fa-arrow-right"></i></span>
            </div>` });
    }

    const total = (rows.length ? rows.filter(r => r.weight < 2).length : 0);
    countEl.textContent = total || '';
    wrap.innerHTML = rows.length
        ? rows.sort((a, b) => a.weight - b.weight).map(r => r.html).join('')
        : `<div class="dash-empty"><i class="fas fa-circle-check" style="font-size:26px;color:#1f7a4c;display:block;margin-bottom:8px;"></i>All caught up. Nothing is waiting.</div>`;
}

/* ---------- recent orders ---------- */
function loadRecent(orders) {
    const wrap = document.getElementById('recent-list');
    const latest = [...orders]
        .sort((a, b) => (parseDt(b.receivedAt || b.received_at) || 0) - (parseDt(a.receivedAt || a.received_at) || 0))
        .slice(0, 6);

    wrap.innerHTML = latest.length ? latest.map(o => `
        <div class="dash-row" onclick="openOrder('${escapeHtml(o.id)}','${escapeHtml(o.status)}')">
            <div class="dash-row-body">
                <div class="dash-row-title">${escapeHtml(o.id)} · ${escapeHtml(o.customer_name || '')}</div>
                <div class="dash-row-sub">${escapeHtml(o.service)} · ${escapeHtml(o.weight_kg)}kg · ${escapeHtml(agoText(parseDt(o.receivedAt || o.received_at)))}</div>
            </div>
            <span class="dpill ${escapeHtml(o.status)}">${escapeHtml(o.status)}</span>
        </div>`).join('')
        : '<div class="dash-empty">No orders yet. Record the first one.</div>';
}

/* ---------- everything ---------- */
async function refreshDashboard() {
    try { await loadStats(); } catch (err) { showToast('Could not load stats: ' + err.message, 'error'); }

    let orders = [];
    try {
        const data = await api('order_list');
        orders = Array.isArray(data) ? data : [];
    } catch (err) {
        document.getElementById('attention-list').innerHTML = `<div class="dash-empty" style="color:#b83232;">Could not load orders: ${escapeHtml(err.message)}</div>`;
        document.getElementById('recent-list').innerHTML = '';
        return;
    }
    loadRecent(orders);
    await Promise.all([loadToday(orders), loadAttention(orders)]);
}

document.addEventListener('DOMContentLoaded', async () => {
    const me = await requireRole('attendant');
    if (!me) return;

    // the super admin has their own overview (open ?view=floor to see this counter view)
    if (Number(me.is_super) && !new URLSearchParams(location.search).get('view')) {
        window.location.replace('Sdashboard.html');
        return;
    }

    const first = Number(me.is_super) ? (me.name || 'Super Admin') : ((me.name || '').split(' ')[0] || 'there');
    const greetEl = document.getElementById('dash-greeting');
    if (greetEl) greetEl.textContent = `Welcome back, ${first}`;

    await refreshDashboard();
    setInterval(() => { if (!document.hidden) refreshDashboard(); }, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDashboard(); });
});