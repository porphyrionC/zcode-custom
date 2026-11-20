// 0025 会话备忘录：session-scoped working notes + trigram FTS.
// 只属于单个会话，随 session 删除级联；不做项目级共享。
export const SESSION_MEMO_MIGRATION_SQL = `
create table if not exists memo (
  id text primary key,
  session_id text not null references session(id) on delete cascade,
  title text not null,
  description text not null,
  body text not null default '',
  status text not null check(status in ('open', 'resolved', 'superseded', 'archived', 'deleted')),
  priority text not null check(priority in ('high', 'medium', 'low')),
  tags text not null default '[]',
  author text not null check(author in ('model', 'user')),
  source_message_id text,
  evidence text not null default '[]',
  depends_on text not null default '[]',
  resolution text,
  supersedes text,
  version integer not null default 1,
  time_created integer not null,
  time_updated integer not null,
  time_last_read integer,
  read_count integer not null default 0
);

create index if not exists memo_session_status_idx
  on memo(session_id, status, priority);
create index if not exists memo_session_updated_idx
  on memo(session_id, time_updated);

create virtual table if not exists memo_fts using fts5(
  title,
  description,
  body,
  tags,
  content='memo',
  content_rowid='rowid',
  tokenize='trigram'
);

create trigger if not exists memo_fts_ai after insert on memo begin
  insert into memo_fts(rowid, title, description, body, tags)
  values (new.rowid, new.title, new.description, new.body, new.tags);
end;

create trigger if not exists memo_fts_ad after delete on memo begin
  insert into memo_fts(memo_fts, rowid, title, description, body, tags)
  values ('delete', old.rowid, old.title, old.description, old.body, old.tags);
end;

create trigger if not exists memo_fts_au after update of title, description, body, tags on memo begin
  insert into memo_fts(memo_fts, rowid, title, description, body, tags)
  values ('delete', old.rowid, old.title, old.description, old.body, old.tags);
  insert into memo_fts(rowid, title, description, body, tags)
  values (new.rowid, new.title, new.description, new.body, new.tags);
end;
`;