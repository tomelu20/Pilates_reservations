import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, fmtDateTime, fmtTime, toLocalInput } from '../src/api.js';

// ==========================================
// Componente utilitare
// ==========================================
export function Modal({ title, onClose, children }) {
    return (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
            <div className="bg-white rounded-2xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6"
                 onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-between items-center mb-4">
                    <h3 className="font-serif font-bold text-xl text-[#3A322C]">{title}</h3>
                    <button onClick={onClose} className="text-2xl leading-none text-gray-400 hover:text-gray-700" aria-label="Închide">×</button>
                </div>
                {children}
            </div>
        </div>
    );
}

function Flash({ notice, onClose }) {
    if (!notice) return null;
    return (
        <div className={`mb-4 border text-sm p-3 rounded-xl flex justify-between gap-4 ${notice.ok
            ? 'bg-green-50 border-green-200 text-green-700'
            : 'bg-red-50 border-red-200 text-red-700'}`}>
            <span>{notice.text}</span>
            <button onClick={onClose} className="font-bold opacity-60">×</button>
        </div>
    );
}

function useNotice() {
    const [notice, setNotice] = useState(null);
    const ok = useCallback((text) => setNotice({ ok: true, text }), []);
    const fail = useCallback((err) => setNotice({ ok: false, text: err.message || String(err) }), []);
    return { notice, setNotice, ok, fail };
}

// ==========================================
// Dashboard
// ==========================================
function Dashboard() {
    const [stats, setStats] = useState(null);
    const [error, setError] = useState('');

    useEffect(() => {
        api('/api/admin/stats').then(setStats).catch((e) => setError(e.message));
    }, []);

    if (error) return <p className="text-red-600 text-sm">{error}</p>;
    if (!stats) return <p className="text-sm text-gray-500">Se încarcă...</p>;

    const tiles = [
        ['Clienți', stats.clients],
        ['Instructori', stats.instructors],
        ['Ore în următoarele 7 zile', stats.upcoming_classes_7d],
        ['Rezervări în următoarele 7 zile', stats.bookings_7d],
        ['Persoane pe liste de așteptare', stats.waitlist_active],
        ['Abonamente active', stats.active_subscriptions],
    ];
    return (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {tiles.map(([label, value]) => (
                <div key={label} className="card p-5">
                    <div className="text-xs uppercase tracking-wider text-gray-500">{label}</div>
                    <div className="text-3xl font-serif font-bold text-[#3A322C] mt-1">{value}</div>
                </div>
            ))}
        </div>
    );
}

// Anulare oră: cere confirmare + motiv opțional; toți cei înscriși primesc email.
// Returnează răspunsul API sau null dacă utilizatorul a renunțat.
export async function cancelClassWithPrompt(cls) {
    const people = cls.booked + (cls.waitlist_count || 0);
    const warn = people > 0
        ? `\n\n${people} persoane (înscriși + listă de așteptare) vor primi email că ședința NU mai are loc, iar creditele vor fi returnate.`
        : '';
    if (!window.confirm(`Anulezi ora „${cls.title}” din ${fmtDateTime(cls.start_time)}?${warn}`)) return null;
    const reason = people > 0 ? window.prompt('Motivul anulării (opțional, apare în email):', '') : '';
    if (reason === null) return null; // a apăsat Cancel la prompt
    const qs = reason.trim() ? `?reason=${encodeURIComponent(reason.trim())}` : '';
    return api(`/api/classes/${cls.id}${qs}`, { method: 'DELETE' });
}

// ==========================================
// Ore / Clase
// ==========================================
export const emptyClass = (instructorId, day) => {
    // `day` (opțional): Date pentru ziua aleasă în calendar
    const start = day ? new Date(day) : new Date();
    if (!day) start.setDate(start.getDate() + 1);
    start.setHours(18, 0, 0, 0);
    const end = new Date(start.getTime() + 55 * 60000);
    return {
        title: '',
        instructor_id: instructorId || '',
        start_time: toLocalInput(start.toISOString()),
        end_time: toLocalInput(end.toISOString()),
        capacity: 10,
        price: 0,
        repeat_weeks: 1,
    };
};

export function ClassForm({ initial, staff, currentUser, onSaved, onCancel }) {
    const [form, setForm] = useState(initial);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const isEdit = !!initial.id;
    const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

    const submit = async (e) => {
        e.preventDefault();
        setError('');
        setSaving(true);
        const payload = {
            title: form.title.trim(),
            instructor_id: Number(form.instructor_id),
            start_time: form.start_time,
            end_time: form.end_time,
            capacity: Number(form.capacity),
            price: Number(form.price),
        };
        try {
            if (isEdit) {
                await api(`/api/classes/${initial.id}`, { method: 'PUT', body: payload });
                onSaved('Ora a fost actualizată.');
            } else {
                // Opțional: creează aceeași oră săptămânal, pentru mai multe săptămâni
                const weeks = Math.max(1, Math.min(52, Number(form.repeat_weeks) || 1));
                const shift = (s, w) => toLocalInput(new Date(new Date(s).getTime() + w * 7 * 864e5).toISOString());
                for (let w = 0; w < weeks; w++) {
                    await api('/api/classes', {
                        method: 'POST',
                        body: { ...payload, start_time: shift(form.start_time, w), end_time: shift(form.end_time, w) },
                    });
                }
                onSaved(weeks > 1 ? `Au fost create ${weeks} ore.` : 'Ora a fost creată.');
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(false);
        }
    };

    const instructorLocked = currentUser.role === 'instructor';

    return (
        <form onSubmit={submit} className="space-y-4">
            {error && <p className="text-sm text-red-600 bg-red-50 p-2 rounded-lg">{error}</p>}
            <div>
                <label className="label">Titlu</label>
                <input className="input" required value={form.title} onChange={set('title')} placeholder="ex: Mat Pilates" list="class-titles" />
                <datalist id="class-titles">
                    {['Mat Pilates', 'Reformer Advanced', 'Functional Flow', 'Body Upgrade', 'Yoga Flow'].map((t) => <option key={t} value={t} />)}
                </datalist>
            </div>
            <div>
                <label className="label">Instructor</label>
                <select className="input" required value={form.instructor_id} onChange={set('instructor_id')} disabled={instructorLocked}>
                    <option value="">Alege...</option>
                    {staff.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.role})</option>)}
                </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
                <div>
                    <label className="label">Început</label>
                    <input type="datetime-local" className="input" required value={form.start_time} onChange={set('start_time')} />
                </div>
                <div>
                    <label className="label">Sfârșit</label>
                    <input type="datetime-local" className="input" required value={form.end_time} onChange={set('end_time')} />
                </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
                <div>
                    <label className="label">Capacitate</label>
                    <input type="number" min="1" className="input" required value={form.capacity} onChange={set('capacity')} />
                </div>
                <div>
                    <label className="label">Preț (lei)</label>
                    <input type="number" min="0" step="0.01" className="input" value={form.price} onChange={set('price')} />
                </div>
                {!isEdit && (
                    <div>
                        <label className="label">Repetă (săpt.)</label>
                        <input type="number" min="1" max="52" className="input" value={form.repeat_weeks} onChange={set('repeat_weeks')} />
                    </div>
                )}
            </div>
            <div className="flex gap-3 justify-end">
                <button type="button" className="btn-secondary" onClick={onCancel}>Renunță</button>
                <button className="btn-primary" disabled={saving}>{saving ? 'Se salvează...' : 'Salvează'}</button>
            </div>
        </form>
    );
}

function Attendees({ cls, onChanged }) {
    const [data, setData] = useState(null);
    const [error, setError] = useState('');

    const load = useCallback(() => {
        api(`/api/classes/${cls.id}/attendees`).then(setData).catch((e) => setError(e.message));
    }, [cls.id]);
    useEffect(load, [load]);

    const act = async (fn) => {
        setError('');
        try {
            await fn();
        } catch (e) {
            setError(e.message);
        }
        load();
        onChanged();
    };

    if (!data) return <p className="text-sm text-gray-500">{error || 'Se încarcă...'}</p>;
    const active = data.bookings.filter((b) => b.status !== 'cancelled');
    const cancelled = data.bookings.filter((b) => b.status === 'cancelled');

    return (
        <div className="space-y-5">
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div>
                <h4 className="text-xs uppercase tracking-wider font-semibold text-[#8C5E48] mb-2">
                    Participanți ({active.length}/{cls.capacity})
                </h4>
                {active.length === 0 ? <p className="text-sm text-gray-500">Nicio rezervare.</p> : (
                    <ul className="divide-y divide-gray-100">
                        {active.map((b) => (
                            <li key={b.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                                <div>
                                    <p className="font-semibold">{b.name}</p>
                                    <p className="text-xs text-gray-500">{b.email} · {b.phone}</p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <label className="flex items-center gap-1 text-xs cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={b.status === 'attended'}
                                            onChange={(e) => act(() => api(`/api/bookings/${b.id}/attendance`, {
                                                method: 'PATCH', body: { status: e.target.checked ? 'attended' : 'confirmed' },
                                            }))}
                                        />
                                        Prezent
                                    </label>
                                    {b.status === 'confirmed' && (
                                        <button className="btn-danger" onClick={() => window.confirm(`Anulezi rezervarea lui ${b.name}? Creditul va fi returnat.`)
                                            && act(() => api(`/api/bookings/${b.id}`, { method: 'DELETE' }))}>
                                            Anulează
                                        </button>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            {data.waitlist.length > 0 && (
                <div>
                    <h4 className="text-xs uppercase tracking-wider font-semibold text-[#8C5E48] mb-2">Listă de așteptare</h4>
                    <ol className="text-sm space-y-1">
                        {data.waitlist.map((w) => <li key={w.id}>{w.position}. {w.name} <span className="text-xs text-gray-500">({w.email})</span></li>)}
                    </ol>
                </div>
            )}
            {cancelled.length > 0 && (
                <p className="text-xs text-gray-400">Anulate: {cancelled.map((b) => b.name).join(', ')}</p>
            )}
        </div>
    );
}

function ClassesTab({ currentUser }) {
    const [classes, setClasses] = useState([]);
    const [staff, setStaff] = useState([]);
    const [days, setDays] = useState(14);
    const [includePast, setIncludePast] = useState(false);
    const [editing, setEditing] = useState(null);
    const [viewing, setViewing] = useState(null);
    const { notice, setNotice, ok, fail } = useNotice();

    const load = useCallback(() => {
        const mine = currentUser.role === 'instructor' ? `&instructor_id=${currentUser.id}` : '';
        api(`/api/classes?days=${days}&include_past=${includePast}${mine}`).then(setClasses).catch(fail);
    }, [days, includePast, currentUser, fail]);

    useEffect(load, [load]);
    useEffect(() => {
        api('/api/staff').then(setStaff).catch(fail);
    }, [fail]);

    const remove = async (cls) => {
        try {
            const res = await cancelClassWithPrompt(cls);
            if (res) ok(res.message);
        } catch (e) {
            fail(e);
        }
        load();
    };

    const defaultInstructor = currentUser.role === 'instructor' ? currentUser.id : staff.find((s) => s.role === 'instructor')?.id;

    return (
        <div>
            <Flash notice={notice} onClose={() => setNotice(null)} />
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-3 text-sm">
                    <select className="input w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                        <option value={7}>7 zile</option>
                        <option value={14}>14 zile</option>
                        <option value={30}>30 zile</option>
                        <option value={90}>90 zile</option>
                    </select>
                    <label className="flex items-center gap-2">
                        <input type="checkbox" checked={includePast} onChange={(e) => setIncludePast(e.target.checked)} />
                        Include ziua de ieri
                    </label>
                </div>
                <button className="btn-primary" onClick={() => setEditing(emptyClass(defaultInstructor))}>+ Oră nouă</button>
            </div>

            <div className="card overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="bg-[#F9F7F4] text-xs uppercase tracking-wider text-gray-500">
                        <tr>
                            <th className="text-left p-3">Data</th>
                            <th className="text-left p-3">Clasă</th>
                            <th className="text-left p-3">Instructor</th>
                            <th className="text-left p-3">Ocupare</th>
                            <th className="p-3" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {classes.length === 0 && (
                            <tr><td colSpan={5} className="p-6 text-center text-gray-500">Nicio oră în intervalul ales.</td></tr>
                        )}
                        {classes.map((c) => (
                            <tr key={c.id} className={c.is_past ? 'opacity-50' : ''}>
                                <td className="p-3 capitalize whitespace-nowrap">{fmtDateTime(c.start_time)}–{fmtTime(c.end_time)}</td>
                                <td className="p-3 font-semibold">{c.title}</td>
                                <td className="p-3">{c.instructor_name}</td>
                                <td className="p-3 whitespace-nowrap">
                                    {c.booked}/{c.capacity}
                                    {c.waitlist_count > 0 && <span className="text-xs text-amber-600"> (+{c.waitlist_count} așteptare)</span>}
                                </td>
                                <td className="p-3 text-right whitespace-nowrap">
                                    <button className="text-xs font-semibold text-[#8C5E48] hover:underline mr-3" onClick={() => setViewing(c)}>Participanți</button>
                                    <button className="text-xs font-semibold text-[#3A322C] hover:underline mr-3"
                                            onClick={() => setEditing({ ...c, start_time: toLocalInput(c.start_time), end_time: toLocalInput(c.end_time) })}>
                                        Editează
                                    </button>
                                    <button className="btn-danger" onClick={() => remove(c)}>Anulează ora</button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {editing && (
                <Modal title={editing.id ? 'Editează ora' : 'Oră nouă'} onClose={() => setEditing(null)}>
                    <ClassForm
                        initial={editing}
                        staff={staff}
                        currentUser={currentUser}
                        onCancel={() => setEditing(null)}
                        onSaved={(msg) => { setEditing(null); ok(msg); load(); }}
                    />
                </Modal>
            )}
            {viewing && (
                <Modal title={`${viewing.title} · ${fmtDateTime(viewing.start_time)}`} onClose={() => setViewing(null)}>
                    <Attendees cls={viewing} onChanged={load} />
                </Modal>
            )}
        </div>
    );
}

// ==========================================
// Utilizatori & Abonamente (doar admin)
// ==========================================
function SubscriptionManager({ user, onChanged }) {
    const [subs, setSubs] = useState([]);
    const [form, setForm] = useState({ total_credits: 8, valid_days: 30 });
    const [error, setError] = useState('');

    const load = useCallback(() => {
        api(`/api/subscriptions?user_id=${user.id}`).then(setSubs).catch((e) => setError(e.message));
    }, [user.id]);
    useEffect(load, [load]);

    const act = async (fn) => {
        setError('');
        try {
            await fn();
            load();
            onChanged();
        } catch (e) {
            setError(e.message);
        }
    };

    const presets = [
        { label: '4 ședințe / 30 zile', total_credits: 4, valid_days: 30 },
        { label: '8 ședințe / 30 zile', total_credits: 8, valid_days: 30 },
        { label: '12 ședințe / 45 zile', total_credits: 12, valid_days: 45 },
        { label: '30 ședințe / 90 zile', total_credits: 30, valid_days: 90 },
    ];

    return (
        <div className="space-y-5">
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div>
                <h4 className="text-xs uppercase tracking-wider font-semibold text-[#8C5E48] mb-2">Abonament nou</h4>
                <div className="flex flex-wrap gap-2 mb-3">
                    {presets.map((p) => (
                        <button key={p.label} type="button" className="text-xs px-3 py-1.5 rounded-full border border-[#D9CEC3] hover:border-[#8C5E48]"
                                onClick={() => setForm({ total_credits: p.total_credits, valid_days: p.valid_days })}>
                            {p.label}
                        </button>
                    ))}
                </div>
                <div className="flex items-end gap-3">
                    <div className="flex-1">
                        <label className="label">Ședințe</label>
                        <input type="number" min="1" className="input" value={form.total_credits} onChange={(e) => setForm({ ...form, total_credits: e.target.value })} />
                    </div>
                    <div className="flex-1">
                        <label className="label">Valabil (zile)</label>
                        <input type="number" min="1" className="input" value={form.valid_days} onChange={(e) => setForm({ ...form, valid_days: e.target.value })} />
                    </div>
                    <button className="btn-primary" onClick={() => act(() => api('/api/subscriptions', {
                        method: 'POST',
                        body: { user_id: user.id, total_credits: Number(form.total_credits), valid_days: Number(form.valid_days) },
                    }))}>
                        Activează
                    </button>
                </div>
            </div>
            <div>
                <h4 className="text-xs uppercase tracking-wider font-semibold text-[#8C5E48] mb-2">Istoric abonamente</h4>
                {subs.length === 0 ? <p className="text-sm text-gray-500">Niciun abonament.</p> : (
                    <ul className="divide-y divide-gray-100 text-sm">
                        {subs.map((s) => (
                            <li key={s.id} className="py-2 flex items-center justify-between gap-3">
                                <span className={s.is_active ? '' : 'text-gray-400'}>
                                    {s.remaining_credits}/{s.total_credits} ședințe · expiră {fmtDate(s.expires_at)}
                                </span>
                                <span className="flex gap-1 shrink-0">
                                    <button className="text-xs px-2 py-1 rounded border hover:bg-gray-50" title="Adaugă un credit"
                                            onClick={() => act(() => api(`/api/subscriptions/${s.id}`, { method: 'PATCH', body: { remaining_credits: s.remaining_credits + 1 } }))}>+1</button>
                                    <button className="text-xs px-2 py-1 rounded border hover:bg-gray-50" title="Scade un credit" disabled={s.remaining_credits === 0}
                                            onClick={() => act(() => api(`/api/subscriptions/${s.id}`, { method: 'PATCH', body: { remaining_credits: s.remaining_credits - 1 } }))}>−1</button>
                                    <button className="text-xs px-2 py-1 rounded border hover:bg-gray-50" title="Prelungește cu 7 zile"
                                            onClick={() => act(() => api(`/api/subscriptions/${s.id}`, { method: 'PATCH', body: { extend_days: 7 } }))}>+7 zile</button>
                                    <button className="btn-danger" onClick={() => window.confirm('Ștergi abonamentul?')
                                        && act(() => api(`/api/subscriptions/${s.id}`, { method: 'DELETE' }))}>Șterge</button>
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}

function UsersTab({ currentUser }) {
    const [users, setUsers] = useState([]);
    const [search, setSearch] = useState('');
    const [role, setRole] = useState('');
    const [managing, setManaging] = useState(null);
    const { notice, setNotice, ok, fail } = useNotice();
    const isAdmin = currentUser.role === 'admin';

    const load = useCallback(() => {
        const params = new URLSearchParams();
        if (search) params.set('search', search);
        if (role) params.set('role', role);
        api(`/api/users?${params}`).then(setUsers).catch(fail);
    }, [search, role, fail]);

    useEffect(() => {
        const t = setTimeout(load, 300); // debounce la căutare
        return () => clearTimeout(t);
    }, [load]);

    const changeRole = async (u, newRole) => {
        if (!window.confirm(`Schimbi rolul lui ${u.prenume} ${u.nume} în „${newRole}”?`)) return;
        try {
            await api(`/api/users/${u.id}/role`, { method: 'PATCH', body: { role: newRole } });
            ok('Rol actualizat.');
        } catch (e) {
            fail(e);
        }
        load();
    };

    const verify = async (u) => {
        try {
            const res = await api(`/api/users/${u.id}/verify`, { method: 'PATCH' });
            ok(res.message);
        } catch (e) {
            fail(e);
        }
        load();
    };

    return (
        <div>
            <Flash notice={notice} onClose={() => setNotice(null)} />
            <div className="flex flex-wrap gap-3 mb-4">
                <input className="input w-72" placeholder="Caută după nume, email, telefon..." value={search} onChange={(e) => setSearch(e.target.value)} />
                <select className="input w-auto" value={role} onChange={(e) => setRole(e.target.value)}>
                    <option value="">Toate rolurile</option>
                    <option value="client">Clienți</option>
                    <option value="instructor">Instructori</option>
                    <option value="admin">Admini</option>
                </select>
            </div>
            <div className="card overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="bg-[#F9F7F4] text-xs uppercase tracking-wider text-gray-500">
                        <tr>
                            <th className="text-left p-3">Nume</th>
                            <th className="text-left p-3">Contact</th>
                            <th className="text-left p-3">Rol</th>
                            <th className="text-left p-3">Credite</th>
                            <th className="p-3" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {users.map((u) => (
                            <tr key={u.id}>
                                <td className="p-3">
                                    <span className="font-semibold">{u.prenume} {u.nume}</span>
                                    {!u.is_verified && <span className="ml-2 text-[10px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">neverificat</span>}
                                    {u.auth_provider === 'google' && <span className="ml-2 text-[10px] bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full">Google</span>}
                                </td>
                                <td className="p-3 text-xs text-gray-600">{u.email}<br />{u.phone_number}</td>
                                <td className="p-3">
                                    {isAdmin ? (
                                        <select className="text-xs border rounded-lg px-2 py-1" value={u.role}
                                                disabled={u.id === currentUser.id}
                                                onChange={(e) => changeRole(u, e.target.value)}>
                                            <option value="client">client</option>
                                            <option value="instructor">instructor</option>
                                            <option value="admin">admin</option>
                                        </select>
                                    ) : u.role}
                                </td>
                                <td className="p-3 font-semibold">{u.active_credits}</td>
                                <td className="p-3 text-right whitespace-nowrap">
                                    {isAdmin && !u.is_verified && (
                                        <button className="text-xs font-semibold text-[#3A322C] hover:underline mr-3" onClick={() => verify(u)}>Verifică</button>
                                    )}
                                    {isAdmin && (
                                        <button className="text-xs font-semibold text-[#8C5E48] hover:underline" onClick={() => setManaging(u)}>Abonamente</button>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {managing && (
                <Modal title={`Abonamente · ${managing.prenume} ${managing.nume}`} onClose={() => setManaging(null)}>
                    <SubscriptionManager user={managing} onChanged={load} />
                </Modal>
            )}
        </div>
    );
}

// ==========================================
// Plăți online (doar admin)
// ==========================================
function PaymentsTab() {
    const [payments, setPayments] = useState(null);
    const [error, setError] = useState('');

    useEffect(() => {
        api('/api/payments').then(setPayments).catch((e) => setError(e.message));
    }, []);

    if (error) return <p className="text-sm text-red-600">{error}</p>;
    if (!payments) return <p className="text-sm text-gray-500">Se încarcă...</p>;

    const total = payments.reduce((sum, p) => sum + p.amount, 0);
    return (
        <div>
            <div className="card p-5 mb-4 inline-block">
                <div className="text-xs uppercase tracking-wider text-gray-500">Total încasat online</div>
                <div className="text-3xl font-serif font-bold text-[#3A322C] mt-1">{total.toFixed(2)} Lei</div>
            </div>
            <div className="card overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="bg-[#F9F7F4] text-xs uppercase tracking-wider text-gray-500">
                        <tr>
                            <th className="text-left p-3">Data</th>
                            <th className="text-left p-3">Client</th>
                            <th className="text-left p-3">Pachet</th>
                            <th className="text-right p-3">Sumă</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {payments.length === 0 && (
                            <tr><td colSpan={4} className="p-6 text-center text-gray-500">Nicio plată online încă.</td></tr>
                        )}
                        {payments.map((p) => (
                            <tr key={p.id}>
                                <td className="p-3 whitespace-nowrap">{fmtDateTime(p.paid_at || p.created_at)}</td>
                                <td className="p-3">{p.user_name}<br /><span className="text-xs text-gray-500">{p.user_email}</span></td>
                                <td className="p-3">{p.plan_name}</td>
                                <td className="p-3 text-right font-semibold whitespace-nowrap">{p.amount.toFixed(2)} {p.currency.toUpperCase()}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

// ==========================================
// Panou principal
// ==========================================
export default function AdminPanel({ currentUser, setActiveTab }) {
    const isAdmin = currentUser?.role === 'admin';
    const tabs = [
        { id: 'dashboard', label: 'Sumar' },
        { id: 'classes', label: currentUser?.role === 'instructor' ? 'Orele mele' : 'Ore & Program' },
        { id: 'users', label: isAdmin ? 'Clienți & Abonamente' : 'Clienți' },
        ...(isAdmin ? [{ id: 'payments', label: 'Plăți online' }] : []),
    ];
    const [tab, setTab] = useState('dashboard');

    if (!currentUser || !['admin', 'instructor'].includes(currentUser.role)) {
        return (
            <section className="py-24 text-center">
                <p className="text-[#6B5E55]">Această secțiune este disponibilă doar pentru administratori și instructori.</p>
                <button className="btn-primary mt-6" onClick={() => setActiveTab('acasa')}>← Înapoi</button>
            </section>
        );
    }

    return (
        <section className="py-12 bg-[#F4EFEA] min-h-[70vh]">
            <div className="max-w-6xl mx-auto px-4 sm:px-6">
                <h1 className="text-3xl font-serif font-bold text-[#3A322C]">
                    {isAdmin ? 'Panou Admin' : 'Panou Instructor'}
                </h1>
                <div className="flex gap-2 mt-6 mb-6 border-b border-[#E2DAD0]">
                    {tabs.map((t) => (
                        <button
                            key={t.id}
                            onClick={() => setTab(t.id)}
                            className={`px-4 py-2 text-sm font-semibold -mb-px border-b-2 transition ${tab === t.id
                                ? 'border-[#8C5E48] text-[#8C5E48]'
                                : 'border-transparent text-gray-500 hover:text-gray-700'}`}
                        >
                            {t.label}
                        </button>
                    ))}
                </div>
                {tab === 'dashboard' && <Dashboard />}
                {tab === 'classes' && <ClassesTab currentUser={currentUser} />}
                {tab === 'users' && <UsersTab currentUser={currentUser} />}
                {tab === 'payments' && <PaymentsTab />}
            </div>
        </section>
    );
}
