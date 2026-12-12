"""Pachetele de abonament care pot fi cumpărate online.
Modifică aici prețurile / numărul de ședințe; frontend-ul le preia automat."""

PLANS = [
    {
        "id": "pack4",
        "name": "Start – 4 ședințe",
        "description": "Ideal pentru început: o oră pe săptămână.",
        "credits": 4,
        "valid_days": 30,
        "price": 149.00,
    },
    {
        "id": "pack8",
        "name": "Regular – 8 ședințe",
        "description": "Două ore pe săptămână, cel mai ales pachet.",
        "credits": 8,
        "valid_days": 30,
        "price": 219.00,
        "popular": True,
    },
    {
        "id": "pack12",
        "name": "Intens – 12 ședințe",
        "description": "Trei ore pe săptămână, valabil 45 de zile.",
        "credits": 12,
        "valid_days": 45,
        "price": 289.00,
    },
    {
        "id": "full30",
        "name": "Full Access – 30 ședințe",
        "description": "Practic nelimitat: până la o oră pe zi, 30 de zile.",
        "credits": 30,
        "valid_days": 30,
        "price": 349.00,
    },
]

PLANS_BY_ID = {p["id"]: p for p in PLANS}
