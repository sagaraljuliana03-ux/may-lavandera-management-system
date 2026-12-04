/* ============================================================
   REPORT (attendant): all figures come from api.php (₱80 per kg)
   ============================================================ */

let rangeDays = 7;   // 0 = all time

const peso  = n => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const peso0 = n => '₱' + Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 0 });

function rangeLabel(days) {
    return days === 0 ? 'all time' : `last ${days} days`;
}

async function setRange(days) {
    rangeDays = days;
    document.querySelectorAll('.range-btn').forEach(b => {
        b.classList.toggle('active', parseInt(b.dataset.days, 10) === days);
    });
    await renderAll();
}

function renderChart(r) {
    const placeholder = document.getElementById('chart-placeholder');
    if (!placeholder) return;

    const series = r.series || [];
    const unit = r.series_unit === 'month' ? 'Monthly' : 'Daily';
    placeholder.style.cssText = 'display:block;padding:28px;min-height:0;border:1px solid #ebe6db;';

    if (!series.length || !series.some(x => x.amount > 0)) {
        placeholder.innerHTML = `
            <p style="font-weight:700;color:#2d3547;margin-bottom:8px;">${unit} sales (₱) — ${rangeLabel(rangeDays)}</p>
            <p style="color:#8b93a7;font-weight:500;">No orders in this period.</p>`;
        return;
    }

    const max = Math.max(...series.map(x => x.amount), 1);
    const showValues = series.length <= 12;
    const BAR_AREA = 200; // px

    const bars = series.map(d => {
        const h = Math.max((d.amount / max) * BAR_AREA, d.amount > 0 ? 6 : 2);
        return `
            <div style="flex:1;min-width:${showValues ? 36 : 14}px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:6px;"
                 title="${escapeHtml(d.title)}: ${escapeHtml(peso(d.amount))} · ${d.orders} order${d.orders === 1 ? '' : 's'}">
                ${showValues ? `<span style="font-size:10px;font-weight:700;color:#8b93a7;white-space:nowrap;">${d.amount ? escapeHtml(peso0(d.amount)) : '0'}</span>` : ''}
                <div style="width:100%;height:${h}px;background:${d.amount > 0 ? 'linear-gradient(180deg,#14b8c4,#3b4785)' : '#ebe6db'};border-radius:8px 8px 0 0;"></div>
                <span style="font-size:${showValues ? 12 : 10}px;font-weight:700;color:#55607a;">${escapeHtml(d.label)}</span>
            </div>`;
    }).join('');

    placeholder.innerHTML = `
        <p style="font-weight:700;color:#2d3547;margin-bottom:6px;">${unit} sales (₱) — ${rangeLabel(rangeDays)}</p>
        <p style="color:#8b93a7;font-size:13px;margin-bottom:18px;">Total ${escapeHtml(peso(r.net_sales))} · ${r.orders} order${r.orders === 1 ? '' : 's'} · ${escapeHtml(peso0(r.price_per_kg))} per kilo</p>
        <div style="overflow-x:auto;">
            <div style="display:flex;align-items:flex-end;gap:${showValues ? 14 : 6}px;height:${BAR_AREA + 50}px;min-width:${series.length * (showValues ? 50 : 20)}px;">${bars}</div>
        </div>`;
}

function renderBreakdown(r) {
    const el = document.getElementById('status-breakdown');
    if (!el) return;

    const box = (value, label, color) => `
        <div style="background:#fbfaf7;border:1px solid #ebe6db;border-radius:12px;padding:16px;text-align:center;">
            <div style="font-family:'Fraunces',serif;font-size:22px;font-weight:700;color:${color || '#1b1f3b'};line-height:1.1;">${value}</div>
            <div style="font-size:12px;font-weight:700;color:#55607a;text-transform:uppercase;letter-spacing:0.06em;margin-top:6px;">${label}</div>
        </div>`;

    el.innerHTML = `
        <h3 style="font-family:'Fraunces',serif;color:#1b1f3b;margin:26px 0 12px;font-size:18px;">Sales summary (${rangeLabel(rangeDays)})</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;">
            ${box(escapeHtml(peso(r.collected)), 'Collected (paid at POS)', '#1f7a4c')}
            ${box(escapeHtml(peso(r.claimed_sales)), 'Claimed sales', '#1f7a4c')}
            ${box(escapeHtml(peso(r.unclaimed_sales)), 'Not yet claimed', '#a8600f')}
            ${box(escapeHtml(Number(r.total_kg).toLocaleString('en-PH', { maximumFractionDigits: 2 })) + ' kg', 'Total laundry')}
            ${box(escapeHtml(peso0(r.price_per_kg)) + ' / kg', 'Rate')}
        </div>
        <h3 style="font-family:'Fraunces',serif;color:#1b1f3b;margin:26px 0 12px;font-size:18px;">Orders by status (${rangeLabel(rangeDays)})</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:14px;">
            ${Object.entries(r.by_status).map(([k, v]) => box(v, escapeHtml(k))).join('')}
        </div>`;
}

async function renderAll() {
    try {
        const r = await api('order_report', { query: `days=${rangeDays}` });

        const cards = document.querySelectorAll('.report-stats .stat-num');
        if (cards[0]) cards[0].textContent = peso(r.net_sales);
        if (cards[1]) cards[1].textContent = r.orders;
        if (cards[2]) cards[2].textContent = peso(r.avg);
        if (cards[3]) cards[3].textContent = `${r.ready_rate}%`;

        renderBreakdown(r);
        renderChart(r);
    } catch (err) {
        showToast('Report error: ' + err.message, 'error');
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('attendant')) return;
    await renderAll();
});