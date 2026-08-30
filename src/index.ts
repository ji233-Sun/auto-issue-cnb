import { readFile } from "node:fs/promises";
import { loadConfig } from "./config.ts";
import { TokenManager } from "./qq/auth.ts";
import { QQGateway, type QQMessageEvent } from "./qq/gateway.ts";
import { sendTextReply } from "./qq/api.ts";
import { MessageStore, toTranscript } from "./store.ts";
import { summarizeContext } from "./summarizer.ts";

const TRIGGER = "/总结";
const ISSUE_TRIGGER = "/issue";

async function main(): Promise<void> {
  const config = loadConfig();
  const background = await readFile("background.md", "utf8");
  const tokenManager = new TokenManager(config.qqAppId, config.qqSecret);
  const store = new MessageStore(config.dataDir, config.maxRecordsPerChat);

  // 全量模式下 @消息 会同时收到 GROUP_MESSAGE_CREATE 和 GROUP_AT_MESSAGE_CREATE，按 msgId 去重
  const seenMsgIds = new Set<string>();
  function isDuplicate(msgId: string): boolean {
    if (seenMsgIds.has(msgId)) return true;
    seenMsgIds.add(msgId);
    if (seenMsgIds.size > 1000) {
      const oldest = seenMsgIds.values().next().value;
      if (oldest !== undefined) seenMsgIds.delete(oldest);
    }
    return false;
  }

  async function handleMessage(event: QQMessageEvent): Promise<void> {
    if (isDuplicate(event.msgId)) return;
    // 触发指令不落盘，避免污染总结内容
    if (event.content.startsWith(TRIGGER)) {
      await handleSummarize(event);
      return;
    }
    if (event.content.startsWith(ISSUE_TRIGGER)) {
      await handleIssueGuide(event);
      return;
    }
    await store.append(event.conversationId, {
      authorOpenid: event.authorOpenid,
      authorName: event.authorName,
      content: event.content,
      timestamp: event.timestamp,
      msgId: event.msgId,
    });
    console.log(`[msg] ${event.conversationId} ${event.authorName ?? event.authorOpenid}: ${event.content}`);
  }

  /**
   * /总结 [条数] [Prompt]：总结上下文，返回一段可直接转发给 AI 助手执行的 Markdown 总结。
   * 条数缺省用 SUMMARY_DEFAULT_N；Prompt 用于指定本次要总结的对象（自由写一句话/一段指令），过滤无关闲聊。
   */
  async function handleSummarize(event: QQMessageEvent): Promise<void> {
    const { count: n, topic: prompt } = parseSummarizeArgs(event.content, config.summaryDefaultN);
    console.log(`[cmd] ${event.conversationId} 触发总结上下文，取最近 ${n} 条，Prompt=${prompt ?? "无"}`);

    const records = await store.readRecent(event.conversationId, n);
    if (records.length === 0) {
      await reply(event, "还没有记录到聊天消息，先聊几句再来总结吧~");
      return;
    }

    await reply(event, `收到，正在总结最近 ${records.length} 条消息的上下文${prompt ? `（关注：${prompt}）` : ""}…`);

    try {
      const summary = await summarizeContext(
        config.deepseekApiKey,
        config.deepseekModel,
        background,
        toTranscript(records),
        prompt,
      );
      console.log(`[cmd] 上下文总结完成，长度=${summary.length}`);
      await reply(
        event,
        `上下文总结（${records[0].timestamp} ~ ${records[records.length - 1].timestamp}）：\n\n${summary}\n\n---\n把上面这段总结直接发给 AI 助手，即可让它理解背景并执行。`,
        2,
      );
    } catch (err) {
      console.error("[cmd] 总结失败:", err);
      await reply(event, `总结失败：${err instanceof Error ? err.message : String(err)}`, 2);
    }
  }

  /** /issue 不再自动创建 Issue，改为引导用户到项目仓库直接提交 */
  async function handleIssueGuide(event: QQMessageEvent): Promise<void> {
    console.log(`[cmd] ${event.conversationId} 触发 /issue，引导用户到仓库提交`);
    await reply(
      event,
      `机器人已不再自动创建 Issue。\n请直接到项目仓库提交：\nhttps://cnb.cool/${config.cnbRepo}/-/issues\n\n把需求写清楚（标题 + 描述），越具体越好。`,
      2,
    );
  }

  async function reply(event: QQMessageEvent, content: string, msgSeq = 1): Promise<void> {
    await sendTextReply(config.apiBase, tokenManager, event.replyTarget, content, event.msgId, msgSeq);
  }

  const gateway = new QQGateway(tokenManager, config.apiBase, (event) => {
    void handleMessage(event).catch((err) => console.error("[msg] 处理失败:", err));
  });

  process.on("SIGINT", () => {
    gateway.stop();
    process.exit(0);
  });

  await gateway.start();
}

await main();

/**
 * 解析 "/总结 [条数] [Prompt]"：
 * - 首个 token 是正整数 → 作为条数，其余为 Prompt
 * - 否则整个余串作为 Prompt
 */
function parseSummarizeArgs(content: string, defaultN: number): { count: number; topic?: string } {
  const rest = content.slice(TRIGGER.length).trim();
  if (!rest) return { count: defaultN };
  const [first, ...others] = rest.split(/\s+/);
  const asCount = Number(first);
  if (Number.isInteger(asCount) && asCount > 0) {
    return { count: asCount, topic: others.join(" ") || undefined };
  }
  return { count: defaultN, topic: rest };
}
