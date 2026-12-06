import { createMcpHandler } from '@modelcontextprotocol/server';
import type { User } from '@/domain/models';
import { bearerToken, currentUser } from '@/server/auth';
import { errorResponse } from '@/server/http';
import { createMcpServer } from '@/server/mcp';
import { coreApiFor } from '@/server/rpc';
import { ApiError } from '@/services/api/core';

export const dynamic = 'force-dynamic';

const handler = createMcpHandler(async ({ authInfo }) =>
  createMcpServer(await coreApiFor(authInfo?.extra?.user as User)),
);

async function serve(req: Request): Promise<Response> {
  try {
    const token = bearerToken(req);
    const user = token ? await currentUser(req) : null;
    if (!token || !user) {
      throw new ApiError(
        'The MCP endpoint needs a device token. Create one under Settings → Devices and AI assistants on this server and send it as "Authorization: Bearer iqz_…".',
        401,
      );
    }
    return await handler.fetch(req, {
      authInfo: { token, clientId: 'inquizitive', scopes: [], extra: { user } },
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export const POST = serve;
export const GET = serve;
export const DELETE = serve;
