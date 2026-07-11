import { clientCredentialSchema, parseJsonBody, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;
  return Response.json(await store.listClients());
}

export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = clientCredentialSchema.safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const created = await store.createClient(parsed.data);
  // 创建时一次性返回明文 token，后续列表只返回预览。
  return Response.json(created, { status: 201 });
}
