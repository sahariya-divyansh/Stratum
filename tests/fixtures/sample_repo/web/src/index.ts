import { ApiClient } from "./api";
import { CartService } from "./cart";

export * from "./cart";

export function bootstrap(baseUrl: string): Promise<unknown> {
  const service = new CartService(new ApiClient(baseUrl));
  return service.loadCart("current");
}
