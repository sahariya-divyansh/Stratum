"""Shopping cart aggregation and checkout."""

from shop.models import Item
from shop.payment import PaymentGateway
from shop.pricing import apply_tax, format_price


class Cart:
    """Collects items and computes tax-inclusive totals."""

    def __init__(self) -> None:
        self.items: list[Item] = []

    def add(self, item: Item) -> None:
        self.items.append(item)

    def subtotal(self) -> float:
        """Sum of item totals before tax."""
        return sum(item.total() for item in self.items)

    def total(self) -> float:
        """Tax-inclusive total."""
        return apply_tax(self.subtotal())


def checkout(cart: Cart, gateway: PaymentGateway) -> str:
    """Charge the cart total through ``gateway`` and return a receipt line."""
    amount = cart.total()
    reference = gateway.charge(amount)
    return f"paid {format_price(amount)} ({reference})"
