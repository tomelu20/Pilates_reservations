import React, { useEffect, useState } from 'react';
import HomePage from '../frontend/home.jsx';
import Login from '../frontend/Login.jsx';
import Register from '../frontend/Register.jsx';
import { api, clearSession, fmtDateTime, getStoredUser, getToken, setUnauthorizedHandler } from './api.js';

// Parametrii cu care Stripe ne trimite înapoi după plată (citiți o singură dată la încărcare)
const initialParams = new URLSearchParams(window.location.search);
const paymentReturn = initialParams.get('payment');
const paymentSessionId = initialParams.get('session_id');
if (paymentReturn) window.history.replaceState({}, '', window.location.pathname);

function Toast({ toast, onClose }) {
    if (!toast) return null;
    const styles = {
        success: 'bg-green-50 border-green-300 text-green-800',
        error: 'bg-red-50 border-red-300 text-red-800',
        info: 'bg-white border-[#D9CEC3] text-[#3A322C]',
    }[toast.type];
    return (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-[70] w-[min(92vw,560px)]">
            <div className={`border shadow-lg rounded-2xl p-4 text-sm flex items-start gap-3 ${styles}`}>
                <span className="flex-grow whitespace-pre-line">{toast.text}</span>
                <button onClick={onClose} className="font-bold opacity-60 hover:opacity-100" aria-label="Închide">×</button>
            </div>
        </div>
    );
}

export default function App() {
    const [activeTab, setActiveTabRaw] = useState(
        paymentReturn === 'success' ? 'program' : paymentReturn === 'cancelled' ? 'tarife' : 'acasa',
    );
    const [toast, setToast] = useState(
        paymentReturn === 'success' ? { type: 'info', text: 'Se confirmă plata...' }
            : paymentReturn === 'cancelled' ? { type: 'info', text: 'Plata a fost anulată. Nu ți-a fost retras niciun ban.' }
                : null,
    );
    // Restaurăm sesiunea din localStorage, ca utilizatorul să rămână logat după refresh
    const [currentUser, setCurrentUser] = useState(() => (getToken() ? getStoredUser() : null));
    const [verifyEmail, setVerifyEmail] = useState('');
    const [reloadKey, setReloadKey] = useState(0); // crește după plată -> paginile își reîncarcă datele

    const setActiveTab = (tab) => {
        setActiveTabRaw(tab);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handleLogout = () => {
        clearSession();
        setCurrentUser(null);
        setActiveTabRaw('acasa');
    };

    useEffect(() => {
        // Token expirat/invalid -> delogare automată
        setUnauthorizedHandler(() => {
            clearSession();
            setCurrentUser(null);
            setActiveTabRaw('login');
        });
        // Re-validăm token-ul la pornire și reîmprospătăm datele (ex: rolul schimbat de admin)
        if (getToken()) {
            api('/api/auth/me')
                .then((user) => {
                    localStorage.setItem('user', JSON.stringify(user));
                    setCurrentUser(user);
                })
                .catch(() => { /* 401 e tratat de handler; alte erori (server oprit) le ignorăm */ });
        }

        // Revenire de la Stripe după plată: confirmăm și activăm abonamentul
        if (paymentReturn === 'success' && paymentSessionId && getToken()) {
            api('/api/payments/confirm', { method: 'POST', body: { session_id: paymentSessionId } })
                .then((res) => {
                    let text = res.message;
                    try {
                        const pending = JSON.parse(sessionStorage.getItem('pendingClass'));
                        if (pending) {
                            text += `\nNu uita să rezervi „${pending.title}” – ${fmtDateTime(pending.start_time)}.`;
                            sessionStorage.removeItem('pendingClass');
                        }
                    } catch { /* ignorăm */ }
                    setToast({ type: 'success', text });
                    setReloadKey((k) => k + 1);
                })
                .catch((e) => setToast({ type: 'error', text: e.message }));
        }
    }, []);

    const renderContent = () => {
        if (activeTab === 'login') {
            return (
                <Login
                    setActiveTab={setActiveTab}
                    onLoginSuccess={setCurrentUser}
                    onNeedVerification={(email) => {
                        setVerifyEmail(email);
                        setActiveTab('register');
                    }}
                />
            );
        }
        if (activeTab === 'register' || activeTab === 'devino-membru') {
            // Trimitem onLoginSuccess și aici pentru ca Google Register să logheze instant utilizatorul
            return (
                <Register
                    key={verifyEmail || 'new'}
                    setActiveTab={(tab) => {
                        setVerifyEmail('');
                        setActiveTab(tab);
                    }}
                    onLoginSuccess={setCurrentUser}
                    verifyEmail={verifyEmail}
                />
            );
        }

        return (
            <HomePage
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                currentUser={currentUser}
                setCurrentUser={setCurrentUser}
                onLogout={handleLogout}
            />
        );
    };

    return (
        <div className="min-h-screen bg-[#FDFBF7] font-sans text-[#3A322C] flex flex-col selection:bg-[#8C5E48] selection:text-white">
            <Toast toast={toast} onClose={() => setToast(null)} />
            {/* key: re-montăm pagina după confirmarea plății ca să se reîncarce creditele */}
            <React.Fragment key={reloadKey}>
                {renderContent()}
            </React.Fragment>
        </div>
    );
}
