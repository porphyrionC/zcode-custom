// 0024 成员协作（3a）：session 表补角色绑定列 + 成员元数据列。
// persona_id 补上第一期仅存在于类型层的绑定字段（此前未落盘）；
// member_* 支撑 member_child 会话的名字/职责/移除标记。
export const SESSION_MEMBER_COLUMNS_MIGRATION_SQL = `
alter table session add column persona_id text;
alter table session add column member_name text;
alter table session add column member_duty text;
alter table session add column member_removed integer;
`;
