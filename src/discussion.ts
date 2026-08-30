import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChatRecord } from "./store.ts";

export interface DiscussionMeta {
  /** 讨论主题，如 "Issue567 夜间数值平衡调整" */
  topic: string;
  /** 开启时间（消息原始时间戳） */
  startedAt: string;
  startedBy?: string;
  startedByName?: string;
}

/**
 * 讨论会话管理：data/discussions/{conversationId}.{meta.json|jsonl}
 * - meta.json：当前活跃讨论（主题/开始时间/发起人），结束时删除
 * - jsonl：讨论期间记录的消息，开启新讨论时重置
 * 每个会话同一时间最多一场活跃讨论。
 */
export class DiscussionManager {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, "discussions");
  }

  private metaFileOf(conversationId: string): string {
    return join(this.dir, `${conversationId}.meta.json`);
  }

  private logFileOf(conversationId: string): string {
    return join(this.dir, `${conversationId}.jsonl`);
  }

  /** 当前是否有活跃讨论 */
  async getActive(conversationId: string): Promise<DiscussionMeta | null> {
    try {
      const raw = await readFile(this.metaFileOf(conversationId), "utf8");
      return JSON.parse(raw) as DiscussionMeta;
    } catch {
      return null;
    }
  }

  /** 开启讨论：写 meta，重置 log */
  async start(conversationId: string, meta: DiscussionMeta): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.metaFileOf(conversationId), JSON.stringify(meta, null, 2) + "\n", "utf8");
    await writeFile(this.logFileOf(conversationId), "", "utf8");
  }

  /** 讨论期间追加消息 */
  async append(conversationId: string, record: ChatRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await appendFile(this.logFileOf(conversationId), JSON.stringify(record) + "\n", "utf8");
  }

  /** 读取本场讨论的全部消息（时间升序） */
  async readRecords(conversationId: string): Promise<ChatRecord[]> {
    try {
      const raw = await readFile(this.logFileOf(conversationId), "utf8");
      return raw
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as ChatRecord);
    } catch {
      return [];
    }
  }

  /** 结束讨论：删除 meta（log 保留，便于追溯） */
  async close(conversationId: string): Promise<void> {
    await rm(this.metaFileOf(conversationId), { force: true });
  }
}
