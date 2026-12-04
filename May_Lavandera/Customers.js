/* ============================================================
   REGISTERED CUSTOMERS (attendant)
   ============================================================ */

let customers = [];
let orders = [];

const esc = escapeHtml;
const peso = n => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function statsFor(c) {
    const mine = orders.filter(o => String(o.customer_id) === String(c.id));
    return { count: mine.length, spent: mine.reduce((s, o) => s + Number(o.amount || 0), 0) };
}

function render() {
    const tbody = document.getElementById('c-body');
    const q = (document.getElementById('c-search').value || '').trim().toLowerCase();

    const filtered = !q ? customers : customers.filter(c =>
        String(c.name ?? '').toLowerCase().includes(q) ||
        String(c.email ?? '').toLowerCase().includes(q) ||
        String(c.username ?? '').toLowerCase().includes(q) ||
        String(c.phone ?? '').toLowerCase().includes(q)
    );

    document.getElementById('c-count').textContent =
        `${filtered.length} customer${filtered.length === 1 ? '' : 's'}` + (q ? ' found' : '');

    if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:#55607a;padding:40px;">${q ? 'No customers match your search.' : 'No customers registered yet.'}</td></tr>`;
        return;
    }

    tbody.innerHTML = filtered.map(c => {
        const st = statsFor(c);
        return `
            <tr>
                <td><strong>${esc(c.name)}</strong><div class="muted" style="font-size:12px;">@${esc(c.username || '')}</div></td>
                <td>${esc(c.email || '—')}</td>
                <td>${esc(c.phone || '—')}</td>
                <td style="white-space:normal;min-width:160px;">${esc(c.address || '—')}</td>
                <td>${Number(c.is_walk_in) ? '<span class="pill amber">Walk-in</span>' : '<span class="pill blue">Online</span>'}</td>
                <td>${st.count}</td>
                <td>${esc(peso(st.spent))}</td>
                <td>${esc(formatDate(c.created_at))}</td>
               <td><a class="btn-sm" style="text-decoration:none;" href="POS.html?customer=${encodeURIComponent(c.email || '')}"><i class="fas fa-cash-register"></i> New sale</a></td>
            </tr>`;
    }).join('');
}

function renderStats() {
    const walk = customers.filter(c => Number(c.is_walk_in)).length;
    document.getElementById('c-total').textContent  = customers.length;
    document.getElementById('c-walkin').textContent = walk;
    document.getElementById('c-online').textContent = customers.length - walk;
    document.getElementById('c-spent').textContent  = peso(orders.reduce((s, o) => s + Number(o.amount || 0), 0));
}

async function load() {
    try {
        [customers, orders] = await Promise.all([api('customer_list'), api('order_list')]);
    } catch (err) {
        document.getElementById('c-body').innerHTML =
            `<tr><td colspan="9" style="text-align:center;color:#b83232;padding:40px;">Could not load customers: ${esc(err.message)}</td></tr>`;
        return;
    }
    renderStats();
    render();
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('attendant')) return;
    document.getElementById('c-search').addEventListener('input', render);
    await load();
});