import { proxyApi } from '../../../lib/server/api-gateway';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handler(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return proxyApi(request, (await context.params).path);
}
export { handler as GET, handler as HEAD, handler as POST, handler as DELETE };
