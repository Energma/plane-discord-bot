import type { WorkspaceConfig } from '../config.ts';
import type { PlaneLookup } from '../plane/lookup.ts';
import {
  commentSchema,
  issueSchema,
  normalizeAction,
  userName,
  type PlaneDelivery,
  type PlaneIssue,
} from '../plane/types.ts';
import { block, inline } from './sanitize.ts';

/** The subset of Discord's embed object this bot sends (a plain object discord.js accepts as-is). */
export interface Embed {
  author?: { name: string };
  title: string;
  url: string;
  description?: string;
  color: number;
  fields: Array<{ name: string; value: string; inline: boolean }>;
  footer: { text: string };
  timestamp: string;
}

export interface FormatContext {
  ws: WorkspaceConfig;
  lookup: PlaneLookup;
  planeBaseUrl: string;
  now?: () => Date;
}

const COLOR = {
  created: 0x2ecc71,
  status: 0x3498db,
  assignees: 0x9b59b6,
  comment: 0xf1c40f,
} as const;

// Discord limits are 256 (title/author/field name), 4096 (description), 1024 (field value) and
// 6000 for the whole embed. These caps keep every embed far below the total by construction.
const MAX = { title: 200, author: 120, field: 200, description: 1500 } as const;

/**
 * Turn one Plane delivery into a Discord embed, or null when the event is not one we announce.
 * Plane sends one `updated` delivery per changed field (model_activity), so field changes other
 * than status and assignees (description autosaves, sort order, dates) are deliberately ignored:
 * announcing them would flood the channel.
 */
export async function formatDelivery(d: PlaneDelivery, ctx: FormatContext): Promise<Embed | null> {
  const action = normalizeAction(d.action);
  if (d.event === 'issue') {
    const parsed = issueSchema.safeParse(d.data);
    if (!parsed.success) return null;
    const issue = parsed.data;
    if (action === 'created') return issueCreated(d, issue, ctx);
    if (action === 'updated') {
      const field = d.activity?.field;
      if (field === 'state_id' || field === 'state') return statusChanged(d, issue, ctx);
      if (field === 'assignee_ids' || field === 'assignees') return assigneesChanged(d, issue, ctx);
    }
    return null;
  }
  if (d.event === 'issue_comment' && action === 'created') return commentCreated(d, ctx);
  return null;
}

async function issueCreated(d: PlaneDelivery, issue: PlaneIssue, ctx: FormatContext): Promise<Embed> {
  const base = await issueBase(issue, ctx);
  return {
    ...base,
    author: { name: inline(`🆕 ${actorName(d)} created a work item`, MAX.author) },
    color: COLOR.created,
    fields: await issueFields(issue, ctx, actorName(d)),
  };
}

async function statusChanged(d: PlaneDelivery, issue: PlaneIssue, ctx: FormatContext): Promise<Embed> {
  const base = await issueBase(issue, ctx);
  const oldId = typeof d.activity?.old_value === 'string' ? d.activity.old_value : undefined;
  const from = (oldId && (await ctx.lookup.state(ctx.ws, issue.project, oldId))) || undefined;
  const to = issue.state?.name;
  const change = from
    ? `${statusDot(from)} ${inline(from, 60)}  ➜  ${statusDot(to)} **${inline(to ?? '?', 60)}**`
    : `➜  ${statusDot(to)} **${inline(to ?? '?', 60)}**`;
  return {
    ...base,
    author: { name: inline(`🔄 ${actorName(d)} changed the status`, MAX.author) },
    description: change,
    color: COLOR.status,
    fields: await issueFields(issue, ctx),
  };
}

async function assigneesChanged(d: PlaneDelivery, issue: PlaneIssue, ctx: FormatContext): Promise<Embed> {
  const base = await issueBase(issue, ctx);
  const before = idList(d.activity?.old_value);
  const after = idList(d.activity?.new_value);
  const added = after.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !after.includes(id));
  const names = async (ids: string[]) =>
    (await Promise.all(ids.map((id) => nameOf(id, issue, ctx)))).map((n) => inline(n, 60)).join(', ');
  const lines: string[] = [];
  if (added.length) lines.push(`➕ ${await names(added)}`);
  if (removed.length) lines.push(`➖ ${await names(removed)}`);
  return {
    ...base,
    author: { name: inline(`👥 ${actorName(d)} changed the assignees`, MAX.author) },
    description: lines.join('\n') || 'Assignees updated',
    color: COLOR.assignees,
    fields: await issueFields(issue, ctx),
  };
}

async function commentCreated(d: PlaneDelivery, ctx: FormatContext): Promise<Embed | null> {
  const parsed = commentSchema.safeParse(d.data);
  if (!parsed.success) return null;
  const c = parsed.data;
  const identifier =
    c.project_detail?.identifier ?? (await ctx.lookup.project(ctx.ws, c.project))?.identifier;
  const seq = c.issue_detail?.sequence_id ?? undefined;
  const key = identifier && seq != null ? `${identifier}-${seq}` : undefined;
  const who = userName(c.actor_detail) ?? actorName(d);
  const text = c.comment_stripped?.trim() || '(no text — the comment may contain only an image or file)';
  const fields = [{ name: 'Priority', value: priorityBadge(c.issue_detail?.priority), inline: true }];
  return {
    author: { name: inline(`💬 ${who} commented`, MAX.author) },
    title: inline(`${key ? `${key} · ` : ''}${c.issue_detail?.name ?? 'Work item'}`, MAX.title),
    url: issueUrl(ctx, c.project, c.issue, key),
    description: quote(block(text, MAX.description - 200)),
    color: COLOR.comment,
    fields,
    footer: footer(ctx),
    timestamp: (ctx.now?.() ?? new Date()).toISOString(),
  };
}

// ---------------------------------------------------------------- shared pieces

async function issueBase(issue: PlaneIssue, ctx: FormatContext) {
  const identifier = (await ctx.lookup.project(ctx.ws, issue.project))?.identifier;
  const key = identifier && issue.sequence_id != null ? `${identifier}-${issue.sequence_id}` : undefined;
  return {
    title: inline(`${key ? `${key} · ` : ''}${issue.name}`, MAX.title),
    url: issueUrl(ctx, issue.project, issue.id, key),
    footer: footer(ctx),
    timestamp: (ctx.now?.() ?? new Date()).toISOString(),
  };
}

async function issueFields(issue: PlaneIssue, ctx: FormatContext, reporterFallback?: string) {
  const assignees = (issue.assignees ?? [])
    .map((a) => (typeof a === 'string' ? undefined : userName(a)))
    .filter((n): n is string => Boolean(n));
  const reporter =
    (issue.created_by && (await ctx.lookup.member(ctx.ws, issue.created_by))) || reporterFallback || '—';
  return [
    { name: 'Status', value: `${statusDot(issue.state?.name)} ${inline(issue.state?.name ?? '—', MAX.field)}`, inline: true },
    { name: 'Priority', value: priorityBadge(issue.priority), inline: true },
    {
      name: assignees.length > 1 ? 'Assignees' : 'Assignee',
      value: inline(assignees.join(', ') || 'Unassigned', MAX.field),
      inline: true,
    },
    { name: 'Reporter', value: inline(reporter, MAX.field), inline: true },
  ];
}

/** Assignee ids come in as a list, or as a JSON string of a list from older Plane payloads. */
function idList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (typeof value === 'string') {
    try {
      return idList(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
}

async function nameOf(userId: string, issue: PlaneIssue, ctx: FormatContext): Promise<string> {
  // Current assignees arrive expanded in the payload; only removed ones need a lookup.
  const expanded = (issue.assignees ?? []).find((a) => typeof a !== 'string' && a.id === userId);
  if (expanded && typeof expanded !== 'string') {
    const n = userName(expanded);
    if (n) return n;
  }
  return (await ctx.lookup.member(ctx.ws, userId)) ?? 'a member';
}

function actorName(d: PlaneDelivery): string {
  return userName(d.activity?.actor) ?? 'Someone';
}

function priorityLabel(p: string | null | undefined): string {
  if (!p || p === 'none') return 'None';
  return p.charAt(0).toUpperCase() + p.slice(1);
}

const PRIORITY_DOT: Record<string, string> = { urgent: '🔴', high: '🟠', medium: '🟡', low: '🔵' };

function priorityBadge(p: string | null | undefined): string {
  return `${PRIORITY_DOT[p ?? ''] ?? '⚪'} ${priorityLabel(p)}`;
}

/** States are free-form per project, so the dot follows words in the name. */
function statusDot(name: string | null | undefined): string {
  const n = (name ?? '').toLowerCase();
  if (/block/.test(n)) return '🔴';
  if (/review|test/.test(n)) return '🟣';
  if (/progress/.test(n)) return '🟡';
  if (/done|deploy/.test(n)) return '🟢';
  if (/todo|to do/.test(n)) return '🔵';
  return '⚪';
}

function quote(text: string): string {
  return text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
    .slice(0, MAX.description);
}

function issueUrl(ctx: FormatContext, projectId: string, issueId: string, key?: string): string {
  const base = `${ctx.planeBaseUrl}/${ctx.ws.slug}`;
  return key ? `${base}/browse/${key}/` : `${base}/projects/${projectId}/issues/${issueId}/`;
}

function footer(ctx: FormatContext) {
  return { text: `Plane · ${ctx.ws.slug}` };
}
