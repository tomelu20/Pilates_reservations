import json
import secrets
import urllib.error
import urllib.request
from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy.orm import Session

from database import get_db
from email_utils import send_email
from models import User
from schemas.schemas import (
    GoogleAuthModel,
    ProfileUpdate,
    ResendCodeModel,
    UserLogin,
    UserRegister,
    VerifyEmailModel,
)
from security import (
    create_access_token,
    get_current_user,
    hash_password,
    user_to_dict,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["Autentificare & Înregistrare"])


def _new_code() -> str:
    return "".join(str(secrets.randbelow(10)) for _ in range(6))


def send_verification_email(to_email: str, code: str):
    send_email(
        to_email,
        "Cod de verificare - Zenith Studio",
        f"Bun venit la Zenith Studio!\n\nCodul tău de verificare este: {code}\n"
        "Acest cod este valabil 24 de ore.",
    )


def _token_response(user: User) -> dict:
    return {
        "access_token": create_access_token(user),
        "token_type": "bearer",
        "user": user_to_dict(user),
    }


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register_user(user_data: UserRegister, background: BackgroundTasks, db: Session = Depends(get_db)):
    if db.query(User).filter(User.email == user_data.email).first():
        raise HTTPException(status_code=400, detail="Acest email este deja înregistrat.")

    code = _new_code()
    new_user = User(
        nume=user_data.nume,
        prenume=user_data.prenume,
        email=user_data.email,
        password_hash=hash_password(user_data.password),
        phone_number=user_data.phone_number,
        role="client",
        is_verified=0,
        auth_provider="local",
        verification_code=code,
        verification_code_expires_at=datetime.utcnow() + timedelta(hours=24),
    )
    db.add(new_user)
    db.commit()

    background.add_task(send_verification_email, new_user.email, code)
    return {
        "message": "Utilizator înregistrat cu succes. Un cod de verificare a fost trimis pe email.",
        "email": new_user.email,
    }


@router.post("/resend-code")
def resend_code(data: ResendCodeModel, background: BackgroundTasks, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == data.email).first()
    if user and user.is_verified != 1:
        user.verification_code = _new_code()
        user.verification_code_expires_at = datetime.utcnow() + timedelta(hours=24)
        db.commit()
        background.add_task(send_verification_email, user.email, user.verification_code)
    # Răspuns identic indiferent dacă emailul există, pentru a nu expune conturile
    return {"message": "Dacă adresa există și nu este verificată, am trimis un cod nou."}


@router.post("/verify-email")
def verify_email(data: VerifyEmailModel, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == data.email).first()
    if not user:
        raise HTTPException(status_code=404, detail="Utilizatorul nu a fost găsit.")
    if user.is_verified == 1:
        return {"message": "Contul este deja verificat."}
    if not user.verification_code or user.verification_code != data.code.strip():
        raise HTTPException(status_code=400, detail="Codul de verificare este incorect.")
    if user.verification_code_expires_at and datetime.utcnow() > user.verification_code_expires_at:
        raise HTTPException(status_code=400, detail="Codul de verificare a expirat. Cere un cod nou.")

    user.is_verified = 1
    user.verification_code = None
    user.verification_code_expires_at = None
    db.commit()
    return {"message": "Contul a fost activat cu succes! Te poți autentifica."}


@router.post("/login")
def login_user(credentials: UserLogin, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == credentials.email).first()
    if user and not user.password_hash:
        raise HTTPException(
            status_code=400,
            detail="Acest cont a fost creat cu Google. Folosește butonul „Google” pentru autentificare.",
        )
    if not user or not verify_password(credentials.password, user.password_hash):
        raise HTTPException(status_code=400, detail="Email sau parolă incorectă.")
    if user.is_verified != 1:
        raise HTTPException(
            status_code=403,
            detail="Te rugăm să îți verifici adresa de email înainte de autentificare.",
        )
    return _token_response(user)


def _fetch_google_profile(access_token: str) -> dict:
    req = urllib.request.Request(
        "https://www.googleapis.com/oauth2/v3/userinfo",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            profile = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, ValueError):
        raise HTTPException(status_code=401, detail="Token Google invalid sau expirat.")
    if not profile.get("email") or not profile.get("email_verified", False):
        raise HTTPException(status_code=400, detail="Contul Google nu are un email verificat.")
    return profile


@router.post("/google")
def google_auth(data: GoogleAuthModel, db: Session = Depends(get_db)):
    profile = _fetch_google_profile(data.access_token)
    email = profile["email"].lower()
    google_id = profile["sub"]
    prenume = profile.get("given_name") or profile.get("name") or email.split("@")[0]
    nume = profile.get("family_name") or prenume

    user = db.query(User).filter(User.email == email).first()

    if not user:
        user = User(
            nume=nume,
            prenume=prenume,
            email=email,
            password_hash=None,
            phone_number="0000000000",
            role="client",
            is_verified=1,
            auth_provider="google",
            google_id=google_id,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    else:
        if user.google_id and user.google_id != google_id:
            raise HTTPException(status_code=400, detail="Contul Google nu corespunde acestui email.")
        user.google_id = google_id
        user.is_verified = 1
        db.commit()

    return _token_response(user)


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return user_to_dict(user)


@router.patch("/me")
def update_me(data: ProfileUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    for field, value in data.model_dump(exclude_none=True).items():
        setattr(user, field, value)
    db.commit()
    return user_to_dict(user)
