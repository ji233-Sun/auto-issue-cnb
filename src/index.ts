import { readFile } from "node:fs/promises";
import { loadConfig } from "./config.ts";
import { TokenManager } from "./qq/auth.ts";
import { QQGateway, type QQMessageEvent } from "./qq/gateway.ts";
import { sendTextReply } from "./qq/api.ts";
import { MessageStore, toTranscript, type ChatRecord } from "./store.ts";
import { DiscussionManager } from "./discussion.ts";
import { summarizeContext } from "./summarizer.ts";

const DISCUSSION_TRIGGER = "/讨论";
const ISSUE_TRIGGER = "/issue";

async function main(): Promise<void> {
  const config = loadConfig();
  const background = await readFile("background.md", "utf8");
  const tokenManager = new TokenManager(config.qqAppId, config.qqSecret);
  const store = new MessageStore(config.dataDir, config.maxRecordsPerChat);
  const discussions = new DiscussionManager(config.dataDir);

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
    // 触发指令不落盘到普通记录
    if (event.content.startsWith(DISCUSSION_TRIGGER)) {
      await handleDiscussion(event);
      return;
    }
    if (event.content.startsWith(ISSUE_TRIGGER)) {
      await handleIssueGuide(event);
      return;
    }

    const record: ChatRecord = {
      authorOpenid: event.authorOpenid,
      authorName: event.authorName,
      content: event.content,
      timestamp: event.timestamp,
      msgId: event.msgId,
    };

    // 有活跃讨论时，消息归入本场讨论；否则进入普通会话记录
    const active = await discussions.getActive(event.conversationId);
    if (active) {
      await discussions.append(event.conversationId, record);
      console.log(`[discuss] ${event.conversationId} [${active.topic}] ${event.authorName ?? event.authorOpenid}: ${event.content}`);
    } else {
      await store.append(event.conversationId, record);
      console.log(`[msg] ${event.conversationId} ${event.authorName ?? event.authorOpenid}: ${event.content}`);
    }
  }

  /** /讨论 开始 <主题> / 状态 / 结束：开启、查看、结束并总结一场讨论 */
  async function handleDiscussion(event: QQMessageEvent): Promise<void> {
    const rest = event.content.slice(DISCUSSION_TRIGGER.length).trim();
    const [cmd, ...tail] = rest.split(/\s+/);

    switch (cmd) {
      case "开始": {
        const topic = tail.join(" ").trim();
        if (!topic) {
          await reply(event, "用法：/讨论 开始 <主题>，例如：/讨论 开始 Issue567 夜间攻速加成异常");
          return;
        }
        await discussions.start(event.conversationId, {
          topic,
          startedAt: event.timestamp,
          startedBy: event.authorOpenid,
          startedByName: event.authorName,
        });
        console.log(`[discuss] ${event.conversationId} 开启讨论，主题=${topic}`);
        await reply(
          event,
          `已开启讨论「${topic}」。\n讨论期间的消息会自动记录到本场讨论，结束后用 /讨论 结束 总结。`,
          2,
        );
        return;
      }
      case "结束": {
        const meta = await discussions.getActive(event.conversationId);
        if (!meta) {
          await reply(event, "当前没有进行中的讨论。先用 /讨论 开始 <主题> 开启一场讨论。", 2);
          return;
        }
        const records = await discussions.readRecords(event.conversationId);
        if (records.length === 0) {
          await discussions.close(event.conversationId);
          await reply(event, `讨论「${meta.topic}」还没有记录到任何消息，已直接结束。`, 2);
          return;
        }
        await reply(event, `正在总结讨论「${meta.topic}」（共 ${records.length} 条消息）…`, 2);
        try {
          const summary = await summarizeContext(
            config.deepseekApiKey,
            config.deepseekModel,
            background,
            toTranscript(records),
            meta.topic,
          );
          console.log(`[discuss] ${event.conversationId} 讨论总结完成，长度=${summary.length}`);
          await discussions.close(event.conversationId);
          await reply(
            event,
            `讨论「${meta.topic}」总结（${records[0].timestamp} ~ ${records[records.length - 1].timestamp}）：\n\n${summary}`,
            3,
          );
        } catch (err) {
          console.error("[discuss] 讨论总结失败:", err);
          await reply(event, `讨论总结失败：${err instanceof Error ? err.message : String(err)}`, 3);
        }
        return;
      }
      case "状态": {
        const meta = await discussions.getActive(event.conversationId);
        if (!meta) {
          await reply(event, "当前没有进行中的讨论。", 2);
        } else {
          const records = await discussions.readRecords(event.conversationId);
          await reply(
            event,
            `进行中的讨论：「${meta.topic}」（${meta.startedAt} 开启），已记录 ${records.length} 条消息。`,
            2,
          );
        }
        return;
      }
      default:
        await reply(
          event,
          "用法：\n/讨论 开始 <主题>   开启一场讨论并指定主题（如：/讨论 开始 Issue567 夜间数值平衡）\n/讨论 状态           查看当前讨论\n/讨论 结束           结束并总结本场讨论",
          2,
        );
        return;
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
