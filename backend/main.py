import sys

from dotenv import load_dotenv

load_dotenv()

# Consola Windows (cp1252) nu poate afișa diacriticele românești -> evităm crash-urile la print()
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")

from contextlib import asynccontextmanager  # noqa: E402

from apscheduler.schedulers.background import BackgroundScheduler  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from config import settings  # noqa: E402
from database import engine  # noqa: E402
from models import Payment  # noqa: E402
from jobs import expire_past_waitlists, send_class_reminders  # noqa: E402
from routes.admin_routes import (  # noqa: E402
    public_router,
    stats_router,
    subscriptions_router,
    users_router,
)
from routes.auth_routes import router as auth_router  # noqa: E402
from routes.booking_routes import bookings_router, waitlist_router  # noqa: E402
from routes.class_routes import router as classes_router  # noqa: E402
from routes.payment_routes import router as payments_router  # noqa: E402

scheduler = BackgroundScheduler()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Creează tabela `payments` dacă nu există (celelalte tabele vin din tables.sql)
    Payment.__table__.create(bind=engine, checkfirst=True)
    scheduler.add_job(send_class_reminders, "interval", minutes=15, id="reminders", replace_existing=True)
    scheduler.add_job(expire_past_waitlists, "interval", minutes=30, id="waitlist_expiry", replace_existing=True)
    scheduler.start()
    print("[APScheduler] Scheduler-ul pentru remindere și waitlist a fost pornit.")

    yield

    scheduler.shutdown()
    print("[APScheduler] Scheduler-ul a fost oprit.")


app = FastAPI(title="Pilates Booking API", lifespan=lifespan)

origins = [origin.strip() for origin in settings.CORS_ORIGINS.split(",")]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(classes_router)
app.include_router(bookings_router)
app.include_router(waitlist_router)
app.include_router(subscriptions_router)
app.include_router(users_router)
app.include_router(public_router)
app.include_router(stats_router)
app.include_router(payments_router)


@app.get("/")
def root():
    return {"message": "API-ul pentru programări la orele de Pilates este activ și funcțional!"}
