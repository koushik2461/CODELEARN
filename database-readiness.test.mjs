import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { projectRoot } from '../tools/prepare-curriculum-import.mjs';

const migration = fs.readFileSync(`${projectRoot}/backend/sql/migrations/001_initial_backend.sql`, 'utf8');
const server = fs.readFileSync(`${projectRoot}/backend/src/server.mjs`, 'utf8');
const envExample = fs.readFileSync(`${projectRoot}/backend/.env.example`, 'utf8');
const gitignore = fs.readFileSync(`${projectRoot}/.gitignore`, 'utf8');
const curriculumTables = [
  'courses', 'course_translations', 'modules', 'module_translations', 'lessons', 'lesson_translations',
  'lesson_levels', 'questions', 'question_translations', 'question_options', 'question_option_translations', 'hints'
];

test('migration is atomic and RLS is enabled for every public table', () => {
  assert.match(migration, /^--[^\r\n]*\r?\n(?:--[^\r\n]*\r?\n)*begin;/i);
  assert.match(migration.trimEnd(), /commit;$/i);
  const publicTables = [...migration.matchAll(/create table public\.([a-z_]+)/gi)].map(match => match[1]);
  const rlsBlock = migration.match(/foreach t in array array\[([^\]]+)\] loop\s+execute format\('alter table public\.%I enable row level security'/i)?.[1] || '';
  const rlsTables = [...rlsBlock.matchAll(/'([a-z_]+)'/g)].map(match => match[1]);
  assert.ok(publicTables.length > 0);
  assert.equal(new Set(publicTables).size, publicTables.length, 'duplicate public table declaration');
  assert.deepEqual(publicTables.filter(table => !rlsTables.includes(table)), []);
});

test('SECURITY DEFINER functions use an empty search path and postgres ownership', () => {
  const functions = [...migration.matchAll(/create function\s+((?:public|codelearn_private)\.[a-z_]+)\s*\(([\s\S]*?)\)\s*returns[\s\S]*?\$\$;/gi)]
    .filter(([definition]) => /security definer/i.test(definition));
  assert.ok(functions.length >= 10, 'expected the migration SECURITY DEFINER functions to be enumerated');
  for (const [definition, name] of functions) {
    assert.match(definition, /security definer\s+set search_path\s*=\s*''/i, `${name} must pin search_path`);
    assert.match(migration, new RegExp(`alter function ${name}\\([^;]*?\\) owner to postgres;`, 'i'), `${name} must be owned by postgres`);
  }
  const compilerGrant = migration.match(/^grant execute on function public\.record_compiler_evaluation\(uuid, uuid, smallint, text\) to ([^;]+);$/im)?.[1];
  assert.equal(compilerGrant, 'service_role');
  assert.match(migration, /grant execute on function public\.queue_code_submission\(uuid, uuid, text, text\) to authenticated/i);
  assert.match(migration, /evaluationAvailable',false/);
  assert.match(migration, /unique\(session_id, question_id, attempt_number\)/i);
});

test('anonymous database role cannot select curriculum; authenticated role keeps publication-scoped reads', () => {
  const grants = [...migration.matchAll(/grant\s+select\s+on\s+([^;]+?)\s+to\s+([^;]+);/gi)];
  const tableGrants = new Map();
  for (const [, tables, roles] of grants) {
    for (const tableMatch of tables.matchAll(/public\.([a-z_]+)/gi)) tableGrants.set(tableMatch[1], roles.trim().toLowerCase());
  }
  for (const table of curriculumTables) assert.equal(tableGrants.get(table), 'authenticated', `${table} must be granted only to authenticated`);
  assert.equal(tableGrants.get('achievements'), 'anon, authenticated', 'the non-curriculum achievements catalog retains its existing public read');

  const policies = [...migration.matchAll(/create policy\s+([a-z_]+)\s+on\s+public\.([a-z_]+)\s+for\s+select\s+to\s+([a-z_, ]+)\s+using\s*\(([^;]+)\);/gi)];
  const curriculumPolicies = policies.filter(([, name, table]) => name.startsWith('published_') && curriculumTables.includes(table.toLowerCase()));
  assert.equal(curriculumPolicies.length, curriculumTables.length);
  for (const [, name, table, roles, predicate] of curriculumPolicies) {
    assert.equal(roles.trim().toLowerCase(), 'authenticated', `${name} on ${table} must reject anon`);
    assert.match(predicate, /published|lesson_is_fully_published/i, `${name} must keep publication checks`);
  }
  const policyByName = new Map(curriculumPolicies.map(([, name, , , predicate]) => [name, predicate]));
  assert.match(policyByName.get('published_courses_read'), /status\s*=\s*'published'/i);
  assert.match(policyByName.get('published_modules_read'), /status\s*=\s*'published'.*courses.*c\.status\s*=\s*'published'/i);
  assert.match(policyByName.get('published_lessons_read'), /status\s*=\s*'published'.*modules.*courses.*m\.status\s*=\s*'published'.*c\.status\s*=\s*'published'/i);
  for (const name of ['published_lesson_text_read', 'published_levels_read', 'published_questions_read', 'published_question_text_read', 'published_options_read', 'published_option_text_read', 'published_hints_read']) {
    assert.match(policyByName.get(name), /lesson_is_fully_published/i, `${name} must verify the whole published hierarchy`);
  }
  assert.match(migration, /revoke all on function public\.lesson_is_fully_published\(uuid\) from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function public\.lesson_is_fully_published\(uuid\) to authenticated/i);
  assert.doesNotMatch(migration, /grant execute on function public\.lesson_is_fully_published\(uuid\) to anon/i);
});

test('student-private RLS predicates use the authenticated caller identity', () => {
  const ownerPolicies = [
    'profile_self_read', 'profile_self_update', 'admin_self_read', 'lesson_progress_self_read', 'course_progress_self_read',
    'module_progress_self_read', 'level_progress_self_read', 'sessions_self_read', 'question_progress_self_read',
    'achievements_self_read', 'saved_program_owner_all', 'history_owner_read', 'submissions_owner_read', 'token_owner_read'
  ];
  for (const name of ownerPolicies) {
    const policy = migration.match(new RegExp(`create policy ${name}[^;]+;`, 'i'))?.[0];
    assert.ok(policy, `missing ${name}`);
    assert.match(policy, /to authenticated/i, `${name} must require a student role`);
    assert.match(policy, /user_id\s*=\s*\(?\s*select auth\.uid\(\)/i, `${name} must be scoped to auth.uid()`);
  }
  assert.match(migration, /create policy project_owner_read[^;]*user_id=\(select auth\.uid\(\)\)/i);
  assert.match(migration, /create policy file_owner_all[^;]*user_id=\(select auth\.uid\(\)\)/i);
  assert.doesNotMatch(migration, /grant\s+(?:insert|update|delete|all)[^;]*\badmin_users\b[^;]*\bto\s+authenticated/i);
});

test('answer keys and hidden cases are private and score-bearing writes use RPCs', () => {
  assert.match(migration, /create schema if not exists codelearn_private/i);
  assert.match(migration, /create table codelearn_private\.question_answer_keys/i);
  assert.match(migration, /create table codelearn_private\.test_cases/i);
  assert.match(migration, /revoke all on schema codelearn_private from public, anon, authenticated, service_role/i);
  assert.match(migration, /revoke all on all tables in schema codelearn_private from public, anon, authenticated, service_role/i);
  for (const table of ['user_lesson_progress', 'user_level_progress', 'practice_sessions', 'question_attempts', 'question_evaluations', 'submissions', 'user_achievements', 'token_transactions']) {
    assert.doesNotMatch(migration, new RegExp(`grant\\s+(?:insert|update|delete|all)[^;]*\\b${table}\\b[^;]*\\bto\\s+(?:anon|authenticated)`, 'i'), `clients must not directly mutate ${table}`);
  }
  assert.match(server, /db\.rpc\('start_lesson_session'/);
  assert.match(server, /db\.rpc\('submit_question_attempt'/);
  assert.doesNotMatch(server, /SUPABASE_SERVICE_ROLE_KEY/i);
  assert.doesNotMatch(server, /record_compiler_evaluation/);
});

test('admin policies separate curriculum editors from platform student-data access', () => {
  assert.match(migration, /create function public\.is_codelearn_admin\(\)[\s\S]*?auth\.uid\(\)[\s\S]*?admin_users/i);
  assert.match(migration, /create function public\.is_codelearn_platform_admin\(\)[\s\S]*?role='platform_admin'/i);
  assert.match(migration, /create policy admin_curriculum_read on public\.courses[\s\S]*?is_codelearn_admin\(\)/i);
  assert.match(migration, /create policy platform_admin_profile_read on public\.student_profiles[\s\S]*?is_codelearn_platform_admin\(\)/i);
  assert.match(migration, /create policy admin_content_version_read on public\.content_versions[\s\S]*?is_codelearn_admin\(\)/i);
  assert.match(migration, /admin_set_curriculum_status[\s\S]*?is_codelearn_admin\(\)/i);
  assert.doesNotMatch(migration, /grant\s+(?:insert|update|delete|all)[^;]*\badmin_users\b[^;]*\bto\s+authenticated/i);
  assert.match(migration, /create trigger lesson_translation_version after update on public\.lesson_translations/i);
});

test('student code can only enter the bounded queued path; evaluator remains service-role-only', () => {
  assert.match(migration, /language text not null default 'c' check \(language in \('c'\)\)/i);
  const queueFunction = migration.match(/create function public\.queue_code_submission\([\s\S]*?\$\$;/i)?.[0] || '';
  assert.match(queueFunction, /auth\.uid\(\)/i);
  assert.match(queueFunction, /octet_length\(p_source_code\)>100000/i);
  assert.match(queueFunction, /'queued'/i);
  assert.match(migration, /maximum three code submissions per question/i);
  assert.match(migration, /grant execute on function public\.queue_code_submission\(uuid, uuid, text, text\) to authenticated/i);
  assert.match(migration, /grant execute on function public\.record_compiler_evaluation\(uuid, uuid, smallint, text\) to service_role/i);
  assert.doesNotMatch(migration, /grant\s+(?:insert|update|delete|all)[^;]*\bsubmissions\b[^;]*\bto\s+authenticated/i);
  assert.doesNotMatch(server, /record_compiler_evaluation/);
});

test('local configuration examples contain no credentials and local env files are ignored', () => {
  assert.match(envExample, /^SUPABASE_URL=$/m);
  assert.match(envExample, /^SUPABASE_PUBLISHABLE_KEY=$/m);
  assert.doesNotMatch(envExample, /service_role|sb_secret_|postgres(?:ql)?:\/\//i);
  assert.match(gitignore, /\*\*\/\.env\./);
  assert.match(gitignore, /!\*\*\/\.env\.example/);
});
