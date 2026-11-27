import type { AssistantContentBlock, AssistantMessage, ThinkingContent, ToolCallContent } from "./types";

interface DisplayOptions {
  isStreaming?: boolean;
}

/**
 * Runtime guard for assistant content. Session files and provider events are
 * external data, so an in-progress message can occasionally contain a hole
 * (for example, an undefined content block). Keep those values out of the
 * rendering pipeline instead of letting a view read `block.type`.
 */
export function isAssistantContentBlock(block: unknown): block is AssistantContentBlock {
  if (typeof block !== "object" || block === null || Array.isArray(block)) return false;
  const type = (block as { type?: unknown }).type;
  if (type === "text") return typeof (block as { text?: unknown }).text === "string";
  if (type === "thinking") return typeof (block as { thinking?: unknown }).thinking === "string";
  if (type === "image") return true;
  if (type === "toolCall") {
    const toolCall = block as { toolCallId?: unknown; toolName?: unknown; input?: unknown };
    return typeof toolCall.toolCallId === "string"
      && typeof toolCall.toolName === "string"
      && typeof toolCall.input === "object"
      && toolCall.input !== null
      && !Array.isArray(toolCall.input);
  }
  return false;
}

export function isEmptyThinkingBlock(block: AssistantContentBlock | null | undefined, options: DisplayOptions = {}): block is ThinkingContent {
  // Be defensive here as this function is also used directly by the React
  // renderer, where malformed streamed payloads may not satisfy the TS type.
  if (!isAssistantContentBlock(block)) return false;
  return block.type === "thinking" && !block.deferred && !options.isStreaming && block.thinking.trim() === "";
}

export function getDisplayableAssistantBlocks(
  message: AssistantMessage,
  options: DisplayOptions = {},
): AssistantContentBlock[] {
  return (message.content ?? [])
    .filter(isAssistantContentBlock)
    .filter((block) => !isEmptyThinkingBlock(block, options));
}

export function getAssistantErrorMessage(
  message: AssistantMessage,
  options: DisplayOptions = {},
): string | null {
  if (options.isStreaming || message.stopReason !== "error") return null;
  return message.errorMessage?.trim() || "Unknown provider error";
}

function isFinalAnswerBlock(block: AssistantContentBlock): boolean {
  return block.type === "text" || block.type === "image";
}

export function splitFinalAssistantBlocks(
  message: AssistantMessage,
  options: DisplayOptions = {},
): { answerBlocks: AssistantContentBlock[]; processBlocks: AssistantContentBlock[] } {
  const blocks = getDisplayableAssistantBlocks(message, options);
  const lastProcessIndex = blocks.findLastIndex((block) => !isFinalAnswerBlock(block));
  if (lastProcessIndex === -1) {
    return { answerBlocks: blocks, processBlocks: [] };
  }
  return {
    answerBlocks: blocks.slice(lastProcessIndex + 1),
    processBlocks: blocks.slice(0, lastProcessIndex + 1),
  };
}

export function countToolCallBlocks(blocks: AssistantContentBlock[]): number {
  return blocks.filter((block): block is ToolCallContent => isAssistantContentBlock(block) && block.type === "toolCall").length;
}
