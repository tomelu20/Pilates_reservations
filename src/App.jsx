import React, { useEffect, useState } from 'react';
import HomePage from '../frontend/home.jsx';
import Login from '../frontend/Login.jsx';
import Register from '../frontend/Register.jsx';
import { api, clearSession, getStoredUser, getToken, setUnauthorizedHandler } from './api.js';

export default function App() {
    const [activeTab, setActiveTabRaw] = useState('acasa');
    // Restaurăm sesiunea din localStorage, ca utilizatorul să rămână logat după refresh
    const [currentUser, setCurrentUser] = useState(() => (getToken() ? getStoredUser() : null));
    const [verifyEmail, setVerifyEmail] = useState('');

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
            {renderContent()}
        </div>
    );
}
