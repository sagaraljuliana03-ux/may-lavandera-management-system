/* ============================================================
   CUSTOMER ORDER HISTORY
   ============================================================ */

async function loadHistory() {
    const wrap = document.getElementById('history-list');
    if (!wrap) return;

    let list = [];
    try {
        list = await api('order_list');
    } catch (err) {
        wrap.innerHTML = `<div class="activity-item"><div class="activity-body"><div class="activity-title" style="color:#b83232;">Could not load your orders: ${escapeHtml(err.message)}</div></div></div>`;
        return;
    }

    if (!list.length) {
        wrap.innerHTML = `<div class="activity-item"><div class="activity-body"><div class="activity-title">No orders yet.</div><div class="activity-time">Your laundry orders will appear here.</div></div></div>`;
        return;
    }

    wrap.innerHTML = list.map(o => {
        const cls = o.status === 'Claimed' ? 'done' : o.status === 'Ready' ? 'info' : 'active';
        const icon = o.status === 'Claimed' ? 'fa-check' : o.status === 'Ready' ? 'fa-box-open' : 'fa-soap';
        return `
            <div class="activity-item">
                <div class="activity-icon ${cls}"><i class="fas ${icon}"></i></div>
                <div class="activity-body">
                    <div class="activity-title"><strong>${escapeHtml(o.id)}</strong> — ${escapeHtml(o.service)}</div>
                    <div class="activity-time">${formatDate(o.receivedAt || o.received_at)} · ${o.weight_kg}kg · ${o.items} items · ${escapeHtml(o.status)}</div>
                </div>
                <div class="activity-amount">₱${Number(o.amount ?? o.weight_kg * 80).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                <a href="Clost.html?order=${encodeURIComponent(o.id)}"
                   style="margin-left:14px;color:#b83232;font-size:12px;font-weight:700;text-decoration:none;white-space:nowrap;">
                    <i class="fas fa-box-open"></i> Missing an item?
                </a>
            </div>`;
    }).join('');
}

document.addEventListener('DOMContentLoaded', async () => {
    const me = await requireRole('customer');
    if (!me) return;
    const nameEl = document.getElementById('profile-name');
    const avEl = document.getElementById('profile-avatar');
    if (nameEl) nameEl.textContent = (me.name || '').split(' ')[0] || 'You';
    if (avEl) avEl.textContent = (me.name || '?').split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
    await loadHistory();
});