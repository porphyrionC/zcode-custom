import type { DatabaseSync } from "node:sqlite";
import type {
  SessionId,
  SessionMemo,
  SessionMemoMarkResult,
  SessionMemoStatus,
  SessionMemoUpsertInput,
  SessionMemoUpsertResult,
} from "@zcode/contracts";
import { decodeMemoRow } from "../codecs.js";
import { encodeJson } from "../json.js";
import type { MemoRow } from "../rows.js";
import { touchSession } from "./sessions.js";

const DEFAULT_LIST_STATUSES: readonly SessionMemoStatus[] = ["open", "resolved"];
const PRIORITY_ORDER_SQL = `
  case priority
    when 'high' then 0
    when 'medium' then 1
    else 2
  end
`;

export async function listMemos(
  db: DatabaseSync,
  input: { sessionID: SessionId; statuses?: readonly SessionMemoStatus[]; limit?: number },
): Promise<SessionMemo[]> {
  const statuses = input.statuses?.length ? input.statuses : DEFAULT_LIST_STATUSES;
  const limit = normalizeLimit(input.limit, 20, 50);
  const placeholders = statuses.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `
      select * from memo
      where session_id = ?
        and status in (${placeholders})
      order by ${PRIORITY_ORDER_SQL}, time_updated desc
      limit ?
      `,
    )
    .all(input.sessionID, ...statuses, limit) as unknown as MemoRow[];

  return rows.map(decodeMemoRow);
}

export async function searchMemos(
  db: DatabaseSync,
  input: {
    sessionID: SessionId;
    query: string;
    statuses?: readonly SessionMemoStatus[];
    limit?: number;
  },
): Promise<SessionMemo[]> {
  const query = input.query.trim();
  if (query.length === 0) return [];

  const statuses = input.statuses?.length ? input.statuses : DEFAULT_LIST_STATUSES;
  const limit = normalizeLimit(input.limit, 8, 20);
  const placeholders = statuses.map(() => "?").join(", ");
  const ftsQuery = buildFtsQuery(query);

  if (ftsQuery) {
    try {
      const rows = db
        .prepare(
          `
          select m.* from memo_fts
          join memo m on m.rowid = memo_fts.rowid
          where memo_fts match ?
            and m.session_id = ?
            and m.status in (${placeholders})
          order by bm25(memo_fts), ${PRIORITY_ORDER_SQL.replaceAll("priority", "m.priority")},
            m.time_updated desc
          limit ?
          `,
        )
        .all(ftsQuery, input.sessionID, ...statuses, limit) as unknown as MemoRow[];
      if (rows.length > 0) return rows.map(decodeMemoRow);
    } catch {
      // FTS tokenization can reject short/odd queries; fall through to LIKE.
    }
  }

  const like = `%${query}%`;
  const rows = db
    .prepare(
      `
      select * from memo
      where session_id = ?
        and status in (${placeholders})
        and (
          title like ?
          or description like ?
          or body like ?
          or tags like ?
        )
      order by ${PRIORITY_ORDER_SQL}, time_updated desc
      limit ?
      `,
    )
    .all(input.sessionID, ...statuses, like, like, like, like, limit) as unknown as MemoRow[];

  return rows.map(decodeMemoRow);
}

export async function getMemo(
  db: DatabaseSync,
  input: { sessionID: SessionId; id: string },
): Promise<SessionMemo | null> {
  const row = db
    .prepare("select * from memo where session_id = ? and id = ?")
    .get(input.sessionID, input.id) as unknown as MemoRow | undefined;
  return row ? decodeMemoRow(row) : null;
}

export async function upsertMemos(
  db: DatabaseSync,
  input: { sessionID: SessionId; memos: readonly SessionMemoUpsertInput[] },
): Promise<SessionMemoUpsertResult[]> {
  if (input.memos.length === 0) return [];

  const now = Date.now();
  db.exec("begin immediate");
  try {
    const results = input.memos.map((memo) => upsertMemoRow(db, input.sessionID, memo, now));
    touchSession(db, input.sessionID, now);
    db.exec("commit");
    return results;
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}

function upsertMemoRow(
  db: DatabaseSync,
  sessionID: SessionId,
  input: SessionMemoUpsertInput,
  now: number,
): SessionMemoUpsertResult {
  if (input.status === "deleted") {
    return { memo: null, conflict: true, reason: "models cannot delete memos" };
  }

  const existing = input.id
    ? (db
        .prepare("select * from memo where session_id = ? and id = ?")
        .get(sessionID, input.id) as unknown as MemoRow | undefined)
    : undefined;

  if (input.id && !existing) {
    return { memo: null, conflict: true, reason: "memo_not_found" };
  }
  if (existing?.status === "deleted") {
    return { memo: null, conflict: true, reason: "memo_deleted_by_user" };
  }
  if (
    existing &&
    input.expectedVersion !== undefined &&
    existing.version !== input.expectedVersion
  ) {
    return {
      memo: null,
      conflict: true,
      reason: `version_conflict: expected ${input.expectedVersion}, actual ${existing.version}`,
    };
  }

  const status = input.status ?? (existing?.status as SessionMemoStatus | undefined) ?? "open";
  const resolution = input.resolution ?? existing?.resolution ?? undefined;
  if (status === "resolved" && !resolution) {
    return { memo: null, conflict: true, reason: "resolution_required" };
  }

  const title = input.title;
  const description = input.description;
  const body = input.body ?? existing?.body ?? "";
  const priority = input.priority ?? (existing?.priority as MemoRow["priority"]) ?? "medium";
  const tags = input.tags ?? (existing ? (JSON.parse(existing.tags) as string[]) : []);
  const author = input.author ?? (existing?.author as MemoRow["author"]) ?? "model";
  const sourceMessageID = input.sourceMessageID ?? existing?.source_message_id ?? null;
  const evidence =
    input.evidence ?? (existing ? (JSON.parse(existing.evidence) as unknown[]) : []);
  const dependsOn =
    input.dependsOn ?? (existing ? (JSON.parse(existing.depends_on) as string[]) : []);
  const supersedes = input.supersedes ?? existing?.supersedes ?? null;

  const id = existing?.id ?? `m_${crypto.randomUUID()}`;
  const version = existing ? existing.version + 1 : 1;
  const createdAt = existing?.time_created ?? now;

  db.prepare(
    `
    insert into memo (
      id, session_id, title, description, body, status, priority, tags, author,
      source_message_id, evidence, depends_on, resolution, supersedes, version,
      time_created, time_updated, time_last_read, read_count
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    on conflict(id) do update set
      title = excluded.title,
      description = excluded.description,
      body = excluded.body,
      status = excluded.status,
      priority = excluded.priority,
      tags = excluded.tags,
      author = excluded.author,
      source_message_id = excluded.source_message_id,
      evidence = excluded.evidence,
      depends_on = excluded.depends_on,
      resolution = excluded.resolution,
      supersedes = excluded.supersedes,
      version = excluded.version,
      time_updated = excluded.time_updated
    `,
  ).run(
    id,
    sessionID,
    title,
    description,
    body,
    status,
    priority,
    encodeJson(tags) ?? "[]",
    author,
    sourceMessageID,
    encodeJson(evidence) ?? "[]",
    encodeJson(dependsOn) ?? "[]",
    resolution ?? null,
    supersedes,
    version,
    createdAt,
    now,
    existing?.time_last_read ?? null,
    existing?.read_count ?? 0,
  );

  const row = db
    .prepare("select * from memo where session_id = ? and id = ?")
    .get(sessionID, id) as unknown as MemoRow | undefined;
  return { memo: row ? decodeMemoRow(row) : null };
}

export async function markMemo(
  db: DatabaseSync,
  input: {
    sessionID: SessionId;
    id: string;
    status: Exclude<SessionMemoStatus, "deleted">;
    resolution?: string;
    expectedVersion?: number;
    actor: "model" | "user";
  },
): Promise<SessionMemoMarkResult> {
  const row = db
    .prepare("select * from memo where session_id = ? and id = ?")
    .get(input.sessionID, input.id) as unknown as MemoRow | undefined;
  if (!row) return { memo: null, conflict: true, reason: "memo_not_found" };
  if (input.expectedVersion !== undefined && row.version !== input.expectedVersion) {
    return {
      memo: null,
      conflict: true,
      reason: `version_conflict: expected ${input.expectedVersion}, actual ${row.version}`,
    };
  }

  const resolution = input.resolution ?? row.resolution ?? undefined;
  if (input.status === "resolved" && !resolution) {
    return { memo: null, conflict: true, reason: "resolution_required" };
  }

  const now = Date.now();
  db.prepare(
    `
    update memo
    set status = ?, resolution = ?, author = ?, version = version + 1, time_updated = ?
    where session_id = ? and id = ?
    `,
  ).run(input.status, resolution ?? null, input.actor, now, input.sessionID, input.id);
  touchSession(db, input.sessionID, now);

  const updated = db
    .prepare("select * from memo where session_id = ? and id = ?")
    .get(input.sessionID, input.id) as unknown as MemoRow | undefined;
  return { memo: updated ? decodeMemoRow(updated) : null };
}

export async function deleteMemo(
  db: DatabaseSync,
  input: { sessionID: SessionId; id: string; expectedVersion?: number; actor: "user" },
): Promise<SessionMemoMarkResult> {
  const row = db
    .prepare("select * from memo where session_id = ? and id = ?")
    .get(input.sessionID, input.id) as unknown as MemoRow | undefined;
  if (!row) return { memo: null, conflict: true, reason: "memo_not_found" };
  if (input.expectedVersion !== undefined && row.version !== input.expectedVersion) {
    return {
      memo: null,
      conflict: true,
      reason: `version_conflict: expected ${input.expectedVersion}, actual ${row.version}`,
    };
  }

  const now = Date.now();
  db.prepare(
    `
    update memo
    set status = 'deleted', author = ?, version = version + 1, time_updated = ?
    where session_id = ? and id = ?
    `,
  ).run(input.actor, now, input.sessionID, input.id);
  touchSession(db, input.sessionID, now);

  const updated = db
    .prepare("select * from memo where session_id = ? and id = ?")
    .get(input.sessionID, input.id) as unknown as MemoRow | undefined;
  return { memo: updated ? decodeMemoRow(updated) : null };
}

export async function recordMemoRead(
  db: DatabaseSync,
  input: { sessionID: SessionId; id: string; readAt?: number },
): Promise<void> {
  db.prepare(
    `
    update memo
    set time_last_read = ?, read_count = read_count + 1
    where session_id = ? and id = ?
    `,
  ).run(input.readAt ?? Date.now(), input.sessionID, input.id);
}

function buildFtsQuery(query: string): string | null {
  const tokens = query
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3)
    .slice(0, 8);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" OR ");
}

function normalizeLimit(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(1, Math.trunc(value)));
}