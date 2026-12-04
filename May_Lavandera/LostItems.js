/* ============================================================
   LOST ITEMS (attendant): shop-logged + customer reports
   Resolve = Found (ready to claim) or Not found (compensation)
   ============================================================ */

let currentCaseId = null;
let cases = [];

const LOST_BADGE = { 'Investigating': 'investigating', 'Found': 'found', 'Not Found': 'notfound', 'Claimed': 'claimed' };

async function loadCases() {
    const tbody = document.querySelector('.table-container tbody');
    try {
        cases = await api('lost_list');
    } catch (err) {
        cases = [];
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#b83232;padding:40px;">Could not load lost items: ${escapeHtml(err.message)}</td></tr>`;
        }
        return;
    }
    renderCases();

    // Show the NEW badges once, then mark everything as seen
    if (cases.some(c => Number(c.is_seen) === 0)) {
        try {
            await api('lost_mark_seen', { method: 'POST', body: {} });
            if (typeof refreshLostBadge === 'function') refreshLostBadge();
        } catch (_) { /* ignore */ }
    }
}

function renderCases() {
    const tbody = document.querySelector('.table-container tbody');
    if (!tbody) return;

    if (!cases.length) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#55607a;padding:40px;">No lost items logged.</td></tr>`;
        updateStats();
        return;
    }

    tbody.innerHTML = cases.map(c => {
        const isNew = Number(c.is_seen) === 0;
        const fromCustomer = c.customer_id != null;

        const who = fromCustomer
            ? `<strong>${escapeHtml(c.customer_name || 'Customer')}</strong>` +
              (c.customer_phone ? `<div style="font-size:12px;color:#8b93a7;">${escapeHtml(c.customer_phone)}</div>` : '')
            : '<span style="color:#8b93a7;">Shop</span>';

        const photos = (c.photo_list || []).length
            ? `<div class="lost-photos">${c.photo_list.map(p =>
                `<a href="${escapeHtml(p)}" target="_blank" rel="noopener"><img src="${escapeHtml(p)}" alt="Photo"></a>`).join('')}</div>`
            : '';

        const order = c.related_order_id
            ? `<div style="font-size:12px;color:#8b93a7;margin-top:4px;">Order ${escapeHtml(c.related_order_id)}</div>` : '';

        let outcome = '';
        if (c.status === 'Found' || c.status === 'Claimed') {
            outcome = c.resolution_note
                ? `<div style="font-size:12px;color:#1f7a4c;margin-top:4px;">Found: ${escapeHtml(c.resolution_note)}</div>` : '';
        } else if (c.status === 'Not Found') {
            outcome = `<div style="font-size:12px;color:#b83232;margin-top:4px;">Compensation: ${escapeHtml(c.compensation || '—')}</div>` +
                (c.resolution_note ? `<div style="font-size:12px;color:#8b93a7;">${escapeHtml(c.resolution_note)}</div>` : '');
        }

        let action;
        if (c.status === 'Investigating') {
            action = `<button type="button" class="btn-sm" data-resolve="${escapeHtml(c.id)}">Resolve</button>`;
        } else if (c.status === 'Found') {
            action = `<button type="button" class="btn-sm" data-close="${escapeHtml(c.id)}">Mark claimed</button>`;
        } else {
            action = `<span style="color:#8b93a7;font-size:13px;">✓ Closed</span>`;
        }

        return `
            <tr class="clickable-row" data-case="${escapeHtml(c.id)}">
                <td>${escapeHtml(c.id)}${isNew ? '<span class="new-pill">NEW</span>' : ''}</td>
                <td>${who}</td>
                <td class="lost-desc">${escapeHtml(c.description)}${order}${photos}${outcome}</td>
                <td><span class="badge ${LOST_BADGE[c.status] || ''}">${escapeHtml(c.status)}</span></td>
                <td>${action}</td>
            </tr>`;
    }).join('');

    updateStats();
}

function updateStats() {
    const statBoxes = document.querySelectorAll('.stats-grid-small .stat-box strong');
    const open     = cases.filter(c => c.status === 'Investigating').length;
    const resolved = cases.length - open;
    if (statBoxes[0]) statBoxes[0].textContent = open;
    if (statBoxes[1]) statBoxes[1].textContent = resolved;
}

/* ---------- resolve modal ---------- */

function selectedOutcome() {
    return document.querySelector('input[name="lost-outcome"]:checked')?.value || 'found';
}

function syncOutcomeFields() {
    const found = selectedOutcome() === 'found';
    document.getElementById('found-fields').style.display = found ? '' : 'none';
    document.getElementById('notfound-fields').style.display = found ? 'none' : '';
}

function openLostItemModal(caseId) {
    currentCaseId = caseId;
    document.querySelector('input[name="lost-outcome"][value="found"]').checked = true;
    ['lost-found-note', 'lost-comp', 'lost-notfound-note'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    syncOutcomeFields();
    document.getElementById('lost-item-modal')?.classList.add('active');
}

function closeLostItemModal() {
    document.getElementById('lost-item-modal')?.classList.remove('active');
    currentCaseId = null;
}

async function resolveItem() {
    const outcome = selectedOutcome();
    let body = { id: currentCaseId, outcome };

    if (outcome === 'found') {
        const note = document.getElementById('lost-found-note').value.trim();
        if (!note) { showToast('Please describe where the item was found.', 'error'); return; }
        body.note = note;
    } else {
        const comp = document.getElementById('lost-comp').value.trim();
        if (!comp) { showToast('Please enter the compensation offered.', 'error'); return; }
        body.compensation = comp;
        body.note = document.getElementById('lost-notfound-note').value.trim();
    }

    try {
        await api('lost_resolve', { method: 'POST', body });
        showToast(outcome === 'found'
            ? `Item ${currentCaseId} found. The customer was notified.`
            : `Item ${currentCaseId} marked not found. Compensation recorded.`, 'success');
        closeLostItemModal();
        await loadCases();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function closeCase(id) {
    try {
        await api('lost_close', { method: 'POST', body: { id } });
        showToast(`Item ${id} marked as claimed.`, 'success');
        await loadCases();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

/* ---------- details modal ---------- */

function detailRow(label, valueHtml) {
    return `<div class="d-row"><div class="d-label">${label}</div><div class="d-value">${valueHtml}</div></div>`;
}

function openDetailModal(caseId) {
    const c = cases.find(x => String(x.id) === String(caseId));
    if (!c) return;

    const fromCustomer = c.customer_id != null;
    const reporter = fromCustomer
        ? escapeHtml(c.customer_name || 'Customer') + (c.customer_phone ? ` · ${escapeHtml(c.customer_phone)}` : '')
        : 'Shop (logged by attendant)';

    const photos = (c.photo_list || []).length
        ? `<div class="d-photos">${c.photo_list.map(p =>
            `<a href="${escapeHtml(p)}" target="_blank" rel="noopener"><img src="${escapeHtml(p)}" alt="Photo"></a>`).join('')}</div>`
        : '<span style="color:#8b93a7;font-weight:500;">No photos</span>';

    let rows =
        detailRow('Case ID', escapeHtml(c.id)) +
        detailRow('Status', `<span class="badge ${LOST_BADGE[c.status] || ''}">${escapeHtml(c.status)}</span>`) +
        detailRow('Reported by', reporter) +
        detailRow('Reported on', escapeHtml(formatTime(c.reported_at) || '—')) +
        detailRow('Related order', c.related_order_id ? escapeHtml(c.related_order_id) : '<span style="color:#8b93a7;font-weight:500;">None</span>') +
        detailRow('Description', escapeHtml(c.description)) +
        detailRow('Photos', photos);

    if (c.status === 'Found' || c.status === 'Claimed') {
        rows += detailRow('Found at', escapeHtml(c.resolution_note || '—'));
    }
    if (c.status === 'Not Found') {
        rows += detailRow('Compensation', escapeHtml(c.compensation || '—'));
        if (c.resolution_note) rows += detailRow('Note', escapeHtml(c.resolution_note));
    }
    if (c.resolved_at) {
        rows += detailRow('Resolved on', escapeHtml(formatTime(c.resolved_at)));
    }

    document.getElementById('lost-detail-body').innerHTML = rows;
    document.getElementById('lost-detail-modal').classList.add('active');
}

function closeDetailModal() {
    document.getElementById('lost-detail-modal')?.classList.remove('active');
}

/* ---------- init ---------- */

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('attendant')) return;

    document.querySelector('.table-container tbody')?.addEventListener('click', e => {
        const r = e.target.closest('button[data-resolve]');
        if (r) { openLostItemModal(r.dataset.resolve); return; }
        const c = e.target.closest('button[data-close]');
        if (c) { closeCase(c.dataset.close); return; }
        if (e.target.closest('a')) return;               // photo links open the image
        const row = e.target.closest('tr[data-case]');
        if (row) openDetailModal(row.dataset.case);
    });

    const detailModal = document.getElementById('lost-detail-modal');
    if (detailModal) detailModal.addEventListener('click', e => { if (e.target === detailModal) closeDetailModal(); });

    document.querySelectorAll('input[name="lost-outcome"]').forEach(r => r.addEventListener('change', syncOutcomeFields));

    const modal = document.getElementById('lost-item-modal');
    if (modal) modal.addEventListener('click', e => { if (e.target === modal) closeLostItemModal(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeLostItemModal(); closeDetailModal(); } });

    await loadCases();
    setInterval(() => { if (!document.hidden && !document.getElementById('lost-item-modal')?.classList.contains('active')) loadCases(); }, 15000);
});
