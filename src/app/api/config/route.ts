import { z } from 'zod';
import { modelAliasSchema, modelCostSchema, parseJsonBody, providerSchema, settingsSchema, validateAdminAccess } from '@/lib/config';
import { decryptSecret, decryptWithPassphrase, encryptWithPassphrase, type EncryptedBackupEnvelope } from '@/lib/security';
import { store } from '@/lib/store';
import { nowIso } from '@/lib/utils';

export const runtime = 'nodejs';

const importConfigSchema = z.object({
  providers: z.array(providerSchema).optional().default([]),
  aliases: z.array(modelAliasSchema).optional().default([]),
  costs: z.array(modelCostSchema).optional().default([]),
  settings: settingsSchema.optional(),
});

const backupExportSchema = z.object({
  passphrase: z.string().min(8, 'passphrase 至少 8 位'),
});

const backupImportSchema = z.object({
  passphrase: z.string().min(1, '请输入 passphrase'),
  backup: z.object({
    format: z.literal('cc-gateway-backup'),
    version: z.literal(1),
    kdf: z.literal('scrypt'),
    salt: z.string().min(1),
    iv: z.string().min(1),
    tag: z.string().min(1),
    ciphertext: z.string().min(1),
    createdAt: z.string().min(1),
  }),
});

/**
 * 导出管理端可分享的脱敏配置。Provider Key 只暴露 hasApiKey，避免误下载真实密钥。
 */
/**
 * 列出 配置导入导出。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const [providers, aliases, costs, settings] = await Promise.all([
    store.listProviderSummaries(),
    store.listAliases(),
    store.listCosts(),
    store.getSettings(),
  ]);
  return Response.json({
    schemaVersion: 2,
    exportedAt: nowIso(),
    providers,
    aliases,
    costs,
    settings,
  });
}

/**
 * 从显式 JSON 导入 Provider。导入格式要求包含明文 apiKey；脱敏导出文件不能直接恢复密钥。
 * 也可导入 `{ mode: 'backup', passphrase, backup }` 加密备份包。
 */
/**
 * 创建 配置导入导出。
 * @requires x-admin-token
 */
export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const raw = body.data as Record<string, unknown>;
  if (raw && typeof raw === 'object' && raw.mode === 'backup') {
    const parsedBackup = backupImportSchema.safeParse(raw);
    if (!parsedBackup.success) {
      return Response.json({ error: parsedBackup.error.flatten() }, { status: 400 });
    }
    try {
      const plaintext = decryptWithPassphrase(parsedBackup.data.backup as EncryptedBackupEnvelope, parsedBackup.data.passphrase);
      const decoded = JSON.parse(plaintext) as unknown;
      const parsed = importConfigSchema.safeParse(decoded);
      if (!parsed.success) {
        return Response.json({ error: parsed.error.flatten() }, { status: 400 });
      }
      const imported = await importPlainConfig(parsed.data);
      return Response.json({ mode: 'backup', ...imported }, { status: 201 });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
    }
  }

  if (raw && typeof raw === 'object' && raw.mode === 'export-backup') {
    const parsed = backupExportSchema.safeParse(raw);
    if (!parsed.success) {
      return Response.json({ error: parsed.error.flatten() }, { status: 400 });
    }
    const backup = await exportEncryptedBackup(parsed.data.passphrase);
    return Response.json(backup);
  }

  const parsed = importConfigSchema.safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const imported = await importPlainConfig(parsed.data);
  return Response.json(imported, { status: 201 });
}

async function importPlainConfig(data: z.infer<typeof importConfigSchema>) {
  const createdProviders = [];
  const createdAliases = [];
  const createdCosts = [];

  for (const provider of data.providers) {
    // 逐个复用 store.createProvider，保持默认 Provider 自动选择逻辑一致。
    createdProviders.push(store.toProviderSummary(await store.createProvider(provider)));
  }
  for (const alias of data.aliases) {
    // 与 /api/aliases 保持一致：缺省 providerId 视为不绑定 Provider，而不是传入 undefined。
    createdAliases.push(await store.createAlias({ ...alias, providerId: alias.providerId ?? null }));
  }
  for (const cost of data.costs) {
    createdCosts.push(await store.createCost(cost));
  }
  if (data.settings) {
    await store.updateSettings(data.settings);
  }

  return {
    imported: {
      providers: createdProviders.length,
      aliases: createdAliases.length,
      costs: createdCosts.length,
      settings: Boolean(data.settings),
    },
    providers: createdProviders,
    aliases: createdAliases,
    costs: createdCosts,
  };
}

/**
 * 导出包含明文上游密钥的加密备份；仅在用户提供 passphrase 时生成，避免默认明文落盘。
 */
async function exportEncryptedBackup(passphrase: string) {
  const [providers, aliases, costs, settings] = await Promise.all([
    store.listProviders(),
    store.listAliases(),
    store.listCosts(),
    store.getSettings(),
  ]);

  const payload = {
    schemaVersion: 3,
    exportedAt: nowIso(),
    providers: providers.map((provider) => ({
      name: provider.name,
      kind: provider.kind,
      baseUrl: provider.baseUrl,
      apiKey: decryptSecret(provider.apiKey),
      defaultModel: provider.defaultModel,
      modelPrefixes: provider.modelPrefixes,
      enabled: provider.enabled,
    })),
    aliases: aliases.map((alias) => ({
      name: alias.name,
      targetModel: alias.targetModel,
      providerId: alias.providerId,
    })),
    costs: costs.map((cost) => ({
      model: cost.model,
      inputPerMillion: cost.inputPerMillion,
      outputPerMillion: cost.outputPerMillion,
      currency: cost.currency,
    })),
    settings,
  };

  const backup = encryptWithPassphrase(JSON.stringify(payload), passphrase, nowIso());
  return {
    mode: 'export-backup',
    schemaVersion: 3,
    exportedAt: nowIso(),
    backup,
  };
}
