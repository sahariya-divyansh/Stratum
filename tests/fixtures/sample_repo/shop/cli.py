"""Command-line entry point."""

from shop.cart import Cart, checkout
from shop.models import DiscountedItem, Item
from shop.payment import StripeGateway


def main() -> None:
    cart = Cart()
    cart.add(Item("book", 12.0))
    cart.add(DiscountedItem("lamp", 40.0, discount=0.25))
    print(checkout(cart, StripeGateway("sk_test")))


if __name__ == "__main__":
    main()
