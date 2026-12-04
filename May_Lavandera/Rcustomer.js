/* ============================================================
   REGISTER CUSTOMER (attendant)
   ============================================================ */

async function submitCustomer(e) {
    e.preventDefault();
    const form = e.target;
    const body = {
        name:     form.name.value.trim(),
        username: form.username.value.trim().toLowerCase(),
        email:    form.email.value.trim().toLowerCase(),
        phone:    form.phone.value.trim(),
        address:  form.address.value.trim(),
    };

    if (!body.name || !body.username || !body.email || !body.phone || !body.address) {
        showToast('Please fill out all fields.', 'error');
        return;
    }
    if (!/^[a-z0-9._-]{3,20}$/.test(body.username)) {
        showToast('Username must be 3–20 characters (letters, numbers, . _ -).', 'error');
        return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
        showToast('Please enter a valid email address.', 'error');
        return;
    }

    try {
        await api('customer_create', { method: 'POST', body });
        showToast(`Customer "${body.name}" saved!`, 'success');
        form.reset();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('attendant')) return;
    console.log('Register Customer ready.');
});