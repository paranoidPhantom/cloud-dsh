import { AdminError, authorize, snapshot, update } from '@/lib/admin';

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function failure(error: unknown) {
  if (error instanceof AdminError) return reply({ error: error.message }, error.status);
  return reply({ error: 'Configuration unavailable. Check file permissions and format.' }, 503);
}

export function GET(request: Request) {
  try {
    const session = authorize(request.headers);
    return reply(snapshot(session, new URL(request.url).searchParams.get('uid') ?? undefined));
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      throw new AdminError('Expected JSON.', 415);
    }
    const body = await request.json().catch(() => null);
    update(authorize(request.headers, true), body);
    return reply({ saved: true });
  } catch (error) { return failure(error); }
}
