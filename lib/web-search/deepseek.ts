import type {
  WebSearchProvider,
  WebSearchResult,
  WebSearchSource,
} from "./types";

/**
 * DeepSeek's server-side web search, reached through the Anthropic-compatible
 * Messages API. There is no dedicated /search endpoint: the DeepSeek model
 * invokes the native `web_search_20250305` tool server-side, and the hits come
 * back as `web_search_tool_result` blocks inside the same message response.
 *
 * Note the base URL differs from the plain chat API:
 *   plain LLM:  https://api.deepseek.com
 *   web search: https://api.deepseek.com/anthropic/v1
 */
export interface DeepSeekWebSearchOptions {
  apiKey: string;
  /** Defaults to https://api.deepseek.com */
  baseUrl?: string;
  /** Defaults to "deepseek-v4-flash" */
  model?: string;
  /** Defaults to 5 */
  maxUses?: number;
  /** Defaults to 4096 */
  maxTokens?: number;
}

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-v4-flash";
const DEFAULT_MAX_USES = 5;
const DEFAULT_MAX_TOKENS = 4096;
const ANTHROPIC_VERSION = "2023-06-01";
const SEARCH_TOOL_TYPE = "web_search_20250305";
const SEARCH_TOOL_NAME = "web_search";

/** One hit inside a `web_search_tool_result` block. */
interface DeepSeekSearchHit {
  type?: string;
  url?: string;
  title?: string;
  page_age?: string;
}

/** The block DeepSeek emits for each server-side web_search tool use. */
interface DeepSeekToolResultBlock {
  type: string;
  content?: DeepSeekSearchHit | DeepSeekSearchHit[];
  result?: DeepSeekSearchHit | DeepSeekSearchHit[];
}

/** A text block carrying `citations` — the source of the snippet text. */
interface DeepSeekCitation {
  url?: string;
  cited_text?: string;
}

interface DeepSeekTextBlock {
  type: "text";
  text?: string;
  citations?: DeepSeekCitation[];
}

type DeepSeekContentBlock =
  | DeepSeekTextBlock
  | DeepSeekToolResultBlock
  | { type: string; [key: string]: unknown };

interface DeepSeekMessagesResponse {
  content?: DeepSeekContentBlock[];
  [key: string]: unknown;
}

export class DeepSeekWebSearch implements WebSearchProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly maxUses: number;
  private readonly maxTokens: number;

  constructor(options: DeepSeekWebSearchOptions) {
    if (!options.apiKey) {
      throw new Error("DeepSeekWebSearch: apiKey is required");
    }
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.model = options.model ?? DEFAULT_MODEL;
    this.maxUses = options.maxUses ?? DEFAULT_MAX_USES;
    this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  }

  async search(
    query: string,
    options: { maxResults?: number; signal?: AbortSignal } = {},
  ): Promise<WebSearchResult> {
    const { maxResults, signal } = options;

    const response = await fetch(`${this.baseUrl}/anthropic/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        Authorization: `Bearer ${this.apiKey}`,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: this.maxTokens,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `Perform a web search for the query: ${query}`,
              },
            ],
          },
        ],
        tools: [
          {
            type: SEARCH_TOOL_TYPE,
            name: SEARCH_TOOL_NAME,
            max_uses: this.maxUses,
          },
        ],
      }),
      signal,
    });

    if (!response.ok) {
      throw await this.buildHttpError(response);
    }

    const payload = (await response.json()) as DeepSeekMessagesResponse;
    return this.parseResponse(payload, maxResults);
  }

  /**
   * DeepSeek returns hits in `web_search_tool_result` blocks carrying
   * url / title / page_age (and sometimes encrypted_content). Some responses
   * additionally carry `text.citations[]` (url -> cited_text) with quoted
   * passages; when present we join them by URL so the snippet is filled in.
   * Single-turn search responses often omit citations, in which case the
   * snippet stays undefined.
   */
  private parseResponse(
    payload: DeepSeekMessagesResponse,
    maxResults?: number,
  ): WebSearchResult {
    const snippets = this.collectCitationSnippets(payload);

    const seen = new Set<string>();
    const sources: WebSearchSource[] = [];

    for (const block of payload.content ?? []) {
      if (block.type !== "web_search_tool_result") {
        continue;
      }
      const toolBlock = block as DeepSeekToolResultBlock;
      const raw =
        toolBlock.content ??
        (toolBlock.result === undefined
          ? []
          : Array.isArray(toolBlock.result)
            ? toolBlock.result
            : [toolBlock.result]);
      const items = Array.isArray(raw) ? raw : [raw];

      for (const item of items) {
        if (!item || item.type !== "web_search_result" || !item.url) {
          continue;
        }
        if (seen.has(item.url)) {
          continue;
        }
        seen.add(item.url);

        const source: WebSearchSource = { url: item.url };
        if (item.title) {
          source.title = item.title;
        }
        const snippet = snippets.get(item.url);
        if (snippet) {
          source.snippet = snippet;
        }
        if (item.page_age) {
          source.publishedAt = item.page_age;
        }
        sources.push(source);
      }
    }

    const truncated = maxResults !== undefined && sources.length > maxResults;
    const kept = truncated ? sources.slice(0, maxResults) : sources;

    return { sources: kept, truncated };
  }

  private collectCitationSnippets(
    payload: DeepSeekMessagesResponse,
  ): Map<string, string> {
    const snippets = new Map<string, string>();
    for (const block of payload.content ?? []) {
      if (block.type !== "text") {
        continue;
      }
      const citations = (block as DeepSeekTextBlock).citations ?? [];
      for (const citation of citations) {
        if (!citation.url || !citation.cited_text) {
          continue;
        }
        if (!snippets.has(citation.url)) {
          snippets.set(citation.url, citation.cited_text);
        }
      }
    }
    return snippets;
  }

  private async buildHttpError(response: Response): Promise<Error> {
    let message = `DeepSeek API error: HTTP ${response.status}`;
    try {
      const payload = (await response.json()) as {
        error?: string | { message?: string };
        message?: string;
      };
      if (typeof payload.error === "string") {
        message = payload.error;
      } else if (payload.error && typeof payload.error.message === "string") {
        message = payload.error.message;
      } else if (typeof payload.message === "string") {
        message = payload.message;
      }
    } catch {
      // Keep the HTTP status as the message.
    }
    return new Error(message);
  }
}
