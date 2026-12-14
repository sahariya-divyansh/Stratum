/** Options accepted by every request. */
export interface RequestOptions {
  timeoutMs: number;
  headers?: Record<string, string>;
}

/** Minimal HTTP client for the shop API. */
export class ApiClient {
  constructor(private readonly baseUrl: string) {}

  /** Fetch a JSON resource. */
  async get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  private async request<T>(method: string, path: string): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, { method });
    return (await response.json()) as T;
  }
}
