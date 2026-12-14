"""Payment gateways."""

import functools
from collections.abc import Callable
from typing import Any


def retry(times: int) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Retry the wrapped call up to ``times`` attempts on ``ConnectionError``."""

    def decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
        @functools.wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            for attempt in range(times):
                try:
                    return fn(*args, **kwargs)
                except ConnectionError:
                    if attempt == times - 1:
                        raise
            return None

        return wrapper

    return decorator


class PaymentGateway:
    """Base class for payment providers."""

    def charge(self, amount: float) -> str:
        raise NotImplementedError


class StripeGateway(PaymentGateway):
    """Charges cards through a remote API."""

    def __init__(self, api_key: str) -> None:
        self.api_key = api_key

    @retry(3)
    def charge(self, amount: float) -> str:
        return self._request("/charges", {"amount": amount})

    def _request(self, path: str, payload: dict[str, float]) -> str:
        return f"{path}:{payload['amount']}"
