import { ApiClient } from "./api";

export type CartId = string;

/** Loads carts from the backend. */
export class CartService {
  constructor(private readonly client: ApiClient) {}

  async loadCart(id: CartId): Promise<unknown> {
    return this.client.get(`/cart/${id}`);
  }
}

export const formatTotal = (amount: number): string => `${amount.toFixed(2)} EUR`;
