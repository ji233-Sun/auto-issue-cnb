import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface ChatRecord {
  authorOpenid: string;
  authorName?: string;
  content: string;
  timestamp: string;
  msgId: string;
}

/** 超出 maxRecords + BUFFER 时触发裁剪，裁回 maxRecords，避免每条消息都重写文件 */
const TRIM_BUFFER = 200;

/**
 * 消息按会话落盘为 JSONL：data/messages/{conversationId}.jsonl
 * 每个会话只保留最近 maxRecords 条，超出后异步裁剪。
 */
export class MessageStore {
  private readonly dir: string;
  private readonly maxRecords: number;
  /** 各会话当前条数的内存估计（首次访问时从文件播种） */
  private readonly counts = new Map<string, number>();

  constructor(dataDir: string, maxRecords = 1000) {
    this.dir = join(dataDir, "messages");
    this.maxRecords = maxRecords;
  }

  private fileOf(conversationId: string): string {
    // conversationId 形如 group_xxx / c2c_xxx，openid 为十六进制，安全
    return join(this.dir, `${conversationId}.jsonl`);
  }

  async append(conversationId: string, record: ChatRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await appendFile(this.fileOf(conversationId), JSON.stringify(record) + "\n", "utf8");

    let count = this.counts.get(conversationId);
    if (count === undefined) {
      count = (await this.readAll(conversationId)).length;
    }
    count += 1;
    this.counts.set(conversationId, count);

    if (count > this.maxRecords + TRIM_BUFFER) {
      await this.trim(conversationId);
    }
  }

  /** 读取最近 n 条（保持时间升序） */
  async readRecent(conversationId: string, n: number): Promise<ChatRecord[]> {
    return (await this.readAll(conversationId)).slice(-n);
  }

  private async readAll(conversationId: string): Promise<ChatRecord[]> {
    let raw: string;
    try {
      raw = await readFile(this.fileOf(conversationId), "utf8");
    } catch {
      return [];
    }
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as ChatRecord);
  }

  /** 只保留最近 maxRecords 条，重写文件 */
  private async trim(conversationId: string): Promise<void> {
    const records = await this.readAll(conversationId);
    const kept = records.slice(-this.maxRecords);
    const body = kept.map((r) => JSON.stringify(r)).join("\n") + "\n";
    await writeFile(this.fileOf(conversationId), body, "utf8");
    this.counts.set(conversationId, kept.length);
    console.log(`[store] ${conversationId} 已裁剪到最近 ${kept.length} 条（原 ${records.length} 条）`);
  }
}

/** 把记录渲染成给模型看的转录文本 */
export function toTranscript(records: ChatRecord[]): string {
  return records
    .map((r) => `[${r.timestamp}] ${r.authorName ?? r.authorOpenid}: ${r.content}`)
    .join("\n");
}
