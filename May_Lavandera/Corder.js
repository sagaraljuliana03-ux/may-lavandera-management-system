/* ============================================================
   RECORD ORDER (attendant)
   ============================================================ */

async function submitOrder(e) {
    e.preventDefault();
    const f = e.target;

    const body = {
        customer_email: f.customer_email.value.trim().toLowerCase(),
        service:        f.service.value,
        weight:         parseFloat(f.weight.value),
        items:          parseInt(f.items.value, 10),
        notes:          f.notes.value.trim(),
    };

    if (!body.customer_email) { showToast('Customer email is required.', 'error'); return; }
    if (!(body.weight > 0) || !(body.items > 0)) {
        showToast('Weight and items must be greater than zero.', 'error');
        return;
    }

    try {
        const res = await api('order_create', { method: 'POST', body });
        showToast(`Order ${res.id} created!`, 'success');
        f.reset();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('attendant')) return;
    console.log('Record Order ready.');
});