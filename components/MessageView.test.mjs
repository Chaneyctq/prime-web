import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const { MessageView, replaceUserMessageText } = await jiti.import("./MessageView.tsx");
const { I18nProvider } = await jiti.import("../hooks/useI18n.tsx");

function renderMessage(message, props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(MessageView, { message, ...props }),
    ),
  );
}

const COMPLETE_SKILL_EXPANSION = `<skill name="review" location="/skills/review/SKILL.md">
References are relative to /skills/review.

Review the supplied files.
</skill>

src/main.ts`;

test("renders a provider error when the assistant message has no content", () => {
  const html = renderMessage({
    role: "assistant",
    provider: "openai",
    model: "gpt-test",
    content: [],
    stopReason: "error",
    errorMessage: "OpenAI API error (403): <html>request forbidden</html>",
  });

  assert.match(html, /role="alert"/);
  assert.match(html, /Error: OpenAI API error \(403\)/);
  assert.match(html, /&lt;html&gt;request forbidden&lt;\/html&gt;/);
});

test("renders partial assistant content before the provider error", () => {
  const html = renderMessage({
    role: "assistant",
    provider: "openai",
    model: "gpt-test",
    content: [{ type: "text", text: "Partial response" }],
    stopReason: "error",
    errorMessage: "Connection closed",
  });

  assert.match(html, /Partial response/);
  assert.match(html, /Error: Connection closed/);
});

test("renders a complete SDK skill expansion as a compact command", () => {
  const html = renderMessage({
    role: "user",
    content: COMPLETE_SKILL_EXPANSION,
  });

  assert.match(html, /\/skill:review/);
  assert.match(html, /src\/main\.ts/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /Review the supplied files/);
});

test("does not collapse incomplete skill-looking user text", () => {
  const html = renderMessage({
    role: "user",
    content: '<skill name="review" location="/skills/review/SKILL.md">\nordinary user text',
  });

  assert.match(html, /ordinary user text/);
  assert.doesNotMatch(html, /aria-expanded/);
});

test("keeps attached images when restoring a compact command for editing", () => {
  const image = {
    type: "image",
    source: { type: "base64", media_type: "image/png", data: "QUJDRA==" },
  };
  const restored = replaceUserMessageText({
    role: "user",
    content: [{ type: "text", text: COMPLETE_SKILL_EXPANSION }, image],
  }, "/skill:review src/main.ts");

  assert.deepEqual(restored.content, [
    { type: "text", text: "/skill:review src/main.ts" },
    image,
  ]);
});

test("renders user-message images as buttons that open a larger preview", () => {
  const html = renderMessage({
    role: "user",
    content: [
      { type: "text", text: "inspect this" },
      { type: "image", data: "YWJj", mimeType: "image/png" },
    ],
    timestamp: Date.now(),
  });

  assert.match(html, /<button[^>]+aria-label="Preview image"[^>]*>/);
  assert.match(html, /<img[^>]+src="data:image\/png;base64,YWJj"/);
});

test("renders custom-message images as buttons that open a larger preview", () => {
  const html = renderMessage({
    role: "custom",
    customType: "extension",
    content: [{ type: "image", data: "YWJj", mimeType: "image/png" }],
    timestamp: Date.now(),
  });

  assert.match(html, /<button[^>]+aria-label="Preview image"[^>]*>/);
  assert.match(html, /<img[^>]+src="data:image\/png;base64,YWJj"/);
});


test("renders IPython structured edits as a readable split diff", () => {
  const call = { type: "toolCall", toolCallId: "ip-1", toolName: "ipython", input: { code: "from edit import run\nrun(...)" } };
  const result = {
    role: "toolResult",
    toolCallId: "ip-1",
    toolName: "ipython",
    content: [{ type: "text", text: "Edited /tmp/demo.py" }],
    details: { diffs: [{ path: "/tmp/demo.py", oldStr: "old value", newStr: "new value", startLine: 12 }] },
  };
  const html = renderMessage({ role: "assistant", provider: "test", model: "test", content: [call] }, { toolResults: new Map([["ip-1", result]]) });
  assert.match(html, /old value/);
  assert.match(html, /new value/);
  assert.match(html, />\+1<|>\+<\/span>/);
  assert.match(html, /12/);
  assert.doesNotMatch(html, /oldStr/);
});

test("does not render malformed IPython diff payloads as a diff", () => {
  const call = { type: "toolCall", toolCallId: "ip-2", toolName: "ipython", input: { code: "edit()" } };
  const result = {
    role: "toolResult",
    toolCallId: "ip-2",
    toolName: "ipython",
    content: [{ type: "text", text: "kernel output" }],
    details: { diffs: [{ path: "/tmp/demo.py", oldStr: 42, newStr: "new" }] },
  };
  const html = renderMessage({ role: "assistant", provider: "test", model: "test", content: [call] }, { toolResults: new Map([["ip-2", result]]) });
  assert.doesNotMatch(html, /old value|new value|Changes|oldStr/);
});


test("labels IPython bash cells in the tool header", () => {
  const html = renderMessage({
    role: "assistant", provider: "test", model: "test",
    content: [{ type: "toolCall", toolCallId: "bash-1", toolName: "ipython", input: { code: "%%bash\nls -la" } }],
  });
  assert.match(html, /run bash/);
});

test("keeps shell stderr redirection to /dev/null as Bash", () => {
  const html = renderMessage({
    role: "assistant", provider: "test", model: "test",
    content: [{ type: "toolCall", toolCallId: "bash-redirect", toolName: "ipython", input: {
      code: "%%bash\nnpm view prime-agent@0.8.1 version 2>/dev/null || true",
    } }],
  });
  assert.match(html, /run bash/);
  assert.doesNotMatch(html, /modify file/);
});

test("labels IPython file reads in the tool header", () => {
  const html = renderMessage({
    role: "assistant", provider: "test", model: "test",
    content: [{ type: "toolCall", toolCallId: "read-1", toolName: "ipython", input: { code: "Path('README.md').read_text()" } }],
  });
  assert.match(html, /read file/);
});

test("does not expose a generic Python operation label", () => {
  const html = renderMessage({
    role: "assistant", provider: "test", model: "test",
    content: [{ type: "toolCall", toolCallId: "inspect-1", toolName: "ipython", input: { code: "print(lines[820:1010])" } }],
  });
  assert.match(html, /read file/);
  assert.doesNotMatch(html, /run Python|执行 Python/);
  assert.match(html, /print\(/);
});


test("labels IPython shell mutations separately from read-only Bash", () => {
  const html = renderMessage({
    role: "assistant", provider: "test", model: "test",
    content: [{ type: "toolCall", toolCallId: "mutate-1", toolName: "ipython", input: { code: "%%bash\nsed -i 's/old/new/' example.txt" } }],
  });
  assert.match(html, /modify file/);
  assert.doesNotMatch(html, /run bash/);
});

test("labels direct Bash redirections as file mutations", () => {
  const html = renderMessage({
    role: "assistant", provider: "test", model: "test",
    content: [{ type: "toolCall", toolCallId: "mutate-2", toolName: "bash", input: { command: "echo hello > example.txt" } }],
  });
  assert.match(html, /modify file/);
});


test("does not dump raw IPython source for a file mutation", () => {
  const call = { type: "toolCall", toolCallId: "mutate-3", toolName: "ipython", input: { code: "Path('demo.txt').write_text('updated')" } };
  const result = { role: "toolResult", toolCallId: "mutate-3", toolName: "ipython", content: [{ type: "text", text: "done" }] };
  const html = renderMessage({ role: "assistant", provider: "test", model: "test", content: [call] }, { toolResults: new Map([["mutate-3", result]]) });
  assert.match(html, /modify file/);
  assert.doesNotMatch(html, /&quot;code&quot;/);
});


test("infers an edit diff from old/new literals in an IPython cell", () => {
  const code = `from pathlib import Path
path = Path('output/demo_file_edit.txt')
old = '''first version\nkeep this line\n'''
new = '''second version\nkeep this line\n'''
path.write_text(new, encoding='utf-8')`;
  const call = { type: "toolCall", toolCallId: "inline-1", toolName: "ipython", input: { code } };
  const result = { role: "toolResult", toolCallId: "inline-1", toolName: "ipython", content: [{ type: "text", text: "done" }] };
  const html = renderMessage({ role: "assistant", provider: "test", model: "test", content: [call] }, { toolResults: new Map([["inline-1", result]]) });
  assert.match(html, /first version/);
  assert.match(html, /second version/);
  assert.match(html, /Before/);
  assert.match(html, /After/);
});


test("infers the replaced text from an old.replace IPython cell", () => {
  const code = `from pathlib import Path
path=Path('output/demo_file_edit.txt')
old=path.read_text(encoding='utf-8')
new=old.replace('first version', 'second version')
path.write_text(new, encoding='utf-8')`;
  const call = { type: "toolCall", toolCallId: "inline-2", toolName: "ipython", input: { code } };
  const result = { role: "toolResult", toolCallId: "inline-2", toolName: "ipython", content: [{ type: "text", text: "done" }] };
  const html = renderMessage({ role: "assistant", provider: "test", model: "test", content: [call] }, { toolResults: new Map([["inline-2", result]]) });
  assert.match(html, /first version/);
  assert.match(html, /second version/);
});


test("shows the extracted command for Python subprocess cells", () => {
  const html = renderMessage({
    role: "assistant", provider: "test", model: "test",
    content: [{ type: "toolCall", toolCallId: "bash-2", toolName: "ipython", input: { code: "res=subprocess.run(['npm','run','lint'],capture_output=True,text=True)" } }],
  });
  assert.match(html, /npm run lint/);
  assert.doesNotMatch(html, /res=subprocess/);
});
