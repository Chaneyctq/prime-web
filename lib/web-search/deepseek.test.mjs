import assert from "node:assert/strict";
import test from "node:test";

async function loadSubject() {
  try {
    const { createJiti } = await import("jiti");
    return createJiti(import.meta.url).import("./deepseek.ts");
  } catch {
    return import("./deepseek.ts");
  }
}

const { DeepSeekWebSearch } = await loadSubject();

function mockFetch(responseBody, status = 200) {
  let call;
  globalThis.fetch = async (url, init) => {
    call = { url, init };
    return new Response(
      status === 200 ? JSON.stringify(responseBody) : responseBody,
      {
        status,
        headers: { "content-type": "application/json" },
      },
    );
  };
  return () => call;
}

const SEARCH_HIT = (url, title, pageAge) => ({
  type: "web_search_result",
  url,
  title,
  page_age: pageAge,
});

const SAMPLE_RESPONSE = {
  content: [
    {
      type: "web_search_tool_result",
      content: [
        SEARCH_HIT("https://example.com/article", "Example article", "2026-08-10"),
        SEARCH_HIT("https://example.com/other", "Other article", "2026-08-11"),
      ],
    },
    {
      type: "text",
      text: "Some summary text with citations.",
      citations: [
        { url: "https://example.com/article", cited_text: "Relevant passage for the article." },
        { url: "https://example.com/other", cited_text: "Relevant passage for the other." },
      ],
    },
  ],
};

test("POSTs to the Anthropic-compatible messages endpoint with both auth headers", async () => {
  const getCall = mockFetch({ content: [] });
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  await search.search("latest AI agent news");

  const { url, init } = getCall();
  assert.equal(url, "https://api.deepseek.com/anthropic/v1/messages");
  assert.equal(init.method, "POST");
  assert.equal(init.headers["x-api-key"], "sk-test");
  assert.equal(init.headers["Authorization"], "Bearer sk-test");
  assert.equal(init.headers["anthropic-version"], "2023-06-01");
  assert.equal(init.headers["content-type"], "application/json");
});

test("sends deepseek-v4-flash and the native web_search_20250305 tool with max_uses 5", async () => {
  const getCall = mockFetch({ content: [] });
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  await search.search("latest AI agent news");

  const body = JSON.parse(getCall().init.body);
  assert.equal(body.model, "deepseek-v4-flash");
  assert.equal(body.max_tokens, 4096);
  assert.equal(body.messages[0].role, "user");
  assert.equal(
    body.messages[0].content[0].text,
    "Perform a web search for the query: latest AI agent news",
  );
  assert.deepEqual(body.tools, [
    { type: "web_search_20250305", name: "web_search", max_uses: 5 },
  ]);
});

test("joins hits with text.citations by url to build the snippet", async () => {
  mockFetch(SAMPLE_RESPONSE);
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  const result = await search.search("query");

  assert.deepEqual(result, {
    sources: [
      {
        url: "https://example.com/article",
        title: "Example article",
        snippet: "Relevant passage for the article.",
        publishedAt: "2026-08-10",
      },
      {
        url: "https://example.com/other",
        title: "Other article",
        snippet: "Relevant passage for the other.",
        publishedAt: "2026-08-11",
      },
    ],
    truncated: false,
  });
});

test("dedupes hits by url, keeps the first occurrence", async () => {
  mockFetch({
    content: [
      {
        type: "web_search_tool_result",
        content: [
          SEARCH_HIT("https://example.com/a", "A", "2026-08-01"),
          SEARCH_HIT("https://example.com/a", "A duplicate", "2026-08-02"),
          SEARCH_HIT("https://example.com/b", "B", "2026-08-03"),
        ],
      },
    ],
  });
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  const result = await search.search("query");

  assert.deepEqual(
    result.sources.map((s) => s.url),
    ["https://example.com/a", "https://example.com/b"],
  );
  assert.equal(result.truncated, false);
});

test("respects maxResults and reports truncated", async () => {
  mockFetch(SAMPLE_RESPONSE);
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  const result = await search.search("query", { maxResults: 1 });

  assert.equal(result.truncated, true);
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].url, "https://example.com/article");
});

test("keeps order and does not truncate when maxResults is undefined", async () => {
  mockFetch(SAMPLE_RESPONSE);
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  const result = await search.search("query");

  assert.equal(result.truncated, false);
  assert.equal(result.sources.length, 2);
});

test("handles an object-shaped result field and missing citations", async () => {
  mockFetch({
    content: [
      {
        type: "web_search_tool_result",
        result: SEARCH_HIT("https://example.com/obj", "Object shaped", "2026-08-05"),
      },
    ],
  });
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  const result = await search.search("query");

  assert.deepEqual(result.sources, [
    { url: "https://example.com/obj", title: "Object shaped", publishedAt: "2026-08-05" },
  ]);
  assert.equal(result.truncated, false);
});

test("throws a helpful error for non-ok responses", async () => {
  mockFetch(
    JSON.stringify({ error: { message: "invalid api key" } }),
    401,
  );
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  await assert.rejects(search.search("query"), /invalid api key/);
});

test("falls back to HTTP status when the error body is not json", async () => {
  mockFetch("boom", 500);
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  await assert.rejects(search.search("query"), /HTTP 500/);
});

test("throws when apiKey is missing", () => {
  assert.throws(() => new DeepSeekWebSearch({ apiKey: "" }), /apiKey is required/);
});

test("allows overriding baseUrl, model, maxUses and maxTokens", async () => {
  const getCall = mockFetch({ content: [] });
  const search = new DeepSeekWebSearch({
    apiKey: "sk-test",
    baseUrl: "https://gateway.example.com/",
    model: "deepseek-v4",
    maxUses: 2,
    maxTokens: 1024,
  });

  await search.search("query");

  const { url, init } = getCall();
  assert.equal(url, "https://gateway.example.com/anthropic/v1/messages");
  const body = JSON.parse(init.body);
  assert.equal(body.model, "deepseek-v4");
  assert.deepEqual(body.tools, [
    { type: "web_search_20250305", name: "web_search", max_uses: 2 },
  ]);
  assert.equal(body.max_tokens, 1024);
});

test("passes the AbortSignal through to fetch", async () => {
  let seenSignal;
  globalThis.fetch = async (_url, init) => {
    seenSignal = init.signal;
    return new Response(JSON.stringify({ content: [] }), { status: 200 });
  };
  const controller = new AbortController();
  const search = new DeepSeekWebSearch({ apiKey: "sk-test" });

  await search.search("query", { signal: controller.signal });

  assert.equal(seenSignal, controller.signal);
});
