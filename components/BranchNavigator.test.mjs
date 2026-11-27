import assert from "node:assert/strict"; import { readFile } from "node:fs/promises"; import test from "node:test";
const s=await readFile(new URL("./BranchNavigator.tsx", import.meta.url),"utf8");
test("internal status nodes are not navigation targets",()=>{assert.match(s,/const targetId = isMessageEntry\(labelEntry\) \? labelEntry\.id : null/);assert.match(s,/if \(targetId\) onSelect\(targetId\)/);});
