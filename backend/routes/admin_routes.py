from datetime import date, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from database import get_db
from email_utils import send_email
from models import Booking, Class, Payment, Subscription, User, Waitlist
from schemas.schemas import RoleUpdate, SubscriptionCreate, SubscriptionUpdate
from security import get_current_user, require_admin, require_staff, user_to_dict

subscriptions_router = APIRouter(prefix="/api/subscriptions", tags=["Abonamente"])
users_router = APIRouter(prefix="/api/users", tags=["Utilizatori (Admin)"])
public_router = APIRouter(prefix="/api", tags=["Public"])
stats_router = APIRouter(prefix="/api/admin", tags=["Statistici (Admin)"])


def _sub_dict(s: Subscription) -> dict:
    today = date.today()
    return {
        "id": s.id,
        "user_id": s.user_id,
        "user_name": f"{s.user.prenume} {s.user.nume}" if s.user else None,
        "user_email": s.user.email if s.user else None,
        "total_credits": s.total_credits,
        "remaining_credits": s.remaining_credits,
        "expires_at": s.expires_at.isoformat(),
        "created_at": s.created_at.isoformat() if s.created_at else None,
        "is_active": s.expires_at >= today and s.remaining_credits > 0,
    }


# ---------------------------------------------------------
# ABONAMENTE
# ---------------------------------------------------------
@subscriptions_router.get("/me")
def my_subscriptions(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    subs = (
        db.query(Subscription).filter(Subscription.user_id == user.id)
        .order_by(Subscription.expires_at.desc()).all()
    )
    items = [_sub_dict(s) for s in subs]
    return {
        "active_credits": sum(s["remaining_credits"] for s in items if s["is_active"]),
        "subscriptions": items,
    }


@subscriptions_router.get("")
def list_subscriptions(user_id: int | None = None, db: Session = Depends(get_db),
                       _: User = Depends(require_admin)):
    q = db.query(Subscription)
    if user_id:
        q = q.filter(Subscription.user_id == user_id)
    return [_sub_dict(s) for s in q.order_by(Subscription.created_at.desc()).limit(500).all()]


@subscriptions_router.post("", status_code=201)
def create_subscription(data: SubscriptionCreate, background: BackgroundTasks,
                        db: Session = Depends(get_db), _: User = Depends(require_admin)):
    user = db.get(User, data.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Utilizatorul nu a fost găsit.")
    sub = Subscription(
        user_id=user.id,
        total_credits=data.total_credits,
        remaining_credits=data.total_credits,
        expires_at=date.today() + timedelta(days=data.valid_days),
    )
    db.add(sub)
    db.commit()
    db.refresh(sub)
    background.add_task(
        send_email, user.email, "Abonament activat - Zenith Studio",
        f"Salut {user.prenume},\n\nȚi-a fost activat un abonament cu {sub.total_credits} ședințe, "
        f"valabil până la {sub.expires_at.strftime('%d.%m.%Y')}.\nPoți rezerva acum din secțiunea Program.\n\n"
        "Zenith Studio",
    )
    return _sub_dict(sub)


@subscriptions_router.patch("/{sub_id}")
def update_subscription(sub_id: int, data: SubscriptionUpdate, db: Session = Depends(get_db),
                        _: User = Depends(require_admin)):
    sub = db.get(Subscription, sub_id)
    if not sub:
        raise HTTPException(status_code=404, detail="Abonamentul nu a fost găsit.")
    if data.remaining_credits is not None:
        sub.remaining_credits = data.remaining_credits
        sub.total_credits = max(sub.total_credits, data.remaining_credits)
    if data.extend_days:
        sub.expires_at = max(sub.expires_at, date.today()) + timedelta(days=data.extend_days)
    db.commit()
    return _sub_dict(sub)


@subscriptions_router.delete("/{sub_id}")
def delete_subscription(sub_id: int, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    sub = db.get(Subscription, sub_id)
    if not sub:
        raise HTTPException(status_code=404, detail="Abonamentul nu a fost găsit.")
    # Păstrăm istoricul plății, dar desfacem legătura cu abonamentul șters
    db.query(Payment).filter(Payment.subscription_id == sub.id).update(
        {"subscription_id": None}, synchronize_session=False)
    db.delete(sub)
    db.commit()
    return {"message": "Abonamentul a fost șters."}


# ---------------------------------------------------------
# UTILIZATORI (ADMIN)
# ---------------------------------------------------------
@users_router.get("")
def list_users(search: str | None = Query(None), role: str | None = None,
               db: Session = Depends(get_db), _: User = Depends(require_staff)):
    q = db.query(User)
    if search:
        like = f"%{search}%"
        q = q.filter(or_(User.nume.ilike(like), User.prenume.ilike(like), User.email.ilike(like),
                         User.phone_number.ilike(like)))
    if role:
        q = q.filter(User.role == role)
    users = q.order_by(User.nume.asc(), User.prenume.asc()).limit(500).all()

    today = date.today()
    credits = dict(
        db.query(Subscription.user_id, func.sum(Subscription.remaining_credits))
        .filter(Subscription.expires_at >= today).group_by(Subscription.user_id).all()
    )
    return [
        {**user_to_dict(u), "is_verified": bool(u.is_verified), "auth_provider": u.auth_provider,
         "active_credits": int(credits.get(u.id) or 0),
         "created_at": u.created_at.isoformat() if u.created_at else None}
        for u in users
    ]


@users_router.patch("/{user_id}/role")
def change_role(user_id: int, data: RoleUpdate, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Utilizatorul nu a fost găsit.")
    if user.id == admin.id and data.role != "admin":
        raise HTTPException(status_code=400, detail="Nu îți poți elimina propriul rol de admin.")
    if user.role in ("instructor", "admin") and data.role == "client":
        has_classes = db.query(Class).filter(Class.instructor_id == user.id,
                                             Class.start_time > datetime.now()).count()
        if has_classes:
            raise HTTPException(status_code=400,
                                detail="Utilizatorul are ore viitoare ca instructor. Reatribuie-le mai întâi.")
    user.role = data.role
    db.commit()
    return user_to_dict(user)


@users_router.patch("/{user_id}/verify")
def verify_user_manually(user_id: int, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Utilizatorul nu a fost găsit.")
    user.is_verified = 1
    user.verification_code = None
    user.verification_code_expires_at = None
    db.commit()
    return {"message": "Contul a fost verificat manual."}


# ---------------------------------------------------------
# PUBLIC: INSTRUCTORI
# ---------------------------------------------------------
@public_router.get("/instructors")
def list_instructors(db: Session = Depends(get_db)):
    instructors = db.query(User).filter(User.role == "instructor").order_by(User.prenume.asc()).all()
    now = datetime.now()
    upcoming = dict(
        db.query(Class.instructor_id, func.count(Class.id))
        .filter(Class.start_time > now).group_by(Class.instructor_id).all()
    )
    return [
        {"id": u.id, "name": f"{u.prenume} {u.nume}", "upcoming_classes": int(upcoming.get(u.id, 0))}
        for u in instructors
    ]


@public_router.get("/staff")
def list_staff(db: Session = Depends(get_db), _: User = Depends(require_staff)):
    """Instructori + admini, pentru selectorul de instructor la crearea orelor."""
    staff = db.query(User).filter(User.role.in_(("instructor", "admin"))).order_by(User.prenume.asc()).all()
    return [{"id": u.id, "name": f"{u.prenume} {u.nume}", "role": u.role} for u in staff]


# ---------------------------------------------------------
# STATISTICI
# ---------------------------------------------------------
@stats_router.get("/stats")
def stats(db: Session = Depends(get_db), _: User = Depends(require_staff)):
    now = datetime.now()
    week = now + timedelta(days=7)
    today = date.today()
    return {
        "clients": db.query(User).filter(User.role == "client").count(),
        "instructors": db.query(User).filter(User.role == "instructor").count(),
        "upcoming_classes_7d": db.query(Class).filter(Class.start_time > now, Class.start_time <= week).count(),
        "bookings_7d": db.query(Booking).join(Class, Booking.class_id == Class.id).filter(
            Booking.status == "confirmed", Class.start_time > now, Class.start_time <= week).count(),
        "waitlist_active": db.query(Waitlist).join(Class, Waitlist.class_id == Class.id).filter(
            Waitlist.status == "waiting", Class.start_time > now).count(),
        "active_subscriptions": db.query(Subscription).filter(
            Subscription.expires_at >= today, Subscription.remaining_credits > 0).count(),
    }
