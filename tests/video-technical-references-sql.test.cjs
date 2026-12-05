const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const db=new PGlite();
const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261205101645_group_video_references.sql'),'utf8');
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [g1,g2,coach,player,inactive,outsider,p1,p2,p3]=[1,2,3,4,5,6,7,8,9].map(uuid);
before(async()=>{
  await db.exec(`create schema auth; create schema private;
    create role anon; create role authenticated;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.coaching_groups(id uuid primary key);
    create table public.coaching_group_coaches(group_id uuid,user_id uuid);
    create table public.coaching_group_players(group_id uuid,player_id uuid,active boolean);
    create table public.coaching_player_accounts(group_id uuid,player_id uuid,user_id uuid);
    create function private.is_group_coach(uuid) returns boolean language sql stable security definer set search_path='' as $$
      select exists(select 1 from public.coaching_group_coaches where group_id=$1 and user_id=auth.uid()) $$;
    insert into public.coaching_groups values ('${g1}'),('${g2}');
    insert into public.coaching_group_coaches values ('${g1}','${coach}');
    insert into public.coaching_group_players values ('${g1}','${p1}',true),('${g1}','${p2}',false),('${g2}','${p3}',true);
    insert into public.coaching_player_accounts values ('${g1}','${p1}','${player}'),('${g1}','${p2}','${inactive}'),('${g2}','${p3}','${outsider}');`);
  await db.exec(migration);
  await db.exec(`insert into public.coaching_group_video_references(group_id,drive_id,kind,title) values
    ('${g1}','fake-video','video','Exemple'),('${g2}','fake-folder','folder','Autre groupe');`);
});
after(async()=>db.close());
async function asUser(user,fn,role='authenticated'){
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[user||'']);
  await db.exec(`set role ${role}`);
  try{return await fn()}finally{await db.exec('reset role')}
}
async function visible(user){return asUser(user,async()=> (await db.query('select drive_id from public.coaching_group_video_references order by drive_id')).rows.map(r=>r.drive_id))}
test('RLS : seuls les coachs et joueurs actifs du groupe peuvent lire les références',async()=>{
  assert.deepEqual(await visible(coach),['fake-video']);
  assert.deepEqual(await visible(player),['fake-video']);
  assert.deepEqual(await visible(inactive),[]);
  assert.deepEqual(await visible(outsider),['fake-folder']);
  assert.deepEqual(await visible(uuid(99)),[]);
  assert.deepEqual(await visible(null),[]);
  await assert.rejects(asUser(null,()=>db.query('select * from public.coaching_group_video_references'),'anon'),/permission denied/);
});
test('aucun utilisateur authentifié ne peut modifier la bibliothèque, même un coach',async()=>{
  for(const query of [
    `insert into public.coaching_group_video_references(group_id,drive_id,kind,title) values ('${g1}','other','video','Exemple')`,
    `update public.coaching_group_video_references set title='Nouveau'`,
    'delete from public.coaching_group_video_references'
  ]) await assert.rejects(asUser(coach,()=>db.exec(query)),/permission denied/);
  assert.deepEqual(await visible(coach),['fake-video']);
});
