// Client HTTP comun pentru backend-ul FastAPI.
// URL-ul se poate schimba prin variabila VITE_API_URL (ex: în fișierul .env.local).
export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

const TOKEN_KEY = 'token';
const USER_KEY = 'user';

export const getToken = () => localStorage.getItem(TOKEN_KEY);

export function saveSession(data) {
    localStorage.setItem(TOKEN_KEY, data.access_token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
}

export function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
}

export function getStoredUser() {
    try {
        return JSON.parse(localStorage.getItem(USER_KEY));
    } catch {
        return null;
    }
}

let onUnauthorized = null;
export const setUnauthorizedHandler = (fn) => {
    onUnauthorized = fn;
};

function errorMessage(data, fallback) {
    if (!data) return fallback;
    if (typeof data.detail === 'string') return data.detail;
    // Erori de validare Pydantic: listă de obiecte
    if (Array.isArray(data.detail)) {
        return data.detail.map((d) => (d.msg || '').replace(/^Value error, /, '')).join(' ');
    }
    return fallback;
}

export async function api(path, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const token = getToken();
    if (auth && token) headers.Authorization = `Bearer ${token}`;

    let response;
    try {
        response = await fetch(`${API_URL}${path}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
    } catch {
        throw new Error('Serverul nu răspunde. Verifică dacă backend-ul rulează.');
    }

    let data = null;
    try {
        data = await response.json();
    } catch {
        /* răspuns fără corp JSON */
    }

    if (!response.ok) {
        if (response.status === 401 && auth && token && onUnauthorized) onUnauthorized();
        const err = new Error(errorMessage(data, `Eroare ${response.status}`));
        err.status = response.status;
        throw err;
    }
    return data;
}

// ---- Utilitare de formatare ----
const DAY_FMT = new Intl.DateTimeFormat('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' });
const TIME_FMT = new Intl.DateTimeFormat('ro-RO', { hour: '2-digit', minute: '2-digit' });
const DATE_FMT = new Intl.DateTimeFormat('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric' });

export const fmtDay = (iso) => DAY_FMT.format(new Date(iso));
export const fmtTime = (iso) => TIME_FMT.format(new Date(iso));
export const fmtDate = (iso) => DATE_FMT.format(new Date(iso));
export const fmtDateTime = (iso) => `${fmtDay(iso)}, ${fmtTime(iso)}`;

// Pentru <input type="datetime-local">: "YYYY-MM-DDTHH:mm" în ora locală
export function toLocalInput(iso) {
    const d = iso ? new Date(iso) : new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
