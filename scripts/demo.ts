/**
 * 离线演示：不连 QQ，用样例聊天记录验证 Deepseek「总结上下文」链路。
 * 用法：DEEPSEEK_API_KEY=xxx bun run demo
 */
import { readFile } from "node:fs/promises";
import { loadDemoConfig } from "../src/config.ts";
import { toTranscript, type ChatRecord } from "../src/store.ts";
import { summarizeContext } from "../src/summarizer.ts";

const SAMPLE: ChatRecord[] = [
  {
    authorOpenid: "A1B2C3D4E5F6",
    content: "豌豆射手在夜间关卡伤害有点超标了，两颗就能秒铁桶",
    timestamp: "2026-07-29T20:01:00+08:00",
    msgId: "m1",
  },
  {
    authorOpenid: "B2C3D4E5F6A1",
    content: "确实，测试服数据看了，夜间模式它吃到了两次攻速加成，是 bug",
    timestamp: "2026-07-29T20:03:00+08:00",
    msgId: "m2",
  },
  {
    authorOpenid: "A1B2C3D4E5F6",
    content: "[图片]",
    timestamp: "2026-07-29T20:04:00+08:00",
    msgId: "m3",
  },
  {
    authorOpenid: "C3D4E5F6A1B2",
    content: "那定一下：夜间攻速加成对豌豆射手只生效一次，今晚我改，明天出包回归",
    timestamp: "2026-07-29T20:06:00+08:00",
    msgId: "m4",
  },
  {
    authorOpenid: "B2C3D4E5F6A1",
    content: "行，顺带把向日葵夜间产阳光效率也复核一遍，感觉也偏高",
    timestamp: "2026-07-29T20:07:00+08:00",
    msgId: "m5",
  },
];

const config = loadDemoConfig();
const background = await readFile("background.md", "utf8");

console.log("=== 输入转录 ===");
console.log(toTranscript(SAMPLE));
console.log("\n=== 调用 Deepseek 总结上下文中… ===\n");

// 可传入 Prompt 指定总结对象，例如：
// const summary = await summarizeContext(config.deepseekApiKey, config.deepseekModel, background, toTranscript(SAMPLE), "夜间数值相关的 bug 和待办");
const summary = await summarizeContext(
  config.deepseekApiKey,
  config.deepseekModel,
  background,
  toTranscript(SAMPLE),
);

console.log("=== 上下文总结 ===\n");
console.log(summary);
