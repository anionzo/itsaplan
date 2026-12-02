import { db, aiAgent } from '@repo/db';
import { eq } from 'drizzle-orm';
import { onProjectEvent, type ProjectEvent } from '#modules/webhooks/emit';
import { actorId } from '#modules/issues/activity';

// The shared half of the fork's issue-event triggers. One onProjectEvent
// listener does the mapping every consumer needs — which trigger type the
// webhook event feeds, the agent-actor loop guard, the label-added half of
// issue.label_changed, the issue ids out of the payloads — and fans the result
// out to the registered handlers: issue-event schedules and workflow triggers.
// Neither consumer listens itself, so the guard and the mapping exist exactly
// once.

// The four issue-event trigger types this build knows. The strings are fixed:
// the web dialog names them, and a schedule or workflow stored with one must
// keep meaning it.
export const ISSUE_EVENT_TYPES = [
  'issue.created',
  'issue.assigned',
  'issue.label_added',
  'comment.created',
] as const;

export type IssueEventType = (typeof ISSUE_EVENT_TYPES)[number];

// Webhook events and the trigger type they feed. The label trigger fires off
// issue.label_changed because that is what the core emits; the added half is
// separated below.
const EVENT_TO_TYPE: Record<string, IssueEventType> = {
  'issue.created': 'issue.created',
  'issue.assigned': 'issue.assigned',
  'issue.label_changed': 'issue.label_added',
  'comment.created': 'comment.created',
};

export interface IssueTriggerEvent {
  projectId: number;
  type: IssueEventType;
  issueIds: number[];
  // The user whose change fired the event, null for a system actor. An agent's
  // changes never reach here.
  userId: string | null;
  payloads: Record<string, unknown>[];
}

export type IssueTriggerHandler = (event: IssueTriggerEvent) => Promise<void>;

const handlers: IssueTriggerHandler[] = [];

// Registering the same handler twice is a no-op, so an installer re-run in a
// test never stacks a second consumer. Returns the call that removes it.
export function addIssueTriggerHandler(handler: IssueTriggerHandler): () => void {
  if (!handlers.includes(handler)) handlers.push(handler);
  return () => {
    const at = handlers.indexOf(handler);
    if (at >= 0) handlers.splice(at, 1);
  };
}

async function isAgentUser(userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: aiAgent.id })
    .from(aiAgent)
    .where(eq(aiAgent.userId, userId))
    .limit(1);
  return rows.length > 0;
}

async function onIssueEvent({ projectId, type, actor, load }: ProjectEvent): Promise<void> {
  const triggerType = EVENT_TO_TYPE[type];
  if (!triggerType || handlers.length === 0) return;
  // A change made by any agent starts no run, or one agent's output would feed
  // the next agent's trigger forever.
  const userId = actorId(actor);
  if (userId && (await isAgentUser(userId))) return;

  const payloads = (await load()) as Record<string, unknown>[];
  if (type === 'issue.label_changed') {
    // The core event covers removals too; only a change that added a label fires.
    const added = payloads.some((payload) => {
      const change = payload.labelChange as { added?: unknown[] } | undefined;
      return (change?.added?.length ?? 0) > 0;
    });
    if (!added) return;
  }
  const key = type === 'comment.created' ? 'issueId' : 'id';
  const issueIds = [
    ...new Set(
      payloads.map((payload) => payload[key]).filter((id): id is number => typeof id === 'number'),
    ),
  ];
  if (issueIds.length === 0) return;

  for (const handler of handlers) {
    try {
      await handler({ projectId, type: triggerType, issueIds, userId, payloads });
    } catch (error) {
      console.error('[issue-events] trigger handler failed:', error);
    }
  }
}

let uninstall: (() => void) | null = null;

// Installs the one listener. Idempotent: the listener only fans out to the
// handler list, so it never needs replacing once bound.
export function installIssueEventListener(): void {
  uninstall ??= onProjectEvent(onIssueEvent);
}
