"""Logica de business comună: credite, rezervări, waitlist."""
from datetime import date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from config import settings
from email_utils import send_email
from models import Booking, Class, Subscription, User, Waitlist

ACTIVE_BOOKING = ("confirmed", "attended")


def fmt_dt(dt: datetime) -> str:
    return dt.strftime("%d.%m.%Y, ora %H:%M")


def booked_count(db: Session, class_id: int) -> int:
    return (
        db.query(func.count(Booking.id))
        .filter(Booking.class_id == class_id, Booking.status.in_(ACTIVE_BOOKING))
        .scalar()
    )


def waiting_count(db: Session, class_id: int) -> int:
    return (
        db.query(func.count(Waitlist.id))
        .filter(Waitlist.class_id == class_id, Waitlist.status == "waiting")
        .scalar()
    )


def lock_class(db: Session, class_id: int) -> Class:
    """Încarcă ora cu lock de rând (UPDLOCK) pentru a evita supra-rezervarea concurentă."""
    cls = db.query(Class).filter(Class.id == class_id).with_for_update().first()
    if not cls:
        raise HTTPException(status_code=404, detail="Ora nu a fost găsită.")
    return cls


def usable_subscription(db: Session, user_id: int, for_date: date) -> Subscription | None:
    """Abonamentul cu credite rămase, valabil la data orei, care expiră cel mai devreme."""
    return (
        db.query(Subscription)
        .filter(
            Subscription.user_id == user_id,
            Subscription.remaining_credits > 0,
            Subscription.expires_at >= for_date,
        )
        .order_by(Subscription.expires_at.asc())
        .with_for_update()
        .first()
    )


def refund_credit(db: Session, user_id: int) -> bool:
    sub = (
        db.query(Subscription)
        .filter(
            Subscription.user_id == user_id,
            Subscription.expires_at >= date.today(),
            Subscription.remaining_credits < Subscription.total_credits,
        )
        .order_by(Subscription.expires_at.desc())
        .with_for_update()
        .first()
    )
    if not sub:
        return False
    sub.remaining_credits += 1
    return True


def active_booking(db: Session, user_id: int, class_id: int) -> Booking | None:
    return (
        db.query(Booking)
        .filter(
            Booking.user_id == user_id,
            Booking.class_id == class_id,
            Booking.status.in_(ACTIVE_BOOKING),
        )
        .first()
    )


def create_booking(db: Session, user: User, cls: Class) -> Booking:
    """Validează și creează o rezervare, consumând un credit. Nu face commit.
    `cls` trebuie să fie deja blocat cu lock_class()."""
    if cls.start_time <= datetime.now():
        raise HTTPException(status_code=400, detail="Ora a început deja sau s-a încheiat.")
    if active_booking(db, user.id, cls.id):
        raise HTTPException(status_code=400, detail="Ai deja o rezervare la această oră.")
    if booked_count(db, cls.id) >= cls.capacity:
        raise HTTPException(
            status_code=409,
            detail="Ora este completă. Te poți înscrie pe lista de așteptare.",
        )
    sub = usable_subscription(db, user.id, cls.start_time.date())
    if not sub:
        raise HTTPException(
            status_code=402,
            detail="Nu ai un abonament activ cu credite disponibile pentru data acestei ore.",
        )

    sub.remaining_credits -= 1
    booking = Booking(user_id=user.id, class_id=cls.id, status="confirmed", reminder_sent=0)
    db.add(booking)
    return booking


def promote_from_waitlist(db: Session, cls: Class) -> list[tuple[str, str]]:
    """Mută primii utilizatori eligibili de pe waitlist în rezervări cât timp există locuri.
    Returnează (email, mesaj) pentru notificări, de trimis după commit."""
    notifications: list[tuple[str, str]] = []
    if cls.start_time <= datetime.now():
        return notifications

    entries = (
        db.query(Waitlist)
        .filter(Waitlist.class_id == cls.id, Waitlist.status == "waiting")
        .order_by(Waitlist.position.asc(), Waitlist.id.asc())
        .all()
    )
    for entry in entries:
        if booked_count(db, cls.id) >= cls.capacity:
            break
        user = entry.user
        if active_booking(db, user.id, cls.id):
            entry.status = "cancelled"
            continue
        sub = usable_subscription(db, user.id, cls.start_time.date())
        if not sub:
            # Fără credite: rămâne pe listă, poate cumpăra între timp un abonament
            continue
        sub.remaining_credits -= 1
        db.add(Booking(user_id=user.id, class_id=cls.id, status="confirmed", reminder_sent=0))
        entry.status = "promoted"
        db.flush()
        notifications.append(
            (
                user.email,
                f"Salut {user.prenume},\n\nS-a eliberat un loc! Ai fost mutat(ă) de pe lista de așteptare "
                f"și ai acum o rezervare confirmată la „{cls.title}” – {fmt_dt(cls.start_time)}.\n"
                "A fost folosit un credit din abonamentul tău.\n\nTe așteptăm!\nZenith Studio",
            )
        )
    return notifications


def cancel_booking(db: Session, booking: Booking, by_staff: bool = False) -> tuple[bool, list]:
    """Anulează rezervarea, returnează creditul dacă se respectă termenul și promovează waitlist-ul.
    Returnează (credit_returnat, notificări)."""
    cls = lock_class(db, booking.class_id)
    if booking.status != "confirmed":
        raise HTTPException(status_code=400, detail="Această rezervare nu mai poate fi anulată.")
    if cls.start_time <= datetime.now() and not by_staff:
        raise HTTPException(status_code=400, detail="Nu poți anula o oră care a început deja.")

    booking.status = "cancelled"
    refunded = False
    if by_staff or cls.start_time - datetime.now() >= timedelta(hours=settings.CANCEL_REFUND_HOURS):
        refunded = refund_credit(db, booking.user_id)
    db.flush()
    notifications = promote_from_waitlist(db, cls)
    return refunded, notifications


def next_waitlist_position(db: Session, class_id: int) -> int:
    current = db.query(func.max(Waitlist.position)).filter(Waitlist.class_id == class_id).scalar()
    return (current or 0) + 1


def send_notifications(notifications: list[tuple[str, str]], subject: str = "Loc confirmat - Zenith Studio"):
    for email, body in notifications:
        send_email(email, subject, body)
