# Zenith Studio – Rezervări Yoga & Pilates

React + Vite (frontend) · FastAPI + SQL Server (backend)

## Funcționalități
- Înregistrare cu cod de verificare pe email, login cu parolă sau Google, JWT real
- **Program**: ore pe zile, rezervare cu credite din abonament, anulare, listă de așteptare
- **Waitlist automat**: când se eliberează un loc, primul de pe listă care are credite e rezervat automat și anunțat pe email
- Anulare cu ≥ `CANCEL_REFUND_HOURS` (implicit 12) ore înainte → creditul se returnează
- **Contul meu**: rezervări viitoare, istoric, liste de așteptare, credite, editare profil
- **Panou Admin / Instructor**: statistici, CRUD ore (inclusiv repetare săptămânală), participanți + prezență,
  utilizatori, roluri, verificare manuală, abonamente (activare, +/- credite, prelungire)
- Remindere pe email cu 24h înainte de oră (APScheduler, la fiecare 15 min)

## Rulare

### 1. Baza de date (o singură dată)
În SSMS rulează, în ordine: `backend/tables.sql`, `backend/google_auth.sql`.
După ce îți faci cont din aplicație, rulează `backend/make_admin.sql` (pune emailul tău).

### 2. Backend
```powershell
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --reload --port 8000
```
Documentație API interactivă: http://localhost:8000/docs

`backend/.env` trebuie să conțină `DATABASE_URL`, `SECRET_KEY`, `ALGORITHM`, `CORS_ORIGINS`,
și opțional `EMAIL_USER` / `EMAIL_PASSWORD` (parolă de aplicație Gmail). Fără email configurat,
mesajele (inclusiv codul de verificare) sunt afișate în consola backend-ului.

Dacă ai instalat doar ODBC Driver 18:
```
DATABASE_URL=mssql+pyodbc://localhost\SQLEXPRESS/pilates?driver=ODBC+Driver+18+for+SQL+Server&Trusted_Connection=yes&TrustServerCertificate=yes
```

### Plăți online (Stripe)
1. Creează cont gratuit pe https://stripe.com și copiază cheia **Secret key** (`sk_test_...`)
   din Developers → API keys (modul Test).
2. Pune-o în `backend/.env`: `STRIPE_SECRET_KEY=sk_test_...` și repornește backend-ul.
3. Testează cu cardul `4242 4242 4242 4242`, orice dată viitoare, orice CVC.
4. Pachetele și prețurile se modifică în `backend/plans.py`.
5. Producție: în Stripe → Developers → Webhooks adaugă `https://domeniul-tau/api/payments/webhook`
   (eveniment `checkout.session.completed`), apoi pune `STRIPE_WEBHOOK_SECRET=whsec_...`
   și `FRONTEND_URL=https://domeniul-tau`. Pentru live, folosește cheia `sk_live_...`.

Tabela `payments` se creează automat la pornirea backend-ului (vezi și `backend/payments.sql`).

### 3. Frontend
```powershell
npm install
npm run dev
```
Deschide http://localhost:5173. Pentru alt URL de backend, setează `VITE_API_URL` în `.env.local`.
