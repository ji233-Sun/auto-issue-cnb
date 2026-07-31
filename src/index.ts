import { readFile } from "node:fs/promises";
import { loadConfig } from "./config.ts";
import { TokenManager } from "./qq/auth.ts";
import { QQGateway, type QQMessageEvent } from "./qq/gateway.ts";
import { sendTextReply } from "./qq/api.ts";
import { MessageStore, toTranscript } from "./store.ts";
import { summarize, draftIssueFromText, type IssueDraft } from "./summarizer.ts";
import { createIssue } from "./cnb.ts";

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
      await handleIssue(event);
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

  async function handleSummarize(event: QQMessageEvent): Promise<void> {
    // 语法：/总结 [条数] [主题]
    // 条数缺省用 SUMMARY_DEFAULT_N；主题用于聚焦总结范围，过滤无关闲聊
    const { count: n, topic } = parseSummarizeArgs(event.content, config.summaryDefaultN);
    console.log(`[cmd] ${event.conversationId} 触发总结，取最近 ${n} 条，主题=${topic ?? "无"}`);

    const records = await store.readRecent(event.conversationId, n);
    if (records.length === 0) {
      await reply(event, "还没有记录到聊天消息，先聊几句再来总结吧~");
      return;
    }

    await reply(event, `收到，正在总结最近 ${records.length} 条消息${topic ? `（主题：${topic}）` : ""}并创建 Issue…`);

    try {
      const draft = await summarize(config.deepseekApiKey, config.deepseekModel, background, toTranscript(records), topic);
      const issueBody = `${draft.bodyMarkdown}\n\n---\n\n> 本 Issue 由 QQ 机器人自动生成，来源：${event.conversationId} 最近 ${records.length} 条消息（${records[0].timestamp} ~ ${records[records.length - 1].timestamp}）`;
      const issue = await createIssue(config.cnbToken, config.cnbRepo, draft.title, issueBody);
      console.log(`[cnb] Issue #${issue.number} 已创建: ${issue.url}`);

      await replyIssueResult(event, draft, issue.url);
    } catch (err) {
      console.error("[cmd] 总结失败:", err);
      await reply(event, `总结失败：${err instanceof Error ? err.message : String(err)}`, 2);
    }
  }

  async function handleIssue(event: QQMessageEvent): Promise<void> {
    // 语法：/issue <需求描述>，仅凭这段文本提炼 Issue，不关联聊天记录
    const text = event.content.slice(ISSUE_TRIGGER.length).trim();
    console.log(`[cmd] ${event.conversationId} 触发 /issue，文本长度=${text.length}`);

    if (!text) {
      await reply(event, "用法：/issue <需求描述>，例如：/issue 给豌豆射手加一个夜间攻速加成");
      return;
    }

    await reply(event, "收到，正在整理需求并创建 Issue…");

    try {
      const draft = await draftIssueFromText(config.deepseekApiKey, config.deepseekModel, background, text);
      const issueBody = `${draft.bodyMarkdown}\n\n---\n\n> 本 Issue 由 QQ 机器人自动生成，来源：${event.conversationId} 手动指令 /issue\n>\n> 原始描述：${text}`;
      const issue = await createIssue(config.cnbToken, config.cnbRepo, draft.title, issueBody);
      console.log(`[cnb] Issue #${issue.number} 已创建: ${issue.url}`);

      await replyIssueResult(event, draft, issue.url);
    } catch (err) {
      console.error("[cmd] /issue 失败:", err);
      await reply(event, `创建 Issue 失败：${err instanceof Error ? err.message : String(err)}`, 2);
    }
  }

  /** 创建成功后统一回复 Issue 链接、标题、摘要与关键决策 */
  async function replyIssueResult(event: QQMessageEvent, draft: IssueDraft, url: string): Promise<void> {
    const decisions = draft.keyDecisions.length
      ? `\n关键决策：${draft.keyDecisions.map((d, i) => `${i + 1}. ${d}`).join("；")}`
      : "";
    await reply(event, `Issue 已创建 ✅\n${url}\n标题：${draft.title}\n摘要：${draft.summary}${decisions}`, 2);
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
 * 解析 "/总结 [条数] [主题]"：
 * - 首个 token 是正整数 → 作为条数，其余为主题
 * - 否则整个余串作为主题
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
