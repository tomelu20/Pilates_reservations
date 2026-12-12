import React, { useState } from 'react';
import { useGoogleLogin } from '@react-oauth/google';
import { api, saveSession } from '../src/api.js';

export default function Login({ setActiveTab, onLoginSuccess, onNeedVerification }) {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [needsVerification, setNeedsVerification] = useState(false);

    const finishLogin = (data) => {
        saveSession(data);
        if (onLoginSuccess) onLoginSuccess(data.user);
        setActiveTab(data.user.role === 'client' ? 'program' : 'admin-panel');
    };

    const goToVerification = async () => {
        try {
            await api('/api/auth/resend-code', { method: 'POST', body: { email }, auth: false });
        } catch {
            /* ignorăm: utilizatorul poate folosi codul primit anterior */
        }
        if (onNeedVerification) onNeedVerification(email);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setNeedsVerification(false);
        setLoading(true);

        try {
            const data = await api('/api/auth/login', {
                method: 'POST',
                body: { email, password },
                auth: false,
            });
            finishLogin(data);
        } catch (err) {
            setError(err.message);
            if (err.status === 403) setNeedsVerification(true);
        } finally {
            setLoading(false);
        }
    };

    const handleGoogleLogin = useGoogleLogin({
        onSuccess: async (tokenResponse) => {
            try {
                // Backend-ul verifică token-ul direct la Google și extrage emailul/numele
                const data = await api('/api/auth/google', {
                    method: 'POST',
                    body: { access_token: tokenResponse.access_token },
                    auth: false,
                });
                finishLogin(data);
            } catch (err) {
                setError(err.message);
            }
        },
        onError: () => setError('Autentificarea cu Google a eșuat.'),
    });

    return (
        <div className="min-h-screen flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-[#F4EFEA]">
            <div className="max-w-md w-full bg-white rounded-2xl shadow-lg border border-[#E2DAD0] p-8">

                {/* Logo / Brand */}
                <div className="text-center mb-6">
                    <div
                        onClick={() => setActiveTab('acasa')}
                        className="w-12 h-12 rounded-full bg-[#8C5E48] mx-auto flex items-center justify-center text-white font-serif text-xl font-bold mb-3 cursor-pointer"
                    >
                        YP
                    </div>
                    <h2 className="text-2xl font-serif font-bold text-[#3A322C]">Zenith Studio</h2>
                </div>

                {/* TAB-URI SUS: Autentificare / Devino Membru */}
                <div className="flex border-b border-gray-200 mb-6">
                    <button
                        type="button"
                        className="w-1/2 pb-3 text-sm font-semibold text-[#8C5E48] border-b-2 border-[#8C5E48] text-center"
                    >
                        Autentificare
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('devino-membru')}
                        className="w-1/2 pb-3 text-sm font-semibold text-gray-400 hover:text-gray-600 text-center transition"
                    >
                        Devino Membru
                    </button>
                </div>

                {error && (
                    <div className="mb-4 bg-red-50 border border-red-200 text-red-600 text-xs p-3 rounded-xl text-center">
                        {error}
                        {needsVerification && (
                            <button
                                type="button"
                                onClick={goToVerification}
                                className="block mx-auto mt-2 font-semibold underline text-[#8C5E48]"
                            >
                                Introdu codul de verificare
                            </button>
                        )}
                    </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label className="block text-xs font-semibold uppercase tracking-wider text-[#3A322C] mb-1">
                            Email
                        </label>
                        <input
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="w-full px-4 py-3 rounded-xl border border-[#D9CEC3] focus:outline-none focus:border-[#8C5E48] text-sm text-[#3A322C]"
                            placeholder="nume@exemplu.ro"
                        />
                    </div>

                    <div>
                        <label className="block text-xs font-semibold uppercase tracking-wider text-[#3A322C] mb-1">
                            Parolă
                        </label>
                        <input
                            type="password"
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="w-full px-4 py-3 rounded-xl border border-[#D9CEC3] focus:outline-none focus:border-[#8C5E48] text-sm text-[#3A322C]"
                            placeholder="••••••••"
                        />
                    </div>

                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full bg-[#8C5E48] hover:bg-[#734B38] text-white py-3 rounded-xl text-sm font-medium transition shadow-md disabled:opacity-50"
                    >
                        {loading ? 'Se procesează...' : 'Autentificare'}
                    </button>
                </form>

                <div className="relative my-6">
                    <div className="absolute inset-0 flex items-center">
                        <div className="w-full border-t border-gray-200" />
                    </div>
                    <div className="relative flex justify-center text-xs uppercase">
                        <span className="bg-white px-2 text-gray-400">sau continuă cu</span>
                    </div>
                </div>

                {/* Buton Google */}
                <button
                    type="button"
                    onClick={() => handleGoogleLogin()}
                    className="w-full flex items-center justify-center gap-3 bg-white border border-[#D9CEC3] hover:bg-gray-50 text-[#3A322C] py-3 rounded-xl text-sm font-medium transition shadow-sm"
                >
                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"/>
                        <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.18v3.15C3.15 21.32 7.23 24 12 24z"/>
                        <path fill="#FBBC05" d="M5.27 14.24c-.25-.72-.38-1.49-.38-2.24s.13-1.52.38-2.24V6.6H1.18C.43 8.13 0 9.87 0 12s.43 3.87 1.18 5.4l4.09-3.16z"/>
                        <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.23 0 3.15 2.68 1.18 6.6l4.09 3.15c.95-2.85 3.6-4.96 6.73-4.96z"/>
                    </svg>
                    Google
                </button>
            </div>
        </div>
    );
}