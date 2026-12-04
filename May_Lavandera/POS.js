/* ============================================================
   POS / TRANSACTIONS (attendant)
   Take payment for an existing order, or make a new sale.
   ============================================================ */

const esc = escapeHtml;
const peso = n => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

let currentRate = 80;       // live price per kilo (from the server)
let openOrders = [];
let selected = null;        // { mode:'order', order } | { mode:'new', customer, service, items, notes }
let busy = false;
let lastReceipt = null;

/* ---------- helpers ---------- */

const $ = id => document.getElementById(id);
const method = () => document.querySelector('input[name="method"]:checked')?.value || 'Cash';

function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* ---------- unpaid orders ---------- */

async function loadOpen() {
    const q = $('pos-search').value.trim();
    try {
        const d = await api('pos_open', { query: q ? 'q=' + encodeURIComponent(q) : '' });
        openOrders = d.orders;
        currentRate = Number(d.price_per_kg) || currentRate;
    } catch (err) {
        $('pos-list').innerHTML = `<div style="padding:18px;color:#b83232;">${esc(err.message)}</div>`;
        return;
    }
    renderOpen();
}

function renderOpen() {
    const list = $('pos-list');
    if (!openOrders.length) {
        list.innerHTML = '<div class="muted" style="padding:22px;text-align:center;">No unpaid orders.</div>';
        return;
    }
    list.innerHTML = openOrders.map(o => `
        <div class="order-item ${selected?.mode === 'order' && selected.order.id === o.id ? 'selected' : ''}" data-order="${esc(o.id)}">
            <div>
                <strong style="color:#1b1f3b;">${esc(o.id)}</strong> · ${esc(o.customer_name)}
                <div class="muted" style="font-size:13px;">${esc(o.service)} · ${o.weight_kg} kg · ${esc(o.status)}</div>
            </div>
            <div style="text-align:right;">
                <strong>${esc(peso(o.balance))}</strong>
                ${o.paid > 0 ? '<div class="muted" style="font-size:12px;">balance</div>' : ''}
            </div>
        </div>`).join('');
}

/* ---------- payment panel ---------- */

function showPay(on) {
    $('pay-empty').style.display = on ? 'none' : '';
    $('pay-box').style.display = on ? '' : 'none';
}

function currentWeight() {
    const w = parseFloat($('p-weight').value);
    return w > 0 ? w : 0;
}

function currentDue() {
    if (!selected) return 0;
    const w = currentWeight();
    if (selected.mode === 'order') {
        const o = selected.order;
        const amount = Math.abs(w - o.weight_kg) < 0.001 ? o.amount : round2(w * o.rate);
        return Math.max(round2(amount - o.paid), 0);
    }
    return round2(w * currentRate);
}

function updateAmounts() {
    if (!selected) return;
    const due = currentDue();
    $('p-due').textContent = peso(due);

    const rate = selected.mode === 'order' ? selected.order.rate : currentRate;
    $('p-rate').textContent = `${peso(rate)} per kilo`;

    if (method() === 'Cash') {
        const tendered = parseFloat($('p-tendered').value) || 0;
        const change = round2(tendered - due);
        const el = $('p-change');
        el.textContent = tendered ? (change >= 0 ? peso(change) : `Short by ${peso(-change)}`) : peso(0);
        el.className = tendered ? (change >= 0 ? 'good' : 'bad') : '';
    }
}

function updateMethodUI() {
    const m = method();
    $('row-cash').style.display = m === 'Cash' ? '' : 'none';
    $('row-ref').style.display = m === 'Cash' ? 'none' : '';
    $('p-ref-label').textContent = m === 'GCash' ? 'GCash reference number' : 'Card approval number';
    updateAmounts();
}

function selectOrder(id) {
    const o = openOrders.find(x => x.id === id);
    if (!o) return;
    selected = { mode: 'order', order: o };
    $('p-customer').textContent = o.customer_name;
    $('p-order').textContent = `${o.id} · ${o.service} · ${o.items} items`;
    $('p-weight').value = o.weight_kg;
    $('p-weight').disabled = o.paid > 0;      // weight is locked once a payment exists
    $('p-paid-note').textContent = o.paid > 0 ? `Already paid ${peso(o.paid)}` : '';
    resetPayInputs();
    showPay(true);
    renderOpen();
    updateAmounts();
}

function resetPayInputs() {
    $('p-tendered').value = '';
    $('p-ref').value = '';
    document.querySelector('input[name="method"][value="Cash"]').checked = true;
    updateMethodUI();
}

function clearSelection() {
    selected = null;
    showPay(false);
    renderOpen();
}

/* ---------- new sale ---------- */

let chosenCustomer = null;

const searchCustomers = debounce(async () => {
    const q = $('c-search').value.trim();
    const box = $('c-results');
    if (q.length < 2) { box.style.display = 'none'; return; }
    try {
        const list = await api('customer_list', { query: 'q=' + encodeURIComponent(q) });
        box.innerHTML = list.length
            ? list.slice(0, 20).map(c => `<button type="button" data-cust="${esc(c.email)}" data-name="${esc(c.name)}">
                    <strong>${esc(c.name)}</strong> <span class="muted">${esc(c.phone || '')} · ${esc(c.email)}</span></button>`).join('')
            : '<div class="muted" style="padding:12px;">No customers found.</div>';
        box.style.display = '';
    } catch (err) {
        box.innerHTML = `<div style="padding:12px;color:#b83232;">${esc(err.message)}</div>`;
        box.style.display = '';
    }
}, 250);

function chooseCustomer(email, name) {
    chosenCustomer = { email, name };
    $('c-results').style.display = 'none';
    $('c-search').value = '';
    $('c-chosen').innerHTML = `<span class="chip"><i class="fas fa-user"></i> ${esc(name)}
        <button type="button" id="c-clear" aria-label="Remove"><i class="fas fa-times"></i></button></span>`;
}

function startNewSale() {
    if (!chosenCustomer) { showToast('Choose a customer first.', 'error'); return; }
    const weight = parseFloat($('n-weight').value);
    const items = parseInt($('n-items').value, 10);
    if (!(weight > 0) || !(items > 0)) { showToast('Enter a valid weight and number of items.', 'error'); return; }

    selected = {
        mode: 'new',
        customer: chosenCustomer,
        service: $('n-service').value,
        items,
        notes: $('n-notes').value.trim(),
    };
    $('p-customer').textContent = chosenCustomer.name;
    $('p-order').textContent = `New order · ${selected.service} · ${items} items`;
    $('p-weight').value = weight;
    $('p-weight').disabled = false;
    $('p-paid-note').textContent = '';
    resetPayInputs();
    showPay(true);
    updateAmounts();
}

/* ---------- complete payment ---------- */

async function complete() {
    if (busy || !selected) return;
    const m = method();
    const due = currentDue();
    const weight = currentWeight();
    const tendered = parseFloat($('p-tendered').value) || 0;
    const reference = $('p-ref').value.trim();

    if (!(weight > 0)) { showToast('Enter the weight.', 'error'); return; }
    if (m === 'Cash' && tendered + 0.001 < due) { showToast('Cash received is less than the amount due.', 'error'); return; }
    if (m !== 'Cash' && !reference) { showToast(m === 'GCash' ? 'Enter the GCash reference number.' : 'Enter the card approval number.', 'error'); return; }

    busy = true;
    $('p-complete').disabled = true;
    try {
        let res;
        if (selected.mode === 'order') {
            res = await api('pos_pay', { method: 'POST', body: {
                order_id: selected.order.id, method: m, tendered, reference, weight,
            } });
        } else {
            res = await api('pos_sale', { method: 'POST', body: {
                customer_email: selected.customer.email, service: selected.service, weight,
                items: selected.items, notes: selected.notes, method: m, tendered, reference,
            } });
        }
        showToast('Payment recorded.', 'success');
        showReceipt(res.receipt);
        selected = null;
        showPay(false);
        chosenCustomer = null;
        $('c-chosen').innerHTML = '';
        await Promise.all([loadOpen(), loadTransactions()]);
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        busy = false;
        $('p-complete').disabled = false;
    }
}

/* ---------- receipt ---------- */

function showReceipt(r) {
    lastReceipt = r;
    const row = (a, b) => `<div class="r"><span>${a}</span><span>${b}</span></div>`;
    $('receipt-print').innerHTML = `
        <h4>MAY LAVANDERA</h4>
        <div class="c">Laundry Shop</div>
        <hr>
        ${row('Receipt', esc(r.id))}
        ${row('Date', esc(formatTime(r.paid_at)))}
        ${row('Cashier', esc(r.cashier || ''))}
        <hr>
        ${row('Customer', esc(r.customer_name))}
        ${row('Order', esc(r.order_id))}
        ${row('Service', esc(r.service))}
        ${row('Weight', `${r.weight_kg} kg`)}
        ${row('Rate', `${peso(r.rate)} / kg`)}
        <hr>
        <div class="r big"><span>TOTAL</span><span>${esc(peso(r.total))}</span></div>
        ${row('Paid by', esc(r.method))}
        ${r.method === 'Cash' ? row('Cash', esc(peso(r.tendered))) + row('Change', esc(peso(r.change))) : (r.reference ? row('Ref', esc(r.reference)) : '')}
        <hr>
        <div class="c">Thank you! Please keep this receipt.</div>`;
    $('receipt-modal').classList.add('open');
}

/* ---------- transactions ---------- */

function rangeDates() {
    const v = $('t-range').value;
    const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = new Date();
    const from = new Date();
    if (v !== 'today') from.setDate(from.getDate() - (parseInt(v, 10) - 1));
    return { from: fmt(from), to: fmt(today) };
}

async function loadTransactions() {
    const { from, to } = rangeDates();
    const tbody = $('t-body');
    try {
        const d = await api('pos_transactions', { query: `from=${from}&to=${to}` });
        $('t-summary').textContent = `${d.count} transaction${d.count === 1 ? '' : 's'} · ${peso(d.total)} collected`;

        if (!d.transactions.length) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#55607a;padding:30px;">No transactions in this period.</td></tr>';
        } else {
            tbody.innerHTML = d.transactions.map(t => `
                <tr>
                    <td>${esc(t.id)}</td>
                    <td>${esc(formatTime(t.paid_at))}</td>
                    <td>${esc(t.order_id)}</td>
                    <td>${esc(t.customer_name)}</td>
                    <td><span class="pill ${t.method === 'Cash' ? 'green' : t.method === 'GCash' ? 'blue' : 'grey'}">${esc(t.method)}</span></td>
                    <td><strong>${esc(peso(t.amount))}</strong></td>
                    <td>${esc(t.cashier_name || '')}</td>
                    <td><button type="button" class="btn-sm" data-receipt="${esc(t.id)}"><i class="fas fa-receipt"></i> Receipt</button></td>
                </tr>`).join('');
        }

        if ($('t-range').value === 'today') {
            $('s-total').textContent = peso(d.total);
            $('s-cash').textContent = peso(d.by_method.Cash);
            $('s-gcash').textContent = peso(d.by_method.GCash);
            $('s-card').textContent = peso(d.by_method.Card);
            $('s-count').textContent = d.count;
        }
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#b83232;padding:30px;">${esc(err.message)}</td></tr>`;
    }
}

async function loadTodayStats() {
    // the stat cards always show today, even when the table shows another range
    if ($('t-range').value === 'today') return;
    const t = new Date();
    const d0 = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    try {
        const d = await api('pos_transactions', { query: `from=${d0}&to=${d0}` });
        $('s-total').textContent = peso(d.total);
        $('s-cash').textContent = peso(d.by_method.Cash);
        $('s-gcash').textContent = peso(d.by_method.GCash);
        $('s-card').textContent = peso(d.by_method.Card);
        $('s-count').textContent = d.count;
    } catch (_) { /* ignore */ }
}

/* ---------- init ---------- */

function setMode(mode) {
    $('mode-open').classList.toggle('active', mode === 'open');
    $('mode-new').classList.toggle('active', mode === 'new');
    $('panel-open').style.display = mode === 'open' ? '' : 'none';
    $('panel-new').style.display = mode === 'new' ? '' : 'none';
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('attendant')) return;

    $('mode-open').addEventListener('click', () => setMode('open'));
    $('mode-new').addEventListener('click', () => setMode('new'));
    $('pos-search').addEventListener('input', debounce(loadOpen, 250));
    $('pos-list').addEventListener('click', e => {
        const it = e.target.closest('[data-order]');
        if (it) selectOrder(it.dataset.order);
    });

    $('c-search').addEventListener('input', searchCustomers);
    $('c-results').addEventListener('click', e => {
        const b = e.target.closest('button[data-cust]');
        if (b) chooseCustomer(b.dataset.cust, b.dataset.name);
    });
    $('c-chosen').addEventListener('click', e => {
        if (e.target.closest('#c-clear')) { chosenCustomer = null; $('c-chosen').innerHTML = ''; }
    });
    $('n-add').addEventListener('click', startNewSale);

    $('p-weight').addEventListener('input', updateAmounts);
    $('p-tendered').addEventListener('input', updateAmounts);
    document.querySelectorAll('input[name="method"]').forEach(r => r.addEventListener('change', updateMethodUI));
    $('p-complete').addEventListener('click', complete);
    $('p-cancel').addEventListener('click', clearSelection);

    $('t-range').addEventListener('change', () => { loadTransactions(); loadTodayStats(); });
    $('t-body').addEventListener('click', async e => {
        const b = e.target.closest('button[data-receipt]');
        if (!b) return;
        try {
            const d = await api('pos_receipt', { query: 'id=' + encodeURIComponent(b.dataset.receipt) });
            showReceipt(d.receipt);
        } catch (err) { showToast(err.message, 'error'); }
    });

    $('r-close').addEventListener('click', () => $('receipt-modal').classList.remove('open'));
    $('r-print').addEventListener('click', () => window.print());
    document.addEventListener('keydown', e => { if (e.key === 'Escape') $('receipt-modal').classList.remove('open'); });

    await Promise.all([loadOpen(), loadTransactions()]);

    // arriving from the Customers page: /Pos.html?customer=email
    const pre = new URLSearchParams(location.search).get('customer');
    if (pre) {
        try {
            const list = await api('customer_list', { query: 'q=' + encodeURIComponent(pre) });
            const c = list.find(x => String(x.email).toLowerCase() === pre.toLowerCase());
            if (c) { setMode('new'); chooseCustomer(c.email, c.name); }
        } catch (_) { /* ignore */ }
    }
});