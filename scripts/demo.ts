/**
 * 离线演示：不连 QQ，模拟一场「开启讨论 → 讨论 → 结束总结」链路。
 * 用法：DEEPSEEK_API_KEY=xxx bun run demo
 */
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDemoConfig } from "../src/config.ts";
import { toTranscript, type ChatRecord } from "../src/store.ts";
import { DiscussionManager } from "../src/discussion.ts";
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

// 用系统临时目录模拟一次讨论会话（不写进项目 data/）
const discussions = new DiscussionManager(join(tmpdir(), "auto-issue-cnb-demo"));
const cid = "demo_group_issue567";

console.log("=== 开启讨论 ===");
await discussions.start(cid, { topic: "Issue567 夜间数值平衡调整", startedAt: SAMPLE[0].timestamp });
for (const r of SAMPLE) await discussions.append(cid, r);
console.log(`已记录 ${SAMPLE.length} 条讨论消息（主题：Issue567 夜间数值平衡调整）`);

console.log("\n=== 结束并总结中… ===\n");
const meta = (await discussions.getActive(cid))!;
const records = await discussions.readRecords(cid);
const summary = await summarizeContext(
  config.deepseekApiKey,
  config.deepseekModel,
  background,
  toTranscript(records),
  meta.topic,
);
await discussions.close(cid);

console.log("=== 讨论总结 ===\n");
console.log(summary);
