import type { TokenManager } from "./auth.ts";

export interface ReplyTarget {
  kind: "group" | "c2c";
  openid: string;
}

/**
 * 被动回复消息。
 * 群：POST /v2/groups/{group_openid}/messages；单聊：POST /v2/users/{openid}/messages。
 * 必须携带 msg_id 作为被动回复凭证（群被动消息 5 分钟内有效，最多回复 5 次）。
 */
export async function sendTextReply(
  apiBase: string,
  tokenManager: TokenManager,
  target: ReplyTarget,
  content: string,
  msgId: string,
  msgSeq = 1,
): Promise<void> {
  const path =
    target.kind === "group"
      ? `/v2/groups/${target.openid}/messages`
      : `/v2/users/${target.openid}/messages`;
  const res = await fetch(`${apiBase}${path}`, {
    method: "POST",
    headers: {
      Authorization: await tokenManager.authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ msg_type: 0, content, msg_id: msgId, msg_seq: msgSeq }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`回复消息失败: HTTP ${res.status} ${body}`);
  }
}
