from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload

from config import settings
from database import get_db
from email_utils import send_email
from models import Booking, Class, User, Waitlist
from schemas.schemas import AttendanceUpdate, BookingCreate, WaitlistCreate
from security import get_current_user, require_staff
from services import (
    active_booking,
    booked_count,
    cancel_booking,
    create_booking,
    fmt_dt,
    lock_class,
    next_waitlist_position,
    send_notifications,
)

bookings_router = APIRouter(prefix="/api/bookings", tags=["Rezervări"])
waitlist_router = APIRouter(prefix="/api/waitlist", tags=["Listă de așteptare"])


def _class_summary(cls: Class) -> dict:
    return {
        "class_id": cls.id,
        "title": cls.title,
        "start_time": cls.start_time.isoformat(),
        "end_time": cls.end_time.isoformat(),
        "instructor_name": f"{cls.instructor.prenume} {cls.instructor.nume}" if cls.instructor else None,
    }


# ---------------------------------------------------------
# REZERVĂRI
# ---------------------------------------------------------
@bookings_router.post("", status_code=201)
def book_class(data: BookingCreate, background: BackgroundTasks,
               db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    cls = lock_class(db, data.class_id)
    booking = create_booking(db, user, cls)
    # Dacă era pe waitlist pentru această oră, îl scoatem
    db.query(Waitlist).filter(
        Waitlist.user_id == user.id, Waitlist.class_id == cls.id, Waitlist.status == "waiting"
    ).update({"status": "cancelled"}, synchronize_session=False)
    db.commit()
    db.refresh(booking)

    background.add_task(
        send_email, user.email, "Rezervare confirmată - Zenith Studio",
        f"Salut {user.prenume},\n\nRezervarea ta la „{cls.title}” – {fmt_dt(cls.start_time)} este confirmată.\n"
        f"Poți anula gratuit cu cel puțin {settings.CANCEL_REFUND_HOURS} ore înainte.\n\nZenith Studio",
    )
    return {"message": "Rezervare confirmată!", "booking_id": booking.id}


@bookings_router.get("/me")
def my_bookings(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    bookings = (
        db.query(Booking)
        .options(joinedload(Booking.class_session).joinedload(Class.instructor))
        .join(Class, Booking.class_id == Class.id)
        .filter(Booking.user_id == user.id)
        .order_by(Class.start_time.desc())
        .all()
    )
    now = datetime.now()
    return [
        {
            "id": b.id,
            "status": b.status,
            "booked_at": b.booked_at.isoformat() if b.booked_at else None,
            "is_past": b.class_session.start_time <= now,
            "can_cancel": b.status == "confirmed" and b.class_session.start_time > now,
            "refundable": (b.class_session.start_time - now).total_seconds()
            >= settings.CANCEL_REFUND_HOURS * 3600,
            **_class_summary(b.class_session),
        }
        for b in bookings
    ]


@bookings_router.delete("/{booking_id}")
def cancel_my_booking(booking_id: int, background: BackgroundTasks,
                      db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    booking = db.get(Booking, booking_id)
    if not booking:
        raise HTTPException(status_code=404, detail="Rezervarea nu a fost găsită.")
    is_staff = user.role in ("admin", "instructor")
    if booking.user_id != user.id and not is_staff:
        raise HTTPException(status_code=403, detail="Nu poți anula rezervarea altcuiva.")
    if is_staff and booking.user_id != user.id and user.role == "instructor" \
            and booking.class_session.instructor_id != user.id:
        raise HTTPException(status_code=403, detail="Poți gestiona doar orele tale.")

    refunded, notifications = cancel_booking(db, booking, by_staff=is_staff and booking.user_id != user.id)
    db.commit()
    background.add_task(send_notifications, notifications)
    msg = "Rezervarea a fost anulată."
    msg += " Creditul a fost returnat." if refunded else \
        f" Creditul nu a fost returnat (anulare cu mai puțin de {settings.CANCEL_REFUND_HOURS} ore înainte)."
    return {"message": msg, "refunded": refunded}


@bookings_router.patch("/{booking_id}/attendance")
def mark_attendance(booking_id: int, data: AttendanceUpdate,
                    db: Session = Depends(get_db), staff: User = Depends(require_staff)):
    booking = db.get(Booking, booking_id)
    if not booking:
        raise HTTPException(status_code=404, detail="Rezervarea nu a fost găsită.")
    if staff.role == "instructor" and booking.class_session.instructor_id != staff.id:
        raise HTTPException(status_code=403, detail="Poți gestiona doar orele tale.")
    if booking.status == "cancelled":
        raise HTTPException(status_code=400, detail="Rezervarea este anulată.")
    booking.status = data.status
    db.commit()
    return {"message": "Prezența a fost actualizată.", "status": booking.status}


# ---------------------------------------------------------
# LISTĂ DE AȘTEPTARE
# ---------------------------------------------------------
@waitlist_router.post("", status_code=201)
def join_waitlist(data: WaitlistCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    cls = lock_class(db, data.class_id)
    if cls.start_time <= datetime.now():
        raise HTTPException(status_code=400, detail="Ora a început deja.")
    if active_booking(db, user.id, cls.id):
        raise HTTPException(status_code=400, detail="Ai deja o rezervare la această oră.")
    if booked_count(db, cls.id) < cls.capacity:
        raise HTTPException(status_code=400, detail="Mai sunt locuri libere – poți rezerva direct.")
    existing = db.query(Waitlist).filter(
        Waitlist.user_id == user.id, Waitlist.class_id == cls.id, Waitlist.status == "waiting"
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="Ești deja pe lista de așteptare.")

    entry = Waitlist(user_id=user.id, class_id=cls.id, position=next_waitlist_position(db, cls.id),
                     status="waiting")
    db.add(entry)
    db.commit()
    ahead = db.query(Waitlist).filter(
        Waitlist.class_id == cls.id, Waitlist.status == "waiting", Waitlist.position < entry.position
    ).count()
    return {
        "message": f"Ai fost adăugat(ă) pe lista de așteptare (poziția {ahead + 1}). "
                   "Vei fi rezervat(ă) automat dacă se eliberează un loc și ai credite disponibile.",
        "waitlist_id": entry.id,
        "position": ahead + 1,
    }


@waitlist_router.get("/me")
def my_waitlist(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    entries = (
        db.query(Waitlist)
        .options(joinedload(Waitlist.class_session).joinedload(Class.instructor))
        .join(Class, Waitlist.class_id == Class.id)
        .filter(Waitlist.user_id == user.id, Waitlist.status == "waiting", Class.start_time > datetime.now())
        .order_by(Class.start_time.asc())
        .all()
    )
    result = []
    for w in entries:
        ahead = db.query(Waitlist).filter(
            Waitlist.class_id == w.class_id, Waitlist.status == "waiting", Waitlist.position < w.position
        ).count()
        result.append({"id": w.id, "position": ahead + 1, **_class_summary(w.class_session)})
    return result


@waitlist_router.delete("/{waitlist_id}")
def leave_waitlist(waitlist_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    entry = db.get(Waitlist, waitlist_id)
    if not entry or (entry.user_id != user.id and user.role != "admin"):
        raise HTTPException(status_code=404, detail="Înregistrarea nu a fost găsită.")
    if entry.status != "waiting":
        raise HTTPException(status_code=400, detail="Nu mai ești pe lista de așteptare.")
    entry.status = "cancelled"
    db.commit()
    return {"message": "Ai fost scos(ă) de pe lista de așteptare."}
