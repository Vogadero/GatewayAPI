import { z } from 'zod';

export const providerSchema = z.object({
  name: z.string().min(1, '请输入 Provider 名称'),
  kind: z.enum(['anthropic', 'openai-compatible']),
  baseUrl: z.string().url('请输入有效的 Base URL'),
  apiKey: z.string().min(1, '请输入 API Key'),
  defaultModel: z.string().min(1, '请输入默认模型'),
  modelPrefixes: z.array(z.string().trim()).optional(),
  enabled: z.boolean().optional(),
  tenantId: z.string().trim().min(1).nullable().optional(),
});

export const settingsSchema = z.object({
  routingStrategy: z.enum(['priority', 'round-robin']).optional(),
  dailyTokenLimit: z.number().int().positive().nullable().optional(),
  dailySoftLimitRatio: z.number().min(0).max(1).optional(),
  retryOnRateLimit: z.boolean().optional(),
  monthlyCostBudget: z.number().positive().nullable().optional(),
  monthlyCostHardBudget: z.number().positive().nullable().optional(),
  maxLogs: z.number().int().min(100).max(2000).optional(),
  modelCacheRefreshHours: z.number().min(0).max(168).optional(),
  clientDailyTokenLimit: z.number().int().positive().nullable().optional(),
  alertWebhookUrl: z.union([z.string().url(), z.literal(''), z.null()]).optional(),
  alertOnSoftBudget: z.boolean().optional(),
  alertOnHardBudget: z.boolean().optional(),
  alertOnHighErrorRate: z.boolean().optional(),
  alertErrorRateThreshold: z.number().min(0).max(1).optional(),
  alertChannel: z.enum(['webhook', 'dingtalk', 'email-webhook', 'smtp']).optional(),
  alertDingTalkSecret: z.union([z.string().trim().min(1), z.literal(''), z.null()]).optional(),
  alertCooldownMinutes: z.number().int().min(1).max(1440).optional(),
  alertQuietHoursStart: z.number().int().min(0).max(23).nullable().optional(),
  alertQuietHoursEnd: z.number().int().min(0).max(23).nullable().optional(),
});

export const tenantSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().min(1, '请输入租户名称'),
  dailyTokenLimit: z.number().int().positive().nullable().optional(),
  enabled: z.boolean().optional(),
  notes: z.string().trim().nullable().optional(),
});

export const modelAliasSchema = z.object({
  name: z.string().min(1, '请输入别名模型'),
  targetModel: z.string().min(1, '请输入目标模型'),
  providerId: z.string().min(1).nullable().optional(),
});

export const modelCostSchema = z.object({
  model: z.string().min(1, '请输入模型名称'),
  inputPerMillion: z.number().min(0),
  outputPerMillion: z.number().min(0),
  currency: z.string().min(1).default('USD'),
  monthlyBudget: z.number().positive().nullable().optional(),
});

export const clientCredentialSchema = z.object({
  name: z.string().min(1, '请输入客户端名称'),
  clientId: z.string().trim().min(1).optional(),
  token: z.string().trim().min(8).optional(),
  dailyTokenLimit: z.number().int().positive().nullable().optional(),
  enabled: z.boolean().optional(),
  tenantId: z.string().trim().min(1).nullable().optional(),
});

export const localAuthHeader = 'x-api-key';
export const adminAuthHeader = 'x-admin-token';
export const providerOverrideHeader = 'x-gateway-provider-id';
export const clientIdHeader = 'x-gateway-client-id';
export const tenantIdHeader = 'x-gateway-tenant-id';

export type AnthropicErrorType =
  | 'invalid_request_error'
  | 'authentication_error'
  | 'permission_error'
  | 'not_found_error'
  | 'request_too_large'
  | 'rate_limit_error'
  | 'api_error'
  | 'overloaded_error';

/**
 * 生成 Anthropic Messages API 兼容的错误响应，便于 Claude Code / SDK 按标准错误结构解析。
 */
export function anthropicErrorResponse(type: AnthropicErrorType, message: string, init?: ResponseInit) {
  return Response.json({ type: 'error', error: { type, message } }, init);
}

/**
 * 本地代理入口 token（环境变量，默认 sk-local-dev）。
 */
export function getLocalAccessToken() {
  return process.env.LOCAL_GATEWAY_PROXY_TOKEN || process.env.LOCAL_GATEWAY_TOKEN || 'sk-local-dev';
}

/**
 * 管理端 token（环境变量，默认 sk-local-dev）。
 */
export function getAdminAccessToken() {
  return process.env.LOCAL_GATEWAY_ADMIN_TOKEN || process.env.LOCAL_GATEWAY_TOKEN || 'sk-local-dev';
}

/**
 * 从自定义头或 Authorization Bearer 提取 token。
 * @param acceptBearer 是否接受 Bearer 方案
 */
function tokenFromRequest(request: Request, headerName: string, acceptBearer = true) {
  const auth = acceptBearer ? request.headers.get('authorization') : null;
  const explicitToken = request.headers.get(headerName);
  const bearer = auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : null;
  return explicitToken ?? bearer;
}

/**
 * 校验访问本地代理的令牌，只保护本机代理入口，不替代上游 Provider Key。
 * 支持全局 proxy token，或 Dashboard 中创建的客户端独立 token。
 */
export async function validateLocalAccess(request: Request) {
  const expected = getLocalAccessToken();
  const token = tokenFromRequest(request, localAuthHeader);
  const tenantId = request.headers.get(tenantIdHeader)?.trim() || null;

  if (token === expected) {
    return {
      error: null as Response | null,
      clientId: request.headers.get(clientIdHeader)?.trim() || null,
      dailyTokenLimit: null as number | null,
      tenantId,
    };
  }

  // 延迟导入 store，避免 config 与 store 循环依赖。
  const { store } = await import('./store');
  const client = token ? await store.findClientByToken(token) : null;
  if (client) {
    return {
      error: null as Response | null,
      clientId: request.headers.get(clientIdHeader)?.trim() || client.clientId,
      dailyTokenLimit: client.dailyTokenLimit,
      tenantId: tenantId || client.tenantId || null,
    };
  }

  return {
    error: anthropicErrorResponse('authentication_error', 'Invalid local gateway token', { status: 401 }),
    clientId: null as string | null,
    dailyTokenLimit: null as number | null,
    tenantId: null as string | null,
  };
}

/**
 * 校验管理端 API 令牌，避免浏览器侧管理接口在非本机环境下裸露 Provider 配置。
 */
export function validateAdminAccess(request: Request) {
  const expected = getAdminAccessToken();
  // 管理端只接受专用 x-admin-token，避免代理 Bearer token 被误用于管理接口。
  const token = tokenFromRequest(request, adminAuthHeader, false);

  if (token === expected) {
    return null;
  }

  return Response.json({ error: 'Invalid local gateway admin token' }, { status: 401 });
}

/**
 * 解析 JSON 请求体，避免路由在空 body 或非法 JSON 时返回 500。
 */
export async function parseJsonBody(request: Request) {
  try {
    return { ok: true as const, data: await request.json() };
  } catch {
    return { ok: false as const, response: Response.json({ error: 'Invalid JSON body' }, { status: 400 }) };
  }
}

