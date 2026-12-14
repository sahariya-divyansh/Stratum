"""Tax and currency formatting."""

TAX_RATE = 0.2


def apply_tax(amount: float, rate: float = TAX_RATE) -> float:
    """Return ``amount`` with sales tax added."""
    return round(amount * (1 + rate), 2)


def format_price(amount: float, currency: str = "EUR") -> str:
    """Render an amount for display, e.g. ``12.50 EUR``."""
    return f"{amount:.2f} {currency}"
