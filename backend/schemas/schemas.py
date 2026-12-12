import re
from datetime import datetime as _dt
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator

class UserRegister(BaseModel):
    nume: str = Field(..., min_length=1)
    prenume: str = Field(..., min_length=1)
    email: EmailStr
    phone_number: str
    password: str

    @field_validator('phone_number')
    @classmethod
    def validate_phone(cls, v: str) -> str:
        if not re.match(r'^\d{10}$', v):
            raise ValueError('Numărul de telefon trebuie să conțină exact 10 cifre.')
        return v

    @field_validator('password')
    @classmethod
    def validate_password_complexity(cls, v: str) -> str:
        if len(v) < 6:
            raise ValueError('Parola trebuie să conțină minim 6 caractere.')
        if not re.search(r'[A-Z]', v):
            raise ValueError('Parola trebuie să conțină cel puțin o literă mare.')
        if not re.search(r'[a-z]', v):
            raise ValueError('Parola trebuie să conțină cel puțin o literă mică.')
        if not re.search(r'[0-9]', v):
            raise ValueError('Parola trebuie să conțină cel puțin un număr.')
        if not re.search(r'[!@#$%^&*(),.?":{}|<>]', v):
            raise ValueError('Parola trebuie să conțină cel puțin un caracter special.')
        return v

class VerifyEmailModel(BaseModel):
    email: EmailStr
    code: str

class UserLogin(BaseModel):
    email: EmailStr
    password: str

class GoogleAuthModel(BaseModel):
    # Token-ul de acces primit de frontend de la Google; backend-ul îl verifică direct la Google
    access_token: str

class ResendCodeModel(BaseModel):
    email: EmailStr


# ---------------------------------------------------------
# CLASE / ȘEDINȚE
# ---------------------------------------------------------


class ClassCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    instructor_id: int
    start_time: _dt
    end_time: _dt
    capacity: int = Field(..., ge=1, le=200)
    price: float = Field(0, ge=0)

    @field_validator('end_time')
    @classmethod
    def end_after_start(cls, v, info):
        start = info.data.get('start_time')
        if start and v <= start:
            raise ValueError('Ora de final trebuie să fie după ora de început.')
        return v


class ClassUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=255)
    instructor_id: Optional[int] = None
    start_time: Optional[_dt] = None
    end_time: Optional[_dt] = None
    capacity: Optional[int] = Field(None, ge=1, le=200)
    price: Optional[float] = Field(None, ge=0)


# ---------------------------------------------------------
# REZERVĂRI / WAITLIST
# ---------------------------------------------------------
class BookingCreate(BaseModel):
    class_id: int


class WaitlistCreate(BaseModel):
    class_id: int


class AttendanceUpdate(BaseModel):
    status: Literal['confirmed', 'attended']


# ---------------------------------------------------------
# ABONAMENTE
# ---------------------------------------------------------
class SubscriptionCreate(BaseModel):
    user_id: int
    total_credits: int = Field(..., ge=1, le=500)
    valid_days: int = Field(30, ge=1, le=730)


class SubscriptionUpdate(BaseModel):
    remaining_credits: Optional[int] = Field(None, ge=0)
    extend_days: Optional[int] = Field(None, ge=1, le=730)


# ---------------------------------------------------------
# UTILIZATORI (ADMIN)
# ---------------------------------------------------------
class RoleUpdate(BaseModel):
    role: Literal['admin', 'instructor', 'client']


class ProfileUpdate(BaseModel):
    nume: Optional[str] = Field(None, min_length=1)
    prenume: Optional[str] = Field(None, min_length=1)
    phone_number: Optional[str] = None

    @field_validator('phone_number')
    @classmethod
    def validate_phone(cls, v):
        if v is not None and not re.match(r'^\d{10}$', v):
            raise ValueError('Numărul de telefon trebuie să conțină exact 10 cifre.')
        return v
