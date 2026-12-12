import smtplib
from email.message import EmailMessage

from config import settings

SMTP_SERVER = "smtp.gmail.com"
SMTP_PORT = 587


def send_email(to_email: str, subject: str, body: str) -> bool:
    """Trimite un email prin SMTP. Dacă SMTP nu e configurat sau eșuează,
    afișează mesajul în consolă (util în dezvoltare) și returnează False."""
    if not settings.EMAIL_USER or not settings.EMAIL_PASSWORD:
        print(f"[EMAIL - neconfigurat] Către: {to_email} | {subject}\n{body}", flush=True)
        return False

    msg = EmailMessage()
    msg.set_content(body)
    msg["Subject"] = subject
    msg["From"] = settings.EMAIL_USER
    msg["To"] = to_email

    try:
        with smtplib.SMTP(SMTP_SERVER, SMTP_PORT, timeout=15) as server:
            server.starttls()
            server.login(settings.EMAIL_USER, settings.EMAIL_PASSWORD)
            server.send_message(msg)
        return True
    except Exception as e:
        print(f"[EMAIL - eroare] {e}\nCătre: {to_email} | {subject}\n{body}", flush=True)
        return False
