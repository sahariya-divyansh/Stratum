"""Catalogue items."""

from dataclasses import dataclass


@dataclass
class Item:
    """A product line in a cart."""

    name: str
    price: float
    quantity: int = 1

    def total(self) -> float:
        """Price times quantity, before tax."""
        return self.price * self.quantity


class DiscountedItem(Item):
    """An item sold at a percentage discount."""

    def __init__(self, name: str, price: float, discount: float, quantity: int = 1) -> None:
        super().__init__(name, price, quantity)
        self.discount = discount

    def total(self) -> float:
        base = super().total()
        return base * (1 - self.discount)
