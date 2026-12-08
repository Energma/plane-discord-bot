import { z } from 'zod';

/**
 * The parts of a Plane webhook delivery this bot reads. Shapes come from
 * plane/bgtasks/webhook_task.py and the serializers it uses (IssueExpandSerializer for
 * `issue`, IssueCommentSerializer for `issue_comment`, UserLiteSerializer for the actor).
 * Schemas are loose (`.loose()`, optional fields) on purpose: Plane adds fields between
 * releases and the bot must keep working, only ignoring what it does not know.
 */

const id = z.string();

export const userSchema = z
  .object({
    id,
    display_name: z.string().nullish(),
    first_name: z.string().nullish(),
    last_name: z.string().nullish(),
  })
  .loose();
export type PlaneUser = z.infer<typeof userSchema>;

const stateSchema = z.object({ id, name: z.string(), group: z.string().nullish() }).loose();

export const issueSchema = z
  .object({
    id,
    name: z.string(),
    sequence_id: z.number().nullish(),
    priority: z.string().nullish(),
    project: id,
    workspace: id.nullish(),
    created_by: id.nullish(),
    // Expanded by the webhook task (context expand=["labels", "assignees"]).
    state: stateSchema.nullish(),
    state_id: id.nullish(),
    assignees: z.array(z.union([userSchema, id])).nullish(),
    type: id.nullish(),
    type_id: id.nullish(),
  })
  .loose();
export type PlaneIssue = z.infer<typeof issueSchema>;

export const commentSchema = z
  .object({
    id,
    issue: id,
    project: id,
    comment_stripped: z.string().nullish(),
    comment_html: z.string().nullish(),
    actor_detail: userSchema.nullish(),
    issue_detail: z
      .object({ id, name: z.string(), sequence_id: z.number().nullish(), priority: z.string().nullish() })
      .loose()
      .nullish(),
    project_detail: z.object({ id, identifier: z.string(), name: z.string().nullish() }).loose().nullish(),
  })
  .loose();
export type PlaneComment = z.infer<typeof commentSchema>;

export const deliverySchema = z
  .object({
    event: z.string(),
    // webhook_task maps HTTP verbs to create/update/delete, but model_activity passes the
    // verbs created/updated/deleted through unchanged; accept both spellings.
    action: z.string(),
    webhook_id: z.string().nullish(),
    workspace_id: z.string().nullish(),
    workspace_slug: z.string(),
    data: z.unknown(),
    activity: z
      .object({
        field: z.string().nullish(),
        old_value: z.unknown(),
        new_value: z.unknown(),
        actor: userSchema.nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();
export type PlaneDelivery = z.infer<typeof deliverySchema>;

export type Action = 'created' | 'updated' | 'deleted' | 'other';

export function normalizeAction(action: string): Action {
  switch (action) {
    case 'created':
    case 'create':
      return 'created';
    case 'updated':
    case 'update':
      return 'updated';
    case 'deleted':
    case 'delete':
      return 'deleted';
    default:
      return 'other';
  }
}

export function userName(user: PlaneUser | null | undefined): string | undefined {
  if (!user) return undefined;
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return user.display_name || full || undefined;
}
