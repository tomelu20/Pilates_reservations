import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, fmtDateTime, saveSession, getToken } from '../src/api.js';

const STATUS_LABEL = {
    confirmed: { text: 'Confirmată', cls: 'bg-green-100 text-green-700' },
    attended: { text: 'Prezent', cls: 'bg-blue-100 text-blue-700' },
    cancelled: { text: 'Anulată', cls: 'bg-gray-100 text-gray-500' },
};

function ProfileForm({ currentUser, onUpdated }) {
    const [form, setForm] = useState({
        nume: currentUser.nume || '',
        prenume: currentUser.prenume || '',
        phone_number: currentUser.phone_number || '',
    });
    const [msg, setMsg] = useState(null);
    const [saving, setSaving] = useState(false);

    const submit = async (e) => {
        e.preventDefault();
        setSaving(true);
        setMsg(null);
        try {
            const user = await api('/api/auth/me', { method: 'PATCH', body: form });
            saveSession({ access_token: getToken(), user });
            onUpdated(user);
            setMsg({ ok: true, text: 'Profil actualizat.' });
        } catch (err) {
            setMsg({ ok: false, text: err.message });
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={submit} className="card p-6 space-y-4">
            <h2 className="font-serif font-bold text-lg">Datele mele</h2>
            {currentUser.phone_number === '0000000000' && (
                <p className="text-xs bg-amber-50 border border-amber-200 text-amber-700 p-2 rounded-lg">
                    Te rugăm să adaugi un număr de telefon valid.
                </p>
            )}
            <div className="grid grid-cols-2 gap-3">
                <div>
                    <label className="label">Prenume</label>
                    <input className="input" value={form.prenume} onChange={(e) => setForm({ ...form, prenume: e.target.value })} />
                </div>
                <div>
                    <label className="label">Nume</label>
                    <input className="input" value={form.nume} onChange={(e) => setForm({ ...form, nume: e.target.value })} />
                </div>
            </div>
            <div>
                <label className="label">Telefon</label>
                <input className="input" value={form.phone_number} onChange={(e) => setForm({ ...form, phone_number: e.target.value })} />
            </div>
            <div>
                <label className="label">Email</label>
                <input className="input bg-gray-50" value={currentUser.email} disabled />
            </div>
            {msg && <p className={`text-xs ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
            <button className="btn-primary" disabled={saving}>{saving ? 'Se salvează...' : 'Salvează'}</button>
        </form>
    );
}

export default function Account({ currentUser, setCurrentUser, setActiveTab }) {
    const [bookings, setBookings] = useState([]);
    const [waitlist, setWaitlist] = useState([]);
    const [subs, setSubs] = useState({ active_credits: 0, subscriptions: [] });
    const [loading, setLoading] = useState(true);
    const [notice, setNotice] = useState(null);
    const [showPast, setShowPast] = useState(false);
    const [payments, setPayments] = useState([]);

    const load = useCallback(async () => {
        try {
            const [b, w, s, p] = await Promise.all([
                api('/api/bookings/me'),
                api('/api/waitlist/me'),
                api('/api/subscriptions/me'),
                api('/api/payments/me').catch(() => []),
            ]);
            setBookings(b);
            setWaitlist(w);
            setSubs(s);
            setPayments(p);
        } catch (err) {
            setNotice({ ok: false, text: err.message });
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const cancelBooking = async (b) => {
        const warn = b.refundable ? '' : '\n\nAtenție: anularea este târzie, creditul NU va fi returnat.';
        if (!window.confirm(`Anulezi rezervarea la „${b.title}”?${warn}`)) return;
        try {
            const res = await api(`/api/bookings/${b.id}`, { method: 'DELETE' });
            setNotice({ ok: true, text: res.message });
        } catch (err) {
            setNotice({ ok: false, text: err.message });
        }
        load();
    };

    const leaveWaitlist = async (w) => {
        try {
            const res = await api(`/api/waitlist/${w.id}`, { method: 'DELETE' });
            setNotice({ ok: true, text: res.message });
        } catch (err) {
            setNotice({ ok: false, text: err.message });
        }
        load();
    };

    const upcoming = bookings.filter((b) => !b.is_past && b.status !== 'cancelled').reverse();
    const history = bookings.filter((b) => b.is_past || b.status === 'cancelled');

    if (!currentUser) {
        return (
            <section className="py-24 text-center">
                <p className="text-[#6B5E55]">Trebuie să fii autentificat pentru a vedea contul.</p>
                <button className="btn-primary mt-6" onClick={() => setActiveTab('login')}>Autentificare</button>
            </section>
        );
    }

    return (
        <section className="py-16 bg-[#F4EFEA] min-h-[70vh]">
            <div className="max-w-6xl mx-auto px-4 sm:px-6">
                <h1 className="text-4xl font-serif font-bold text-[#3A322C] mb-8">Contul meu</h1>

                {notice && (
                    <div className={`mb-6 border text-sm p-3 rounded-xl ${notice.ok
                        ? 'bg-green-50 border-green-200 text-green-700'
                        : 'bg-red-50 border-red-200 text-red-700'}`}>
                        {notice.text}
                    </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 space-y-6">
                        {/* Rezervări viitoare */}
                        <div className="card p-6">
                            <div className="flex items-center justify-between mb-4">
                                <h2 className="font-serif font-bold text-lg">Rezervări viitoare</h2>
                                <button className="btn-outline" onClick={() => setActiveTab('program')}>
                                    + Rezervă o oră
                                </button>
                            </div>
                            {loading ? <p className="text-sm text-gray-500">Se încarcă...</p> : upcoming.length === 0 ? (
                                <p className="text-sm text-gray-500">Nu ai nicio rezervare viitoare.</p>
                            ) : (
                                <ul className="divide-y divide-gray-100">
                                    {upcoming.map((b) => (
                                        <li key={b.id} className="py-3 flex items-center justify-between gap-4">
                                            <div>
                                                <p className="font-semibold text-[#3A322C]">{b.title}</p>
                                                <p className="text-xs text-gray-500 capitalize">
                                                    {fmtDateTime(b.start_time)} · {b.instructor_name}
                                                </p>
                                            </div>
                                            {b.can_cancel && (
                                                <button className="btn-danger" onClick={() => cancelBooking(b)}>Anulează</button>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>

                        {/* Waitlist */}
                        {waitlist.length > 0 && (
                            <div className="card p-6">
                                <h2 className="font-serif font-bold text-lg mb-4">Liste de așteptare</h2>
                                <ul className="divide-y divide-gray-100">
                                    {waitlist.map((w) => (
                                        <li key={w.id} className="py-3 flex items-center justify-between gap-4">
                                            <div>
                                                <p className="font-semibold text-[#3A322C]">{w.title}</p>
                                                <p className="text-xs text-gray-500 capitalize">
                                                    {fmtDateTime(w.start_time)} · poziția {w.position}
                                                </p>
                                            </div>
                                            <button className="btn-danger" onClick={() => leaveWaitlist(w)}>Ieși de pe listă</button>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {/* Istoric */}
                        <div className="card p-6">
                            <button className="font-serif font-bold text-lg w-full text-left flex justify-between"
                                    onClick={() => setShowPast(!showPast)}>
                                Istoric ({history.length}) <span>{showPast ? '−' : '+'}</span>
                            </button>
                            {showPast && (
                                <ul className="divide-y divide-gray-100 mt-4">
                                    {history.map((b) => (
                                        <li key={b.id} className="py-3 flex items-center justify-between gap-4">
                                            <div>
                                                <p className="font-semibold text-[#3A322C]">{b.title}</p>
                                                <p className="text-xs text-gray-500 capitalize">{fmtDateTime(b.start_time)}</p>
                                            </div>
                                            <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold uppercase ${STATUS_LABEL[b.status].cls}`}>
                                                {b.is_past && b.status === 'confirmed' ? 'Încheiată' : STATUS_LABEL[b.status].text}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>

                    <div className="space-y-6">
                        {/* Abonamente */}
                        <div className="card p-6">
                            <h2 className="font-serif font-bold text-lg">Abonament</h2>
                            <div className="mt-3 text-4xl font-serif font-bold text-[#8C5E48]">{subs.active_credits}</div>
                            <p className="text-xs text-gray-500">credite disponibile</p>
                            <ul className="mt-4 space-y-2">
                                {subs.subscriptions.map((s) => (
                                    <li key={s.id} className={`text-xs p-3 rounded-xl border ${s.is_active ? 'border-[#8C5E48]/40 bg-[#8C5E48]/5' : 'border-gray-200 text-gray-400'}`}>
                                        {s.remaining_credits} / {s.total_credits} ședințe · expiră {fmtDate(s.expires_at)}
                                        {!s.is_active && ' (inactiv)'}
                                    </li>
                                ))}
                            </ul>
                            {subs.subscriptions.length === 0 && (
                                <p className="text-xs text-gray-500 mt-3">
                                    Nu ai încă un abonament. Cumpără unul online și ședințele se activează imediat.
                                </p>
                            )}
                            <button className={`${subs.active_credits === 0 ? 'btn-primary' : 'btn-outline'} w-full mt-4`} onClick={() => setActiveTab('tarife')}>
                                {subs.active_credits === 0 ? 'Cumpără abonament' : 'Cumpără mai multe ședințe'}
                            </button>
                            {payments.length > 0 && (
                                <div className="mt-5">
                                    <h3 className="text-xs uppercase tracking-wider font-semibold text-[#8C5E48] mb-2">Plăți online</h3>
                                    <ul className="space-y-1 text-xs text-[#6B5E55]">
                                        {payments.map((p) => (
                                            <li key={p.id} className="flex justify-between gap-2">
                                                <span>{fmtDate(p.paid_at || p.created_at)} · {p.plan_name}</span>
                                                <span className="font-semibold">{p.amount.toFixed(2)} {p.currency.toUpperCase()}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </div>

                        <ProfileForm currentUser={currentUser} onUpdated={setCurrentUser} />
                    </div>
                </div>
            </div>
        </section>
    );
}
