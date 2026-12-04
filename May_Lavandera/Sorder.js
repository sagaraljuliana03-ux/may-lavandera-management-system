/* ============================================================
   HISTORY (attendant): all claimed orders
   ============================================================ */

let historyOrders = [];

async function loadHistory() {
    try {
        const data = await api('order_list');
        historyOrders = (Array.isArray(data) ? data : [])
            .filter(o => o.status === 'Claimed')
            .sort((a, b) => new Date(b.claimedAt || b.claimed_at || 0) - new Date(a.claimedAt || a.claimed_at || 0));
        renderHistory();
    } catch (err) {
        historyOrders = [];
        const tbody = document.getElementById('history-table-body');
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#b83232;padding:40px;">Could not load history: ${escapeHtml(err.message)}</td></tr>`;
        }
    }
}

function renderHistory() {
    const tbody = document.getElementById('history-table-body');
    const countEl = document.getElementById('history-count');
    if (!tbody) return;

    const q = (document.getElementById('order-search-input')?.value || '').trim().toLowerCase();
    const filtered = !q ? historyOrders : historyOrders.filter(o =>
        String(o.id ?? '').toLowerCase().includes(q) ||
        String(o.customer_name ?? '').toLowerCase().includes(q) ||
        String(o.customer_phone ?? '').toLowerCase().includes(q) ||
        String(o.service ?? '').toLowerCase().includes(q)
    );

    if (countEl) {
        countEl.textContent = `${filtered.length} claimed order${filtered.length === 1 ? '' : 's'}`
            + (q ? ` matching "${document.getElementById('order-search-input').value.trim()}"` : '');
    }

    if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#55607a;padding:40px;">${q ? 'No claimed orders match your search.' : 'No claimed orders yet.'}</td></tr>`;
        return;
    }

    tbody.innerHTML = filtered.map(o => `
        <tr>
            <td>${escapeHtml(o.id)}</td>
            <td>${escapeHtml(o.customer_name)}</td>
            <td>${escapeHtml(o.service)}</td>
            <td>${escapeHtml(o.weight_kg)} kg · ${escapeHtml(o.items)} items</td>
            <td><span class="badge claimed">Claimed</span></td>
            <td>${escapeHtml(formatTime(o.claimedAt || o.claimed_at) || '—')}</td>
        </tr>`).join('');
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('attendant')) return;

    document.getElementById('order-search-input')?.addEventListener('input', renderHistory);
    document.getElementById('history-search-btn')?.addEventListener('click', renderHistory);

    await loadHistory();

    // Pick up new claims without a manual reload
    setInterval(() => { if (!document.hidden) loadHistory(); }, 15000);
});