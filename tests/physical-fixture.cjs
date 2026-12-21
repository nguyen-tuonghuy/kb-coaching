// Isolated PGlite only. No Supabase url, credentials or production data.
const {PGlite} = require('@electric-sql/pglite');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const [group, player, user, trainer, coach, other, peer, second, replacement] =
  Array.from({length: 9}, (_, i) => '00000000-0000-4000-8000-00000000000' + (i + 1));

async function setup({enabled = true} = {}) {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('test.uid',true),'')::uuid
      $$;
      create table auth.users(id uuid primary key);
      create table public.players(id uuid primary key, display_name text, active boolean default true);
      create table public.coaching_groups(id uuid primary key, name text);
      create table public.coaching_group_players(group_id uuid, player_id uuid, active boolean default true, primary key(group_id,player_id));
      create table public.coaching_group_coaches(group_id uuid, user_id uuid, primary key(group_id,user_id));
      create table public.coaching_player_accounts(group_id uuid, player_id uuid, user_id uuid,
        primary key(group_id,player_id), unique(group_id,user_id));
      insert into auth.users values ('${user}'), ('${trainer}'), ('${coach}'), ('${peer}'), ('${replacement}');
      insert into public.players values ('${player}', 'Camille'), ('${other}', 'Noa');
      insert into public.coaching_groups values ('${group}', 'Équipe exemple'), ('${second}', 'Autre équipe');
      insert into public.coaching_group_players values ('${group}', '${player}'), ('${group}', '${other}');
      insert into public.coaching_group_coaches values ('${group}', '${trainer}'), ('${group}', '${coach}');
      insert into public.coaching_player_accounts values ('${group}', '${player}', '${user}'), ('${group}', '${other}', '${peer}');
    `);
    await db.exec(readFileSync(join(__dirname, '../supabase/migrations/20261220221500_physical_preparation.sql'), 'utf8'));
    await db.query('insert into public.physical_trainers values ($1,$2)', [group,trainer]);
    if (enabled) await db.query('insert into public.physical_groups values ($1,true,false)', [group]);
    return db;
  } catch (e) {
    await db.close();
    throw e;
  }
}
async function login(db, uid) {
  await db.exec('reset role; set role authenticated;');
  await db.query("select set_config('test.uid',$1,false)", [uid]);
}
module.exports = {setup, login, group, player, user, trainer, coach, other, peer, second, replacement};
