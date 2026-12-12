import os
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict
from functools import lru_cache

class Settings(BaseSettings):
    # --- DATABASE ---
    DATABASE_URL: str
    
    # --- AUTH / SECURITY ---
    SECRET_KEY: str
    ALGORITHM: str 
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480
    
    # --- CORS / FRONTEND ---
    CORS_ORIGINS: str

    # --- EMAIL ---
    EMAIL_USER: str = ""
    EMAIL_PASSWORD: str = ""

    # --- REGULI BUSINESS ---
    # Anularea cu cel puțin atâtea ore înainte de oră returnează creditul
    CANCEL_REFUND_HOURS: int = 12

    # --- PLĂȚI ONLINE (Stripe) ---
    STRIPE_SECRET_KEY: str = ""        # sk_test_... / sk_live_...
    STRIPE_WEBHOOK_SECRET: str = ""    # whsec_... (opțional în dezvoltare)
    PAYMENT_CURRENCY: str = "ron"
    FRONTEND_URL: str = "http://localhost:5173"

    model_config = SettingsConfigDict(
        env_file=".env", 
        env_file_encoding="utf-8",
        extra="ignore"
    )

@lru_cache()
def get_settings():
    return Settings()

settings = get_settings()