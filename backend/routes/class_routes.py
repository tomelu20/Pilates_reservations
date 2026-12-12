from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from database import get_db
from models import Booking, Class, User, Waitlist
from schemas.schemas import ClassCreate, ClassUpdate
from security import get_optional_user, require_staff
from services import (
    ACTIVE_BOOKING,
    fmt_dt,
    lock_class,
    promote_from_waitlist,
    refund_credit,
    send_notifications,
)

router = APIRouter(prefix="/api/classes", tags=["Clase / Ședințe"])


def _class_dict(cls: Class, booked: int, waiting: int, user: User | None = None,
                my_booking: Booking | None = None, my_wait: Waitlist | None = None) -> dict:
    data = {
        "id": cls.id,
        "title": cls.title,
        "instructor_id": cls.instructor_id,
        "instructor_name": f"{cls.instructor.prenume} {cls.instructor.nume}" if cls.instructor else None,
        "start_time": cls.start_time.isoformat(),
        "end_time": cls.end_time.isoformat(),
        "capacity": cls.capacity,
        "price": float(cls.price or 0),
        "booked": booked,
        "spots_left": max(cls.capacity - booked, 0),
        "waitlist_count": waiting,
        "is_past": cls.start_time <= datetime.now(),
    }
    if user is not None:
        data["my_booking_id"] = my_booking.id if my_booking else None
        data["my_waitlist_id"] = my_wait.id if my_wait else None
        data["my_waitlist_position"] = None
    return data


def _counts(db: Session, class_ids: list[int]):
    if not class_ids:
        return {}, {}
    booked = dict(
        db.query(Booking.class_id, func.count(Booking.id))
        .filter(Booking.class_id.in_(class_ids), Booking.status.in_(ACTIVE_BOOKING))
        .group_by(Booking.class_id)
        .all()
    )
    waiting = dict(
        db.query(Waitlist.class_id, func.count(Waitlist.id))
        .filter(Waitlist.class_id.in_(class_ids), Waitlist.status == "waiting")
        .group_by(Waitlist.class_id)
        .all()
    )
    return booked, waiting


def _serialize_many(db: Session, classes: list[Class], user: User | None) -> list[dict]:
    ids = [c.id for c in classes]
    booked, waiting = _counts(db, ids)
    my_bookings, my_waits = {}, {}
    if user and ids:
        for b in db.query(Booking).filter(
            Booking.user_id == user.id, Booking.class_id.in_(ids), Booking.status.in_(ACTIVE_BOOKING)
        ):
            my_bookings[b.class_id] = b
        for w in db.query(Waitlist).filter(
            Waitlist.user_id == user.id, Waitlist.class_id.in_(ids), Waitlist.status == "waiting"
        ):
            my_waits[w.class_id] = w

    result = []
    for c in classes:
        item = _class_dict(c, booked.get(c.id, 0), waiting.get(c.id, 0), user,
                           my_bookings.get(c.id), my_waits.get(c.id))
        if user and c.id in my_waits:
            mine = my_waits[c.id]
            item["my_waitlist_position"] = (
                db.query(func.count(Waitlist.id))
                .filter(
                    Waitlist.class_id == c.id,
                    Waitlist.status == "waiting",
                    Waitlist.position <= mine.position,
                )
                .scalar()
            )
        result.append(item)
    return result


@router.get("")
def list_classes(
    start: datetime | None = Query(None, description="Implicit: acum"),
    days: int = Query(14, ge=1, le=120),
    include_past: bool = False,
    instructor_id: int | None = None,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    start = start or (datetime.now() - timedelta(days=1) if include_past else datetime.now())
    q = (
        db.query(Class)
        .options(joinedload(Class.instructor))
        .filter(Class.start_time >= start, Class.start_time < start + timedelta(days=days))
    )
    if instructor_id:
        q = q.filter(Class.instructor_id == instructor_id)
    classes = q.order_by(Class.start_time.asc()).all()
    return _serialize_many(db, classes, user)


@router.get("/{class_id}")
def get_class(class_id: int, db: Session = Depends(get_db), user: User | None = Depends(get_optional_user)):
    cls = db.query(Class).options(joinedload(Class.instructor)).filter(Class.id == class_id).first()
    if not cls:
        raise HTTPException(status_code=404, detail="Ora nu a fost găsită.")
    return _serialize_many(db, [cls], user)[0]


def _validate_instructor(db: Session, instructor_id: int):
    inst = db.get(User, instructor_id)
    if not inst or inst.role not in ("instructor", "admin"):
        raise HTTPException(status_code=400, detail="Instructorul selectat nu este valid.")


@router.post("", status_code=201)
def create_class(data: ClassCreate, db: Session = Depends(get_db), staff: User = Depends(require_staff)):
    if staff.role == "instructor" and data.instructor_id != staff.id:
        raise HTTPException(status_code=403, detail="Poți crea ore doar pentru tine.")
    _validate_instructor(db, data.instructor_id)
    cls = Class(**data.model_dump())
    db.add(cls)
    db.commit()
    db.refresh(cls)
    return _serialize_many(db, [cls], None)[0]


@router.put("/{class_id}")
def update_class(class_id: int, data: ClassUpdate, background: BackgroundTasks,
                 db: Session = Depends(get_db), staff: User = Depends(require_staff)):
    cls = lock_class(db, class_id)
    if staff.role == "instructor" and cls.instructor_id != staff.id:
        raise HTTPException(status_code=403, detail="Poți modifica doar orele tale.")

    changes = data.model_dump(exclude_none=True)
    if "instructor_id" in changes:
        if staff.role == "instructor" and changes["instructor_id"] != staff.id:
            raise HTTPException(status_code=403, detail="Nu poți atribui ora altui instructor.")
        _validate_instructor(db, changes["instructor_id"])

    start = changes.get("start_time", cls.start_time)
    end = changes.get("end_time", cls.end_time)
    if end <= start:
        raise HTTPException(status_code=400, detail="Ora de final trebuie să fie după ora de început.")

    booked = db.query(func.count(Booking.id)).filter(
        Booking.class_id == cls.id, Booking.status.in_(ACTIVE_BOOKING)
    ).scalar()
    if changes.get("capacity") is not None and changes["capacity"] < booked:
        raise HTTPException(
            status_code=400,
            detail=f"Capacitatea nu poate fi mai mică decât numărul de rezervări existente ({booked}).",
        )

    for field, value in changes.items():
        setattr(cls, field, value)
    db.flush()
    notifications = promote_from_waitlist(db, cls)  # dacă a crescut capacitatea
    db.commit()
    background.add_task(send_notifications, notifications)
    return get_class(class_id, db, None)


@router.delete("/{class_id}")
def cancel_class(class_id: int, background: BackgroundTasks,
                 reason: str | None = Query(None, max_length=500, description="Motivul anulării (apare în email)"),
                 db: Session = Depends(get_db), staff: User = Depends(require_staff)):
    """Anulează (șterge) ora: rezervările sunt anulate, creditele returnate, iar toți cei
    înscriși sau aflați pe lista de așteptare primesc email că ședința nu mai are loc."""
    cls = lock_class(db, class_id)
    if staff.role == "instructor" and cls.instructor_id != staff.id:
        raise HTTPException(status_code=403, detail="Poți anula doar orele tale.")

    is_future = cls.start_time > datetime.now()
    reason_text = f"\nMotiv: {reason.strip()}\n" if reason and reason.strip() else ""
    header = (f"ora „{cls.title}” programată {fmt_dt(cls.start_time)}"
              f"{' cu ' + cls.instructor.prenume + ' ' + cls.instructor.nume if cls.instructor else ''}")

    notifications = []
    for b in db.query(Booking).filter(Booking.class_id == cls.id).all():
        if b.status == "confirmed" and is_future:
            refunded = refund_credit(db, b.user_id)
            notifications.append((
                b.user.email,
                f"Salut {b.user.prenume},\n\nNe pare rău să te anunțăm că {header} a fost ANULATĂ "
                f"și ședința respectivă NU va mai avea loc.\n{reason_text}\n"
                + ("Creditul folosit pentru rezervare ți-a fost returnat în abonament.\n"
                   if refunded else "")
                + "Poți rezerva o altă oră din secțiunea Program a site-ului.\n\n"
                  "Ne cerem scuze pentru neplăcere,\nZenith Studio",
            ))
        db.delete(b)

    if is_future:
        for w in db.query(Waitlist).filter(Waitlist.class_id == cls.id, Waitlist.status == "waiting").all():
            notifications.append((
                w.user.email,
                f"Salut {w.user.prenume},\n\nTe anunțăm că {header}, pentru care erai pe lista de așteptare, "
                f"a fost ANULATĂ și nu va mai avea loc.\n{reason_text}\nZenith Studio",
            ))
    db.query(Waitlist).filter(Waitlist.class_id == cls.id).delete(synchronize_session=False)
    db.delete(cls)
    db.commit()
    background.add_task(send_notifications, notifications, "Oră anulată - Zenith Studio")
    return {
        "message": f"Ora a fost anulată. {len(notifications)} persoane au fost anunțate pe email."
        if notifications else "Ora a fost anulată.",
        "notified": len(notifications),
    }


@router.get("/{class_id}/attendees")
def class_attendees(class_id: int, db: Session = Depends(get_db), staff: User = Depends(require_staff)):
    cls = db.get(Class, class_id)
    if not cls:
        raise HTTPException(status_code=404, detail="Ora nu a fost găsită.")
    if staff.role == "instructor" and cls.instructor_id != staff.id:
        raise HTTPException(status_code=403, detail="Poți vedea doar participanții orelor tale.")

    bookings = (
        db.query(Booking).options(joinedload(Booking.user))
        .filter(Booking.class_id == class_id).order_by(Booking.booked_at.asc()).all()
    )
    waitlist = (
        db.query(Waitlist).options(joinedload(Waitlist.user))
        .filter(Waitlist.class_id == class_id, Waitlist.status == "waiting")
        .order_by(Waitlist.position.asc()).all()
    )

    def person(u: User):
        return {"user_id": u.id, "name": f"{u.prenume} {u.nume}", "email": u.email, "phone": u.phone_number}

    return {
        "bookings": [
            {"id": b.id, "status": b.status, "booked_at": b.booked_at.isoformat() if b.booked_at else None,
             **person(b.user)}
            for b in bookings
        ],
        "waitlist": [{"id": w.id, "position": i + 1, **person(w.user)} for i, w in enumerate(waitlist)],
    }
