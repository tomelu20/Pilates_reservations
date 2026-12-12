"""Task-uri automate rulate de APScheduler."""
from datetime import datetime, timedelta

from sqlalchemy.orm import joinedload

from database import SessionLocal
from email_utils import send_email
from models import Booking, Class, Waitlist
from services import fmt_dt

REMINDER_HOURS_BEFORE = 24


def send_class_reminders():
    """Trimite remindere pentru rezervările confirmate la orele din următoarele 24h."""
    db = SessionLocal()
    try:
        now = datetime.now()
        bookings = (
            db.query(Booking)
            .options(joinedload(Booking.user), joinedload(Booking.class_session))
            .join(Class, Booking.class_id == Class.id)
            .filter(
                Booking.status == "confirmed",
                Booking.reminder_sent == 0,
                Class.start_time > now,
                Class.start_time <= now + timedelta(hours=REMINDER_HOURS_BEFORE),
            )
            .all()
        )
        for b in bookings:
            cls = b.class_session
            send_email(
                b.user.email,
                "Reminder: ai o oră programată - Zenith Studio",
                f"Salut {b.user.prenume},\n\nÎți reamintim că ai rezervare la „{cls.title}” – "
                f"{fmt_dt(cls.start_time)}.\nTe rugăm să ajungi cu 10 minute mai devreme.\n\n"
                "Dacă nu mai poți ajunge, anulează din contul tău pentru a elibera locul.\n\nZenith Studio",
            )
            b.reminder_sent = 1
            db.commit()
        if bookings:
            print(f"[Reminders] Trimise {len(bookings)} remindere.")
    except Exception as e:
        db.rollback()
        print(f"[Reminders] Eroare: {e}")
    finally:
        db.close()


def expire_past_waitlists():
    """Marchează ca anulate intrările de waitlist pentru orele care au început."""
    db = SessionLocal()
    try:
        past_ids = db.query(Class.id).filter(Class.start_time <= datetime.now())
        updated = (
            db.query(Waitlist)
            .filter(Waitlist.status == "waiting", Waitlist.class_id.in_(past_ids))
            .update({"status": "cancelled"}, synchronize_session=False)
        )
        db.commit()
        if updated:
            print(f"[Waitlist] {updated} intrări expirate.")
    except Exception as e:
        db.rollback()
        print(f"[Waitlist] Eroare: {e}")
    finally:
        db.close()
