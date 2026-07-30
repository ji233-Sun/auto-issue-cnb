export interface Config {
  qqAppId: string;
  qqSecret: string;
  deepseekApiKey: string;
  deepseekModel: string;
  sandbox: boolean;
  cnbRepo: string;
  cnbToken: string;
  summaryDefaultN: number;
  /** 每个会话最多保留的消息条数（超出后裁剪到该值） */
  maxRecordsPerChat: number;
  dataDir: string;
  /** REST API host（含协议） */
  apiBase: string;
}

export function loadConfig(): Config {
  const sandbox = (process.env.QQ_SANDBOX ?? "false").toLowerCase() === "true";
  const config: Config = {
    qqAppId: requireEnv("QQ_APPID"),
    qqSecret: requireEnv("QQ_SECRET"),
    deepseekApiKey: requireEnv("DEEPSEEK_API_KEY"),
    deepseekModel: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
    sandbox,
    cnbRepo: process.env.CNB_REPO ?? "pvzcs/pvz-adventure-new",
    cnbToken: requireEnv("CNB_TOKEN"),
    summaryDefaultN: Number(process.env.SUMMARY_DEFAULT_N ?? 50),
    maxRecordsPerChat: Number(process.env.MESSAGE_MAX_RECORDS ?? 1000),
    dataDir: process.env.DATA_DIR ?? "data",
    apiBase: sandbox ? "https://sandbox.api.sgroup.qq.com" : "https://api.sgroup.qq.com",
  };
  return config;
}

/** demo 脚本用：只要求 Deepseek 相关配置 */
export function loadDemoConfig(): Pick<Config, "deepseekApiKey" | "deepseekModel"> {
  return {
    deepseekApiKey: requireEnv("DEEPSEEK_API_KEY"),
    deepseekModel: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
  };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`缺少环境变量 ${name}，请在 .env 中配置（参考 .env.example）`);
    process.exit(1);
  }
  return value;
}
