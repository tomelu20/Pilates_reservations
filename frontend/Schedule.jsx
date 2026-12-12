import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtDay, fmtTime, toLocalInput } from '../src/api.js';
import { ClassForm, Modal, cancelClassWithPrompt, emptyClass } from './AdminPanel.jsx';

const WEEKDAYS = ['Lu', 'Ma', 'Mi', 'Jo', 'Vi', 'Sâ', 'Du'];
const MONTH_FMT = new Intl.DateTimeFormat('ro-RO', { month: 'long', year: 'numeric' });

const pad = (n) => String(n).padStart(2, '0');
// Cheie de zi în ora locală: "YYYY-MM-DD" (la fel ca primele 10 caractere din start_time)
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Prima zi afișată în grilă: lunea dinaintea (sau egală cu) prima zi a lunii
function gridStart(month) {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7; // luni = 0
    return new Date(first.getFullYear(), first.getMonth(), 1 - offset);
}

function Notice({ notice, onClose }) {
    if (!notice) return null;
    const styles = notice.type === 'error'
        ? 'bg-red-50 border-red-200 text-red-700'
        : 'bg-green-50 border-green-200 text-green-700';
    return (
        <div className={`mb-6 border text-sm p-3 rounded-xl flex justify-between items-start gap-4 ${styles}`}>
            <span>{notice.text}</span>
            <button onClick={onClose} className="font-bold opacity-60 hover:opacity-100" aria-label="Închide">×</button>
        </div>
    );
}

// Culoarea "pastilei" din calendar în funcție de starea orei
function chipStyle(cls) {
    if (cls.my_booking_id) return 'bg-[#8C5E48] text-white';
    if (cls.my_waitlist_id) return 'bg-amber-100 text-amber-800';
    if (cls.is_past) return 'bg-gray-100 text-gray-400';
    if (cls.spots_left === 0) return 'bg-red-50 text-red-600';
    return 'bg-[#8C5E48]/10 text-[#5E3F30]';
}

function CalendarGrid({ month, classesByDay, selectedKey, onSelect }) {
    const start = gridStart(month);
    const todayKey = dayKey(new Date());
    const cells = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));

    return (
        <div className="card overflow-hidden">
            <div className="grid grid-cols-7 bg-[#F9F7F4] border-b border-[#EFECE6]">
                {WEEKDAYS.map((d) => (
                    <div key={d} className="py-2 text-center text-[11px] font-semibold uppercase tracking-wider text-gray-500">{d}</div>
                ))}
            </div>
            <div className="grid grid-cols-7">
                {cells.map((d) => {
                    const key = dayKey(d);
                    const items = classesByDay.get(key) || [];
                    const inMonth = d.getMonth() === month.getMonth();
                    const isSelected = key === selectedKey;
                    const isToday = key === todayKey;
                    return (
                        <button
                            key={key}
                            type="button"
                            onClick={() => onSelect(d)}
                            className={`min-h-[64px] sm:min-h-[104px] p-1 sm:p-1.5 text-left border-b border-r border-[#F1ECE6] align-top flex flex-col gap-1 transition
                                ${inMonth ? 'bg-white' : 'bg-[#FAF8F5]'}
                                ${isSelected ? 'ring-2 ring-inset ring-[#8C5E48] bg-[#8C5E48]/5' : 'hover:bg-[#F4EFEA]'}`}
                        >
                            <span className={`text-xs font-semibold w-6 h-6 flex items-center justify-center rounded-full
                                ${isToday ? 'bg-[#8C5E48] text-white' : inMonth ? 'text-[#3A322C]' : 'text-gray-300'}`}>
                                {d.getDate()}
                            </span>
                            {/* Pe ecrane mici: doar puncte; pe desktop: ora + titlul */}
                            <div className="flex flex-wrap gap-0.5 sm:hidden">
                                {items.map((c) => <span key={c.id} className={`w-1.5 h-1.5 rounded-full ${chipStyle(c).split(' ')[0]}`} />)}
                            </div>
                            <div className="hidden sm:flex flex-col gap-0.5 w-full">
                                {items.slice(0, 3).map((c) => (
                                    <span key={c.id} className={`truncate text-[10px] leading-tight px-1.5 py-0.5 rounded ${chipStyle(c)}`}>
                                        {fmtTime(c.start_time)} {c.title}
                                    </span>
                                ))}
                                {items.length > 3 && <span className="text-[10px] text-gray-500 px-1">+{items.length - 3} ore</span>}
                            </div>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

function ClassCard({ cls, currentUser, isStaff, busy, onBook, onCancel, onWaitlist, onLeaveWaitlist, onRequireLogin, onCancelClass }) {
    const full = cls.spots_left === 0;
    const isBooked = !!cls.my_booking_id;
    const isWaiting = !!cls.my_waitlist_id;
    const durationMin = Math.round((new Date(cls.end_time) - new Date(cls.start_time)) / 60000);

    let action;
    if (cls.is_past) {
        action = <span className="text-xs text-gray-400">Încheiată</span>;
    } else if (!currentUser) {
        action = <button onClick={onRequireLogin} className="btn-primary w-full">Autentifică-te pentru a rezerva</button>;
    } else if (isBooked) {
        action = <button disabled={busy} onClick={() => onCancel(cls)} className="btn-secondary w-full">Anulează rezervarea</button>;
    } else if (isWaiting) {
        action = (
            <button disabled={busy} onClick={() => onLeaveWaitlist(cls)} className="btn-secondary w-full">
                Ieși de pe listă (poz. {cls.my_waitlist_position})
            </button>
        );
    } else if (full) {
        action = <button disabled={busy} onClick={() => onWaitlist(cls)} className="btn-outline w-full">Intră pe lista de așteptare</button>;
    } else {
        action = <button disabled={busy} onClick={() => onBook(cls)} className="btn-primary w-full">Rezervă</button>;
    }

    return (
        <div className={`bg-white rounded-2xl border p-4 shadow-xs ${isBooked ? 'border-[#8C5E48]' : 'border-[#E2DAD0]'} ${cls.is_past ? 'opacity-60' : ''}`}>
            <div className="flex items-start justify-between gap-3">
                <div>
                    <div className="text-lg font-serif font-bold text-[#3A322C]">
                        {fmtTime(cls.start_time)} <span className="text-xs font-sans font-normal text-gray-500">· {durationMin} min</span>
                    </div>
                    <h3 className="font-semibold text-[#3A322C]">{cls.title}</h3>
                    <p className="text-xs text-[#6B5E55]">cu {cls.instructor_name || '—'}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                    {isBooked && <span className="bg-[#8C5E48] text-white text-[10px] px-2 py-0.5 rounded-full font-semibold uppercase">Rezervat</span>}
                    {isWaiting && <span className="bg-amber-100 text-amber-700 text-[10px] px-2 py-0.5 rounded-full font-semibold uppercase">În așteptare</span>}
                    <span className={`text-xs font-semibold ${full ? 'text-red-600' : 'text-green-700'}`}>
                        {full ? 'Complet' : `${cls.spots_left}/${cls.capacity} locuri`}
                    </span>
                    {cls.waitlist_count > 0 && <span className="text-[10px] text-gray-500">{cls.waitlist_count} în așteptare</span>}
                </div>
            </div>
            <div className="mt-3">{action}</div>
            {isStaff && !cls.is_past && (
                <button disabled={busy} onClick={() => onCancelClass(cls)} className="btn-danger w-full mt-2 border border-red-100">
                    Anulează ora (admin)
                </button>
            )}
        </div>
    );
}

export default function Schedule({ currentUser, setActiveTab }) {
    const today = new Date();
    const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
    const [selected, setSelected] = useState(today);
    const [classes, setClasses] = useState([]);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState(null);
    const [credits, setCredits] = useState(null);
    const [filter, setFilter] = useState('');
    const [staff, setStaff] = useState([]);
    const [creating, setCreating] = useState(null);
    const [noCredits, setNoCredits] = useState(null); // ora pe care a vrut s-o rezerve fără credite

    const isStaff = !!currentUser && ['admin', 'instructor'].includes(currentUser.role);

    const load = useCallback(async () => {
        try {
            const start = gridStart(month);
            const [list, subs] = await Promise.all([
                api(`/api/classes?start=${encodeURIComponent(toLocalInput(start.toISOString()))}&days=42`),
                currentUser ? api('/api/subscriptions/me') : Promise.resolve(null),
            ]);
            setClasses(list);
            setCredits(subs ? subs.active_credits : null);
        } catch (err) {
            setNotice({ type: 'error', text: err.message });
        } finally {
            setLoading(false);
        }
    }, [month, currentUser]);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        if (isStaff) api('/api/staff').then(setStaff).catch(() => {});
    }, [isStaff]);

    const changeMonth = (delta) => {
        const m = new Date(month.getFullYear(), month.getMonth() + delta, 1);
        setMonth(m);
        const now = new Date();
        setSelected(m.getMonth() === now.getMonth() && m.getFullYear() === now.getFullYear() ? now : m);
    };

    const goToday = () => {
        const now = new Date();
        setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
        setSelected(now);
    };

    const book = async (cls) => {
        setBusy(true);
        setNotice(null);
        try {
            const res = await api('/api/bookings', { method: 'POST', body: { class_id: cls.id } });
            setNotice({ type: 'success', text: res.message });
        } catch (err) {
            if (err.status === 402) {
                // Nu are abonament / ședințe disponibile -> îl îndrumăm spre cumpărare
                setNoCredits(cls);
            } else {
                setNotice({ type: 'error', text: err.message });
            }
        } finally {
            setBusy(false);
            load();
        }
    };

    const goBuy = () => {
        // Ținem minte ora dorită, ca după plată să-i amintim s-o rezerve
        sessionStorage.setItem('pendingClass', JSON.stringify({
            id: noCredits.id, title: noCredits.title, start_time: noCredits.start_time,
        }));
        setNoCredits(null);
        setActiveTab('tarife');
    };

    const run = async (fn, confirmText) => {
        if (confirmText && !window.confirm(confirmText)) return;
        setBusy(true);
        setNotice(null);
        try {
            const res = await fn();
            if (res) setNotice({ type: 'success', text: res.message });
        } catch (err) {
            setNotice({ type: 'error', text: err.message });
        } finally {
            setBusy(false);
            load();
        }
    };

    const handlers = {
        onBook: book,
        onCancel: (cls) => run(
            () => api(`/api/bookings/${cls.my_booking_id}`, { method: 'DELETE' }),
            `Anulezi rezervarea la „${cls.title}”?`,
        ),
        onWaitlist: (cls) => run(() => api('/api/waitlist', { method: 'POST', body: { class_id: cls.id } })),
        onLeaveWaitlist: (cls) => run(() => api(`/api/waitlist/${cls.my_waitlist_id}`, { method: 'DELETE' })),
        onRequireLogin: () => setActiveTab('login'),
        onCancelClass: (cls) => run(() => cancelClassWithPrompt(cls)),
    };

    const titles = useMemo(() => [...new Set(classes.map((c) => c.title))].sort(), [classes]);

    const classesByDay = useMemo(() => {
        const map = new Map();
        classes
            .filter((c) => !filter || c.title === filter)
            .forEach((c) => {
                const key = c.start_time.slice(0, 10);
                if (!map.has(key)) map.set(key, []);
                map.get(key).push(c);
            });
        return map;
    }, [classes, filter]);

    const selectedKey = dayKey(selected);
    const dayClasses = classesByDay.get(selectedKey) || [];
    const selectedIsPast = selectedKey < dayKey(new Date());
    const defaultInstructor = currentUser?.role === 'instructor'
        ? currentUser.id
        : staff.find((s) => s.role === 'instructor')?.id;

    return (
        <section className="py-12 bg-[#F4EFEA] min-h-[70vh]">
            <div className="max-w-7xl mx-auto px-4 sm:px-6">
                <div className="text-center mb-8">
                    <h1 className="text-4xl font-serif font-bold text-[#3A322C]">Program & Rezervări</h1>
                    <p className="text-[#6B5E55] mt-2">Alege o zi din calendar, apoi ora la care vrei să vii.</p>
                </div>

                <Notice notice={notice} onClose={() => setNotice(null)} />

                {currentUser && credits === 0 && !isStaff && (
                    <div className="mb-6 bg-white border border-[#8C5E48]/30 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                        <p className="text-sm text-[#3A322C]">
                            <span className="font-semibold">Nu mai ai ședințe disponibile.</span> Cumpără un abonament pentru a putea rezerva.
                        </p>
                        <button className="btn-primary shrink-0" onClick={() => setActiveTab('tarife')}>Cumpără abonament</button>
                    </div>
                )}

                {/* Bara de control */}
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div className="flex items-center gap-2">
                        <button onClick={() => changeMonth(-1)} className="w-9 h-9 rounded-full bg-white border border-[#E2DAD0] hover:bg-[#8C5E48] hover:text-white transition" aria-label="Luna anterioară">‹</button>
                        <h2 className="text-xl font-serif font-bold text-[#3A322C] capitalize w-48 text-center">{MONTH_FMT.format(month)}</h2>
                        <button onClick={() => changeMonth(1)} className="w-9 h-9 rounded-full bg-white border border-[#E2DAD0] hover:bg-[#8C5E48] hover:text-white transition" aria-label="Luna următoare">›</button>
                        <button onClick={goToday} className="ml-2 text-xs font-semibold px-3 py-2 rounded-full bg-white border border-[#E2DAD0] hover:border-[#8C5E48]">Azi</button>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <select value={filter} onChange={(e) => setFilter(e.target.value)}
                                className="px-4 py-2 rounded-xl border border-[#D9CEC3] bg-white text-sm text-[#3A322C] focus:outline-none focus:border-[#8C5E48]">
                            <option value="">Toate clasele</option>
                            {titles.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                        {currentUser && credits !== null && (
                            <div className="bg-white border border-[#E2DAD0] rounded-xl px-4 py-2 text-sm">
                                Credite: <span className="font-bold text-[#8C5E48]">{credits}</span>
                                {credits === 0 && (
                                    <button onClick={() => setActiveTab('tarife')} className="ml-2 text-xs underline text-[#8C5E48]">Vezi abonamente</button>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                    <div className="lg:col-span-2">
                        <CalendarGrid month={month} classesByDay={classesByDay} selectedKey={selectedKey}
                                      onSelect={(d) => {
                                          setSelected(d);
                                          if (d.getMonth() !== month.getMonth()) setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
                                      }} />
                        <div className="flex flex-wrap gap-4 mt-3 text-[11px] text-gray-600">
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#8C5E48]/10" /> Locuri libere</span>
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-[#8C5E48]" /> Rezervarea ta</span>
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-100" /> Listă de așteptare</span>
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-50 border border-red-100" /> Complet</span>
                        </div>
                    </div>

                    {/* Panoul zilei selectate */}
                    <aside className="lg:sticky lg:top-24">
                        <div className="flex items-center justify-between mb-3">
                            <h3 className="text-sm uppercase tracking-widest font-semibold text-[#8C5E48] capitalize">{fmtDay(selected)}</h3>
                            {isStaff && !selectedIsPast && (
                                <button className="text-xs font-semibold px-3 py-1.5 rounded-full bg-[#8C5E48] text-white hover:bg-[#734B38]"
                                        onClick={() => setCreating(emptyClass(defaultInstructor, selected))}>
                                    + Adaugă oră
                                </button>
                            )}
                        </div>
                        {loading ? (
                            <p className="text-sm text-[#6B5E55]">Se încarcă...</p>
                        ) : dayClasses.length === 0 ? (
                            <div className="card p-6 text-center text-sm text-[#6B5E55]">
                                Nicio oră programată în această zi.
                            </div>
                        ) : (
                            <div className="space-y-3">
                                {dayClasses.map((cls) => (
                                    <ClassCard key={cls.id} cls={cls} currentUser={currentUser} isStaff={isStaff} busy={busy} {...handlers} />
                                ))}
                            </div>
                        )}
                    </aside>
                </div>
            </div>

            {noCredits && (
                <Modal title="Nu mai ai ședințe disponibile" onClose={() => setNoCredits(null)}>
                    <div className="text-center space-y-4">
                        <div className="w-14 h-14 mx-auto rounded-full bg-[#8C5E48]/10 flex items-center justify-center text-2xl">🧘‍♀️</div>
                        <p className="text-[#3A322C]">
                            Pentru a rezerva <span className="font-semibold">„{noCredits.title}”</span> din{' '}
                            <span className="capitalize">{fmtDay(noCredits.start_time)}</span>, ora {fmtTime(noCredits.start_time)},
                            ai nevoie de un abonament activ cu ședințe disponibile.
                        </p>
                        <p className="text-sm text-[#6B5E55]">
                            Îți poți cumpăra un abonament online acum, iar ședințele se activează imediat după plată.
                        </p>
                        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
                            <button className="btn-primary" onClick={goBuy}>Cumpără un abonament</button>
                            <button className="btn-secondary" onClick={() => setNoCredits(null)}>Mai târziu</button>
                        </div>
                    </div>
                </Modal>
            )}

            {creating && (
                <Modal title={`Oră nouă · ${fmtDay(selected)}`} onClose={() => setCreating(null)}>
                    <ClassForm
                        initial={creating}
                        staff={staff}
                        currentUser={currentUser}
                        onCancel={() => setCreating(null)}
                        onSaved={(msg) => {
                            setCreating(null);
                            setNotice({ type: 'success', text: msg });
                            load();
                        }}
                    />
                </Modal>
            )}
        </section>
    );
}
