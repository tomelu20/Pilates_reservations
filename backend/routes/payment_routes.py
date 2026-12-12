"""Plăți online pentru abonamente prin Stripe Checkout.

Flux:
1. Frontend -> POST /api/payments/checkout {plan_id} -> primește URL-ul paginii de plată Stripe
2. Utilizatorul plătește pe pagina Stripe (datele cardului nu ajung niciodată la noi)
3. Stripe redirecționează înapoi la FRONTEND_URL/?payment=success&session_id=...
4. Frontend -> POST /api/payments/confirm {session_id} -> verificăm la Stripe și activăm abonamentul
   (în producție, același lucru îl face și webhook-ul /api/payments/webhook)
Activarea este idempotentă: un abonament se creează o singură dată per plată.
"""
from datetime import date, datetime, timedelta

import stripe
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from email_utils import send_email
from models import Payment, Subscription, User
from plans import PLANS, PLANS_BY_ID
from security import get_current_user, require_admin

router = APIRouter(prefix="/api/payments", tags=["Plăți online"])


class CheckoutRequest(BaseModel):
    plan_id: str


class ConfirmRequest(BaseModel):
    session_id: str


def _stripe_ready():
    if not settings.STRIPE_SECRET_KEY:
        raise HTTPException(
            status_code=503,
            detail="Plata online nu este configurată încă. Te rugăm să contactezi studioul.",
        )
    stripe.api_key = settings.STRIPE_SECRET_KEY


def _payment_dict(p: Payment) -> dict:
    return {
        "id": p.id,
        "user_id": p.user_id,
        "user_name": f"{p.user.prenume} {p.user.nume}" if p.user else None,
        "user_email": p.user.email if p.user else None,
        "plan_name": p.plan_name,
        "credits": p.credits,
        "amount": float(p.amount),
        "currency": p.currency,
        "status": p.status,
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "paid_at": p.paid_at.isoformat() if p.paid_at else None,
    }


def fulfill_checkout_session(db: Session, session) -> tuple[Payment | None, bool]:
    """Activează abonamentul pentru o sesiune Stripe plătită.
    Returnează (plata, activat_acum). Sigur la apeluri repetate (confirm + webhook)."""
    if hasattr(session, "to_dict"):  # StripeObject (SDK >= 13) nu mai este dict
        session = session.to_dict()
    payment = (
        db.query(Payment)
        .filter(Payment.stripe_session_id == session["id"])
        .with_for_update()
        .first()
    )
    if payment is None:
        return None, False
    if payment.status == "paid":
        return payment, False
    if session.get("payment_status") != "paid":
        if session.get("status") == "expired":
            payment.status = "expired"
            db.commit()
        return payment, False

    sub = Subscription(
        user_id=payment.user_id,
        total_credits=payment.credits,
        remaining_credits=payment.credits,
        expires_at=date.today() + timedelta(days=payment.valid_days),
    )
    db.add(sub)
    db.flush()
    payment.subscription_id = sub.id
    payment.status = "paid"
    payment.paid_at = datetime.now()
    db.commit()
    db.refresh(payment)
    return payment, True


def _receipt_email(payment: Payment) -> tuple[str, str, str]:
    """Construiește emailul de confirmare cât timp sesiunea DB e încă deschisă."""
    user = payment.user
    sub = payment.subscription
    return (
        user.email,
        "Plată confirmată - abonament activat - Zenith Studio",
        f"Salut {user.prenume},\n\nÎți mulțumim! Plata de {float(payment.amount):.2f} "
        f"{payment.currency.upper()} pentru „{payment.plan_name}” a fost confirmată.\n\n"
        f"Ai acum {payment.credits} ședințe disponibile, valabile până la "
        f"{sub.expires_at.strftime('%d.%m.%Y')}.\nPoți rezerva din secțiunea Program.\n\nZenith Studio",
    )


@router.get("/plans")
def list_plans():
    return {
        "currency": settings.PAYMENT_CURRENCY,
        "online_enabled": bool(settings.STRIPE_SECRET_KEY),
        "plans": PLANS,
    }


@router.post("/checkout")
def create_checkout(data: CheckoutRequest, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    plan = PLANS_BY_ID.get(data.plan_id)
    if not plan:
        raise HTTPException(status_code=404, detail="Pachetul selectat nu există.")
    _stripe_ready()

    frontend = settings.FRONTEND_URL.rstrip("/")
    try:
        session = stripe.checkout.Session.create(
            mode="payment",
            customer_email=user.email,
            client_reference_id=str(user.id),
            line_items=[{
                "quantity": 1,
                "price_data": {
                    "currency": settings.PAYMENT_CURRENCY,
                    "unit_amount": int(round(plan["price"] * 100)),
                    "product_data": {
                        "name": f"Abonament {plan['name']}",
                        "description": f"{plan['credits']} ședințe, valabil {plan['valid_days']} zile",
                    },
                },
            }],
            metadata={"user_id": str(user.id), "plan_id": plan["id"]},
            success_url=f"{frontend}/?payment=success&session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{frontend}/?payment=cancelled",
        )
    except stripe.StripeError as e:
        print(f"[Stripe] Eroare la crearea sesiunii: {e}", flush=True)
        raise HTTPException(status_code=502, detail="Nu am putut iniția plata. Încearcă din nou.")

    # Salvăm plata abia după ce Stripe a creat sesiunea (stripe_session_id e UNIQUE)
    db.add(Payment(
        user_id=user.id,
        plan_id=plan["id"],
        plan_name=plan["name"],
        credits=plan["credits"],
        valid_days=plan["valid_days"],
        amount=plan["price"],
        currency=settings.PAYMENT_CURRENCY,
        status="pending",
        stripe_session_id=session["id"],
    ))
    db.commit()
    return {"checkout_url": session["url"]}


@router.post("/confirm")
def confirm_payment(data: ConfirmRequest, background: BackgroundTasks,
                    db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _stripe_ready()
    payment = db.query(Payment).filter(Payment.stripe_session_id == data.session_id).first()
    if not payment or payment.user_id != user.id:
        raise HTTPException(status_code=404, detail="Plata nu a fost găsită.")
    if payment.status == "paid":
        return {"status": "paid", "message": "Abonamentul tău este deja activ.", "credits": payment.credits}

    try:
        session = stripe.checkout.Session.retrieve(data.session_id)
    except stripe.StripeError:
        raise HTTPException(status_code=502, detail="Nu am putut verifica plata. Reîncarcă pagina.")

    payment, activated = fulfill_checkout_session(db, session)
    if payment.status != "paid":
        raise HTTPException(status_code=402, detail="Plata nu a fost finalizată.")
    if activated:
        background.add_task(send_email, *_receipt_email(payment))
    return {
        "status": "paid",
        "message": f"Plata a fost confirmată! Ai primit {payment.credits} ședințe. Acum poți rezerva.",
        "credits": payment.credits,
    }


@router.post("/webhook", include_in_schema=False)
async def stripe_webhook(request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    """Primește evenimente de la Stripe (recomandat în producție: funcționează chiar dacă
    utilizatorul închide pagina înainte de redirecționare)."""
    if not settings.STRIPE_WEBHOOK_SECRET:
        raise HTTPException(status_code=503, detail="Webhook neconfigurat.")
    payload = await request.body()
    try:
        event = stripe.Webhook.construct_event(
            payload, request.headers.get("stripe-signature", ""), settings.STRIPE_WEBHOOK_SECRET
        )
    except (ValueError, stripe.SignatureVerificationError):
        raise HTTPException(status_code=400, detail="Semnătură invalidă.")

    if event["type"] in ("checkout.session.completed", "checkout.session.async_payment_succeeded",
                         "checkout.session.expired"):
        payment, activated = fulfill_checkout_session(db, event["data"]["object"])
        if activated:
            background.add_task(send_email, *_receipt_email(payment))
    return {"received": True}


@router.get("/me")
def my_payments(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    payments = (
        db.query(Payment)
        .filter(Payment.user_id == user.id, Payment.status == "paid")
        .order_by(Payment.created_at.desc())
        .all()
    )
    return [_payment_dict(p) for p in payments]


@router.get("")
def all_payments(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    payments = (
        db.query(Payment).filter(Payment.status == "paid")
        .order_by(Payment.paid_at.desc()).limit(500).all()
    )
    return [_payment_dict(p) for p in payments]
