/**
 * QQ 开放平台 AccessToken 管理。
 * POST https://bots.qq.com/app/getAppAccessToken → { access_token, expires_in }
 * 在过期前 60s 自动刷新。
 */
export class TokenManager {
  private token = "";
  private expiresAt = 0;

  constructor(
    private readonly appId: string,
    private readonly secret: string,
  ) {}

  async getToken(): Promise<string> {
    if (this.token && Date.now() < this.expiresAt) return this.token;
    return this.refresh();
  }

  async refresh(): Promise<string> {
    const res = await fetch("https://bots.qq.com/app/getAppAccessToken", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ appId: this.appId, clientSecret: this.secret }),
    });
    const data = (await res.json()) as { access_token?: string; expires_in?: string };
    if (!res.ok || !data.access_token) {
      throw new Error(`获取 AccessToken 失败: HTTP ${res.status} ${JSON.stringify(data)}`);
    }
    this.token = data.access_token;
    const expiresIn = Number(data.expires_in ?? 7200);
    this.expiresAt = Date.now() + (expiresIn - 60) * 1000;
    console.log(`[auth] AccessToken 已刷新，有效期 ${expiresIn}s`);
    return this.token;
  }

  /** REST/WS 鉴权头用的完整 token 字符串 */
  async authHeader(): Promise<string> {
    return `QQBot ${await this.getToken()}`;
  }
}
