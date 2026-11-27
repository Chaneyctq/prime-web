# web-search

Provider 抽象 + 实现，让调用方（Agent / 应用）只面对一个接口，后端随时可换：

```
WebSearchProvider
├── DeepSeekWebSearch   (本目录已实现)
├── ExaWebSearch        (将来)
├── TavilyWebSearch     (将来)
├── PerplexityWebSearch (将来)
└── SearXNGWebSearch    (将来)
```

## 接口

```ts
interface WebSearchSource {
  url: string
  title?: string
  snippet?: string
  publishedAt?: string
}

interface WebSearchResult {
  sources: WebSearchSource[]
  truncated: boolean
}

interface WebSearchProvider {
  search(query, options?: { maxResults?: number; signal?: AbortSignal }): Promise<WebSearchResult>
}
```

## DeepSeekWebSearch

不是专用 /search API：通过 Anthropic-compatible Messages API
（`https://api.deepseek.com/anthropic/v1/messages`）让 deepseek-v4-flash 调用服务端原生
`web_search_20250305` 工具，结果以 `web_search_tool_result` block 返回。

```ts
import { DeepSeekWebSearch } from "@/lib/web-search";

const search = new DeepSeekWebSearch({
  apiKey: process.env.DEEPSEEK_API_KEY!,
});

const result = await search.search("OpenAI latest agent model", {
  maxResults: 5,
});
console.log(result);
// {
//   sources: [
//     { url: "https://example.com/article", title: "Example article",
//       snippet: "Relevant passage returned by DeepSeek...", publishedAt: "2026-08-10" }
//   ],
//   truncated: false
// }
```

实现细节（与 DeepSeek Harness 保持一致）：

- 默认地址 `https://api.deepseek.com`，路径固定 `/anthropic/v1/messages`；
  普通 Chat API 的 base URL 不是这个，两者刻意分开。
- 同时发送 `x-api-key` 与 `Authorization: Bearer` 两个头。
- 工具定义为 `{ type: "web_search_20250305", name: "web_search", max_uses: 5 }`。
- **snippet 不在搜索结果里**：hits 只有 `url / title / page_age`（有时还有
  `encrypted_content`）。部分响应会在 `text.citations[]`（`url -> cited_text`）给出引文，
  解析时按 URL join 合并；实测单轮搜索响应通常没有 citations，此时 snippet 为空。

## 用 curl 冒烟测试 key

```bash
curl https://api.deepseek.com/anthropic/v1/messages \
  -X POST \
  -H "x-api-key: $DEEPSEEK_API_KEY" \
  -H "Authorization: Bearer $DEEPSEEK_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  -d '{
    "model": "deepseek-v4-flash",
    "max_tokens": 4096,
    "messages": [
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "Perform a web search for the query: latest AI agent news" }
        ]
      }
    ],
    "tools": [
      { "type": "web_search_20250305", "name": "web_search", "max_uses": 5 }
    ]
  }'
```

## 测试

```bash
node --experimental-strip-types --test lib/web-search/deepseek.test.mjs
# 或 npm test（自动匹配 lib/**/*.test.mjs）
```
