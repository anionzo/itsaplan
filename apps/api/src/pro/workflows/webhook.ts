import { timingSafeEqual } from 'node:crypto';
import { Elysia, t } from 'elysia';
import { db } from '@repo/db';
import { eq } from 'drizzle-orm';
import { HttpError } from '#shared/lib';
import { errors } from '#shared/responses';
import { workflow } from './tables';
import { startWebhookRun } from './service';

// The inbound webhook trigger, public by design: a delivery carries no session,
// so the per-workflow secret in the path is the authentication, as the git
// webhook receiver's is. Mounted on the root app next to the public forms; the
// planner's session guard would answer 401 before the secret is ever read.
// Starts cost money — each delivery queues agent runs — so the route is
// rate-limited per IP exactly as the public form submissions are.

// Deliveries per IP: 10 a minute, the order of the auth endpoints' own limits.
const deliveriesByIp = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const stamps = (deliveriesByIp.get(ip) ?? []).filter((at) => now - at < windowMs);
  if (stamps.length >= 10) {
    deliveriesByIp.set(ip, stamps);
    return true;
  }
  stamps.push(now);
  deliveriesByIp.set(ip, stamps);
  return false;
}

function secretMatches(stored: string, given: string): boolean {
  const a = Buffer.from(stored);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

// The payload the first step reads, truncated sanely: a webhook body can be
// megabytes of noise, and the step input is a prompt, not a pipe.
const MAX_PAYLOAD_CHARS = 4000;

function payloadText(body: unknown): string | null {
  if (body == null) return null;
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return text.length > MAX_PAYLOAD_CHARS ? `${text.slice(0, MAX_PAYLOAD_CHARS)}…` : text;
}

export const proWorkflowWebhookRoutes = new Elysia({
  name: 'pro-workflows-webhook',
  detail: { tags: ['Workflows'] },
}).post(
  '/webhooks/workflow/:workflowId/:secret',
  async ({ params, body, request, set }) => {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    if (rateLimited(ip)) throw new HttpError(429, 'Too many deliveries');
    const [row] = await db
      .select({ id: workflow.id, webhookSecret: workflow.webhookSecret })
      .from(workflow)
      .where(eq(workflow.id, params.workflowId));
    if (!row) throw new HttpError(404, 'Unknown webhook');
    if (!row.webhookSecret || !secretMatches(row.webhookSecret, params.secret)) {
      throw new HttpError(401, 'Invalid secret');
    }
    const started = await startWebhookRun(row.id, payloadText(body));
    set.status = 201;
    return started;
  },
  {
    params: t.Object({ workflowId: t.Numeric(), secret: t.String() }),
    body: t.Optional(t.Any()),
    response: { 201: t.Any(), ...errors(401, 404, 409, 429) },
    detail: {
      summary: 'Trigger a workflow run by webhook',
      description:
        'Start a run of the workflow the secret belongs to. Public: the secret in the path ' +
        'is the authentication. The JSON body becomes the first step input, truncated to ' +
        '4,000 characters. Rate-limited to 10 deliveries a minute per IP. 409 when the ' +
        'workflow is disabled.',
    },
  },
);
