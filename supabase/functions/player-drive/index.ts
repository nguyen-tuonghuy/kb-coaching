import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};

function json(data: unknown, status=200){
  return new Response(JSON.stringify(data), {status, headers:cors});
}

async function hmacSha256Hex(secret:string,message:string){
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    {name:"HMAC",hash:"SHA-256"},
    false,
    ["sign"]
  );
  const sig=await crypto.subtle.sign("HMAC",key,enc.encode(message));
  return [...new Uint8Array(sig)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
async function googleToken(){
  const clientId=Deno.env.get("GOOGLE_DRIVE_CLIENT_ID");
  const clientSecret=Deno.env.get("GOOGLE_DRIVE_CLIENT_SECRET");
  const refreshToken=Deno.env.get("GOOGLE_DRIVE_REFRESH_TOKEN");
  if(!clientId||!clientSecret||!refreshToken) throw new Error("Google Drive n'est pas encore configuré côté serveur.");
  const body=new URLSearchParams({
    client_id:clientId,client_secret:clientSecret,refresh_token:refreshToken,grant_type:"refresh_token"
  });
  const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
  if(!r.ok) throw new Error("Impossible d'authentifier Google Drive.");
  const data=await r.json();
  if(!data.access_token) throw new Error("Jeton Google Drive manquant.");
  return data.access_token as string;
}
async function driveListChildren(token:string,folderId:string){
  const q=encodeURIComponent("'" + folderId.replaceAll("'","\\'") + "' in parents and trashed=false");
  let pageToken="";
  const out:any[]=[];
  do{
    const url=new URL("https://www.googleapis.com/drive/v3/files");
    url.searchParams.set("q","'" + folderId.replaceAll("'","\\'") + "' in parents and trashed=false");
    url.searchParams.set("fields","nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime)");
    url.searchParams.set("pageSize","1000");
    if(pageToken)url.searchParams.set("pageToken",pageToken);
    const r=await fetch(url,{headers:{Authorization:"Bearer "+token}});
    if(!r.ok) throw new Error("Lecture du dossier Drive impossible.");
    const data=await r.json();
    out.push(...(data.files||[]));
    pageToken=data.nextPageToken||"";
  }while(pageToken);
  return out;
}
async function driveListVideosRecursive(token:string,rootId:string){
  const queue=[rootId],videos:any[]=[];
  const seen=new Set<string>();
  while(queue.length){
    const id=queue.shift()!;
    if(seen.has(id))continue;
    seen.add(id);
    const children=await driveListChildren(token,id);
    for(const f of children){
      if(f.mimeType==="application/vnd.google-apps.folder")queue.push(f.id);
      else if(String(f.mimeType||"").startsWith("video/"))videos.push(f);
    }
  }
  return videos;
}
Deno.serve(async (req:Request)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  try{
    const auth=req.headers.get("Authorization")||"";
    if(!auth) return json({error:"Connexion requise"},401);
    const supabaseUrl=Deno.env.get("SUPABASE_URL")!;
    const anon=Deno.env.get("SUPABASE_ANON_KEY")!;
    const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const userDb=createClient(supabaseUrl,anon,{global:{headers:{Authorization:auth}}});
    const admin=createClient(supabaseUrl,service);
    const {data:{user},error:userError}=await userDb.auth.getUser();
    if(userError||!user)return json({error:"Session invalide"},401);
    const payload=await req.json();
    const action=payload?.action;

    if(action==="init_upload"){
      const groupId=payload.group_id;
      const name=String(payload.file_name||"").trim();
      const mime=String(payload.mime_type||"application/octet-stream");
      const size=Number(payload.size_bytes||0);
      if(!groupId||!name||!size) return json({error:"Fichier invalide"},400);
      const {data:cfg,error:cfgErr}=await userDb.rpc("get_player_video_config",{p_group_id:groupId,p_player_id:null});
      if(cfgErr)throw cfgErr;
      const row=cfg?.[0];
      if(!row?.drive_folder_id) throw new Error("Dossier Drive du joueur non configuré.");
      const token=await googleToken();
      const url="https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink";
      const r=await fetch(url,{
        method:"POST",
        headers:{
          Authorization:"Bearer "+token,
          "Content-Type":"application/json; charset=UTF-8",
          "X-Upload-Content-Type":mime,
          "X-Upload-Content-Length":String(size)
        },
        body:JSON.stringify({name,parents:[row.drive_folder_id]})
      });
      if(!r.ok)throw new Error("Impossible d'initialiser l'envoi vers Drive.");
      const uploadUrl=r.headers.get("Location");
      if(!uploadUrl)throw new Error("URL d'envoi Drive absente.");
      return json({upload_url:uploadUrl,player_id:row.player_id});
    }

    if(action==="finalize_upload"){
      const groupId=payload.group_id;
      const name=String(payload.file_name||"").trim();
      const mime=String(payload.mime_type||"application/octet-stream");
      const size=Number(payload.size_bytes||0);
      const title=String(payload.title||"").trim();
      const comment=String(payload.comment||"").trim();
      if(!groupId||!name||!size) return json({error:"Paramètres manquants"},400);

      const {data:cfg,error:cfgErr}=await userDb.rpc("get_player_video_config",{p_group_id:groupId,p_player_id:null});
      if(cfgErr)throw cfgErr;
      const row=cfg?.[0];
      if(!row?.drive_folder_id) throw new Error("Dossier Drive du joueur non configuré.");

      const token=await googleToken();
      const children=await driveListChildren(token,row.drive_folder_id);
      const candidates=children
        .filter((f:any)=>f.name===name && String(f.mimeType||"").startsWith("video/") && Number(f.size||0)===size)
        .sort((a:any,b:any)=>String(b.createdTime||"").localeCompare(String(a.createdTime||"")));
      const file=candidates[0];
      if(!file) return json({error:"La vidéo n'a pas été retrouvée dans Drive après l'envoi."},409);

      const {data:existing}=await admin.from("coaching_player_videos").select("id").eq("drive_file_id",file.id).maybeSingle();
      let videoId=existing?.id||null;
      if(!videoId){
        const {data:inserted,error:insertErr}=await admin.from("coaching_player_videos").insert({
          group_id:groupId,player_id:row.player_id,drive_file_id:file.id,file_name:file.name,
          mime_type:file.mimeType||mime,size_bytes:Number(file.size||size),
          title:title||null,player_comment:comment||null,uploaded_by:user.id,
          uploaded_at:file.createdTime||new Date().toISOString(),status:"new"
        }).select("id").single();
        if(insertErr)throw insertErr;
        videoId=inserted.id;
      }else{
        const {error:updateErr}=await admin.from("coaching_player_videos").update({
          title:title||null,player_comment:comment||null,uploaded_by:user.id,status:"new"
        }).eq("id",videoId);
        if(updateErr)throw updateErr;
      }
      return json({ok:true,video_id:videoId,drive_file_id:file.id,name:file.name});
    }

    if(action==="get_stream_url"){
      const groupId=payload.group_id,videoId=payload.video_id;
      if(!groupId||!videoId)return json({error:"Paramètres manquants"},400);

      const {data:video,error:vErr}=await admin.from("coaching_player_videos")
        .select("id,group_id,player_id,drive_file_id").eq("id",videoId).eq("group_id",groupId).maybeSingle();
      if(vErr||!video)return json({error:"Vidéo introuvable"},404);
      if(!video.drive_file_id)return json({error:"Fichier Drive introuvable"},404);

      const {data:coach}=await admin.from("coaching_group_coaches")
        .select("group_id").eq("group_id",groupId).eq("user_id",user.id).maybeSingle();
      if(!coach){
        const {data:playerAccess}=await admin.from("coaching_player_accounts")
          .select("player_id").eq("group_id",groupId).eq("player_id",video.player_id).eq("user_id",user.id).maybeSingle();
        if(!playerAccess)return json({error:"Accès vidéo refusé"},403);
      }

      const workerSecret=Deno.env.get("KINBALL_WORKER_SECRET");
      if(!workerSecret)throw new Error("KINBALL_WORKER_SECRET n'est pas configuré côté Supabase.");

      const exp=Math.floor(Date.now()/1000)+(2*60*60);
      const message=`${video.drive_file_id}.${exp}`;
      const sig=await hmacSha256Hex(workerSecret,message);

      const workerUrl=new URL("https://kinball-video-proxy.tuonghuy-ng.workers.dev/");
      workerUrl.searchParams.set("file",video.drive_file_id);
      workerUrl.searchParams.set("exp",String(exp));
      workerUrl.searchParams.set("sig",sig);

      return json({
        stream_url:workerUrl.toString(),
        expires_at:new Date(exp*1000).toISOString(),
        transport:"cloudflare_worker"
      });
    }

    if(action==="sync"){
      const groupId=payload.group_id,playerId=payload.player_id||null;
      if(!groupId)return json({error:"Groupe manquant"},400);
      const {data:cfg,error:cfgErr}=await userDb.rpc("get_player_video_config",{p_group_id:groupId,p_player_id:playerId});
      if(cfgErr)throw cfgErr;
      const row=cfg?.[0];
      if(!row?.drive_folder_id) throw new Error("Dossier Drive non configuré.");
      const token=await googleToken();
      const videos=await driveListVideosRecursive(token,row.drive_folder_id);
      for(const f of videos){
        await admin.from("coaching_player_videos").upsert({
          group_id:groupId,player_id:row.player_id,drive_file_id:f.id,file_name:f.name,
          mime_type:f.mimeType,size_bytes:f.size?Number(f.size):null,
          uploaded_at:f.createdTime||new Date().toISOString(),status:"seen"
        },{onConflict:"drive_file_id",ignoreDuplicates:true});
      }
      return json({count:videos.length});
    }

    if(action==="append_review"){
      return json({error:"Les retours sont désormais conservés uniquement dans Kinball Coach."},410);
    }

    return json({error:"Action inconnue"},400);
  }catch(e){
    console.error(e);
    return json({error:e?.message||String(e)},500);
  }
});
