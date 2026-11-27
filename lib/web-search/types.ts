/**
 * One hit returned by a WebSearchProvider. Only `url` is guaranteed; every
 * other field is filled in when the backend reports it.
 */
export interface WebSearchSource {
  url: string;
  title?: string;
  snippet?: string;
  publishedAt?: string;
}

export interface WebSearchResult {
  sources: WebSearchSource[];
  /** True when the backend returned more hits than `maxResults` kept. */
  truncated: boolean;
}

/**
 * Minimal contract for a web-search backend. Callers (and agents) never need
 * to know which provider is behind the interface — swap implementations
 * freely: DeepSeekWebSearch, ExaWebSearch, TavilyWebSearch, ...
 */
export interface WebSearchProvider {
  search(
    query: string,
    options?: {
      maxResults?: number;
      signal?: AbortSignal;
    },
  ): Promise<WebSearchResult>;
}
