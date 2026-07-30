import type { TokenManager } from "./auth.ts";

/** intents：1 << 25 覆盖群@消息、单聊消息、加机器人等事件 */
const INTENTS_GROUP_AND_C2C = 1 << 25;

export interface QQMessageEvent {
  type: "C2C_MESSAGE_CREATE" | "GROUP_AT_MESSAGE_CREATE" | "GROUP_MESSAGE_CREATE";
  /** 归一化后的会话 ID：group_xxx / c2c_xxx */
  conversationId: string;
  /** 群 openid 或单聊用户 openid，用于被动回复 */
  replyTarget: { kind: "group" | "c2c"; openid: string };
  authorOpenid: string;
  /** 发送者昵称（群消息里通常有 username），可能为空 */
  authorName?: string;
  content: string;
  timestamp: string;
  msgId: string;
}

interface WsPayload {
  op: number;
  d?: unknown;
  s?: number;
  t?: string;
}

/** 可 resume 重连的关闭码 */
const RESUMABLE_CLOSE_CODES = new Set([4008, 4009]);
/** 需要重新 identify 的关闭码（4007 seq 错误、4006 无效 session、4900-4913 内部错误） */
function isReidentifyCode(code: number): boolean {
  return code === 4007 || code === 4006 || (code >= 4900 && code <= 4913);
}

export class QQGateway {
  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private sessionId: string | null = null;
  private seq: number | null = null;
  private stopped = false;

  constructor(
    private readonly tokenManager: TokenManager,
    private readonly apiBase: string,
    private readonly onMessage: (event: QQMessageEvent) => void,
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearHeartbeat();
    this.ws?.close();
  }

  private async connect(): Promise<void> {
    const wssUrl = await this.fetchGatewayUrl();
    console.log(`[gateway] 连接 ${wssUrl}`);
    const ws = new WebSocket(wssUrl);
    this.ws = ws;

    ws.onmessage = (ev) => this.handleRawMessage(String(ev.data));
    ws.onclose = (ev) => void this.handleClose(ev.code, ev.reason);
    ws.onerror = (ev) => console.error("[gateway] WebSocket 错误:", ev);
  }

  private async fetchGatewayUrl(): Promise<string> {
    const res = await fetch(`${this.apiBase}/gateway`, {
      headers: { Authorization: await this.tokenManager.authHeader() },
    });
    const data = (await res.json()) as { url?: string };
    if (!res.ok || !data.url) {
      throw new Error(`获取 WSS 接入点失败: HTTP ${res.status} ${JSON.stringify(data)}`);
    }
    return data.url;
  }

  private handleRawMessage(raw: string): void {
    let payload: WsPayload;
    try {
      payload = JSON.parse(raw) as WsPayload;
    } catch {
      console.error("[gateway] 无法解析的消息:", raw);
      return;
    }
    if (payload.s != null) this.seq = payload.s;

    switch (payload.op) {
      case 10: {
        // Hello：开始心跳，然后 identify / resume
        const { heartbeat_interval } = payload.d as { heartbeat_interval: number };
        this.startHeartbeat(heartbeat_interval);
        if (this.sessionId) {
          this.sendResume();
        } else {
          void this.sendIdentify();
        }
        break;
      }
      case 11:
        break; // Heartbeat ACK
      case 0:
        this.handleDispatch(payload);
        break;
      case 7: // Reconnect：服务端要求重连
        console.warn("[gateway] 服务端要求重连");
        this.ws?.close();
        break;
      case 9: // Invalid Session
        console.warn("[gateway] 无效会话，重新 identify");
        this.sessionId = null;
        void this.sendIdentify();
        break;
      default:
        console.log(`[gateway] 未处理的 opcode ${payload.op}`);
    }
  }

  private handleDispatch(payload: WsPayload): void {
    switch (payload.t) {
      case "READY": {
        const d = payload.d as { session_id: string; user?: { username?: string } };
        this.sessionId = d.session_id;
        console.log(`[gateway] READY，机器人 ${d.user?.username ?? "?"}，session ${this.sessionId}`);
        break;
      }
      case "RESUMED":
        console.log("[gateway] 会话已恢复");
        break;
      case "C2C_MESSAGE_CREATE":
      case "GROUP_AT_MESSAGE_CREATE":
      case "GROUP_MESSAGE_CREATE": {
        const event = normalizeMessageEvent(payload.t, payload.d);
        if (event) this.onMessage(event);
        break;
      }
      default:
        console.log(`[gateway] 事件 ${payload.t}`);
    }
  }

  private async sendIdentify(): Promise<void> {
    this.send({
      op: 2,
      d: {
        token: await this.tokenManager.authHeader(),
        intents: INTENTS_GROUP_AND_C2C,
        shard: [0, 1],
        properties: { $os: "macos", $browser: "auto-issue-cnb", $device: "bun" },
      },
    });
  }

  private async sendResume(): Promise<void> {
    console.log(`[gateway] 尝试 resume，seq=${this.seq ?? 0}`);
    this.send({
      op: 6,
      d: {
        token: await this.tokenManager.authHeader(),
        session_id: this.sessionId,
        seq: this.seq ?? 0,
      },
    });
  }

  private startHeartbeat(intervalMs: number): void {
    this.clearHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.send({ op: 1, d: this.seq });
    }, intervalMs);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private send(payload: WsPayload): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private async handleClose(code: number, reason: string): Promise<void> {
    this.clearHeartbeat();
    console.warn(`[gateway] 连接关闭: code=${code} ${reason}`);
    if (this.stopped) return;

    if (code === 4914 || code === 4915) {
      console.error("[gateway] 机器人已下架/封禁，停止重连");
      return;
    }
    if (!RESUMABLE_CLOSE_CODES.has(code) && !isReidentifyCode(code) && this.sessionId) {
      // 默认先尝试 resume，失败（4006/4007）时再 identify
    }
    if (isReidentifyCode(code)) this.sessionId = null;

    const backoffMs = 3000;
    console.log(`[gateway] ${backoffMs / 1000}s 后重连...`);
    await new Promise((r) => setTimeout(r, backoffMs));
    if (!this.stopped) await this.connect();
  }
}

function normalizeMessageEvent(t: string, d: unknown): QQMessageEvent | null {
  const msg = d as {
    id: string;
    content?: string;
    timestamp: string;
    group_openid?: string;
    author?: { member_openid?: string; user_openid?: string; id?: string; username?: string };
    attachments?: Array<{ content_type?: string; filename?: string }>;
  };
  if (!msg?.id) return null;

  const attachmentPlaceholders = (msg.attachments ?? []).map((a) =>
    a.content_type?.startsWith("image/") ? "[图片]" : `[附件:${a.filename ?? "未知"}]`,
  );
  const content = [(msg.content ?? "").trim(), ...attachmentPlaceholders]
    .filter(Boolean)
    .join(" ");

  if ((t === "GROUP_AT_MESSAGE_CREATE" || t === "GROUP_MESSAGE_CREATE") && msg.group_openid) {
    return {
      type: t as QQMessageEvent["type"],
      conversationId: `group_${msg.group_openid}`,
      replyTarget: { kind: "group", openid: msg.group_openid },
      authorOpenid: msg.author?.member_openid ?? msg.author?.id ?? "unknown",
      authorName: msg.author?.username,
      content,
      timestamp: msg.timestamp,
      msgId: msg.id,
    };
  }
  if (t === "C2C_MESSAGE_CREATE") {
    const userOpenid = msg.author?.user_openid ?? msg.author?.id ?? "unknown";
    return {
      type: t,
      conversationId: `c2c_${userOpenid}`,
      replyTarget: { kind: "c2c", openid: userOpenid },
      authorOpenid: userOpenid,
      content,
      timestamp: msg.timestamp,
      msgId: msg.id,
    };
  }
  return null;
}
