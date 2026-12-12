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

function uuid(value:unknown){
  return typeof value==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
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
  let pageToken="";
  const out:any[]=[];
  do{
    const url=new URL("https://www.googleapis.com/drive/v3/files");
    url.searchParams.set("q","'" + folderId.replaceAll("'","\\'") + "' in parents and trashed=false");
    url.searchParams.set("fields","nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,appProperties)");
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
      else if(String(f.mimeType||"").startsWith("video/")){
        // A coach deposit requires signed finalization. For players leave a
        // five-minute window for finalize before manual sync can import an
        // interrupted upload, with no change to legacy Drive files.
        if(f.appProperties?.kcCoachUpload)continue;
        if(f.appProperties?.kcPlayerUpload&&Date.parse(f.createdTime)>Date.now()-5*60*1000)continue;
        videos.push(f);
      }
    }
  }
  return videos;
}
Deno.serve(async (req:Request)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(req.method!=="POST")return json({error:"Méthode non autorisée"},405);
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

    if(action==="init_upload"||action==="finalize_upload"){
      const groupId=payload.group_id;
      // Old player clients omit player_id. An explicit target always requires
      // staff access, even if the caller also has a player account.
      const playerId=payload.player_id??null;
      const coachUpload=playerId!==null;
      const name=typeof payload.file_name==="string"?payload.file_name.trim():"";
      const mime=String(payload.mime_type||"application/octet-stream");
      const size=Number(payload.size_bytes);
      const isInit=action==="init_upload";
      if(!uuid(groupId)||!name||!Number.isSafeInteger(size)||size<=0||
        (coachUpload&&(!uuid(playerId)||!/^video\/[a-z\d.+_-]+$/i.test(mime)))||
        (!coachUpload&&payload.upload_id!=null)){
        return json({error:"Fichier ou destination invalide."},400);
      }
      const uploadId=isInit?crypto.randomUUID():payload.upload_id;
      if(coachUpload&&!uuid(uploadId))return json({error:"Identifiant d’envoi invalide."},400);

      async function destination(){
        if(coachUpload){
          const [coach,active]=await Promise.all([
            admin.from("coaching_group_coaches").select("group_id")
              .eq("group_id",groupId).eq("user_id",user!.id).maybeSingle(),
            admin.from("coaching_group_players").select("player_id")
              .eq("group_id",groupId).eq("player_id",playerId).eq("active",true).maybeSingle()
          ]);
          if(coach.error||active.error)throw new Error("Vérification du groupe impossible.");
          if(!coach.data||!active.data)return null;
        }
        const {data:cfg,error}=await userDb.rpc("get_player_video_config",{p_group_id:groupId,p_player_id:playerId});
        const row=cfg?.[0];
        if(error||!row?.player_id||(coachUpload&&row.player_id!==playerId))return null;
        return row;
      }

      const row=await destination();
      if(!row)return json({error:"Accès au dépôt refusé."},403);
      if(!row.drive_folder_id)return json({error:"Dossier Drive du joueur non configuré."},409);

      // Store only a domain-separated MAC in private Drive app metadata.
      // No player, account or group identifier is written to appProperties.
      let marker="";
      if(coachUpload){
        const secret=Deno.env.get("KINBALL_WORKER_SECRET");
        if(!secret)return json({error:"Service vidéo indisponible."},503);
        marker=await hmacSha256Hex(secret,JSON.stringify([
          "kc-coach-upload-v1",uploadId,user.id,groupId,playerId,row.drive_folder_id,name,mime,size
        ]));
      }
      const token=await googleToken();
      if(isInit){
        const url="https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink";
        const r=await fetch(url,{
          method:"POST",
          headers:{
            Authorization:"Bearer "+token,
            "Content-Type":"application/json; charset=UTF-8",
            "X-Upload-Content-Type":mime,
            "X-Upload-Content-Length":String(size)
          },
          body:JSON.stringify({name,parents:[row.drive_folder_id],
            ...(coachUpload?{mimeType:mime,appProperties:{kcCoachUpload:marker}}:{appProperties:{kcPlayerUpload:"1"}})})
        });
        if(!r.ok)throw new Error("Impossible d'initialiser l'envoi vers Drive.");
        const uploadUrl=r.headers.get("Location");
        if(!uploadUrl)throw new Error("URL d'envoi Drive absente.");
        return json({upload_url:uploadUrl,player_id:row.player_id,...(coachUpload?{upload_id:uploadId}:{})});
      }

      const children=await driveListChildren(token,row.drive_folder_id);
      const candidates=children.filter(f=>
        f.name===name&&Number(f.size)===size&&String(f.mimeType||"").startsWith("video/")&&
        (coachUpload?f.appProperties?.kcCoachUpload===marker&&f.mimeType===mime:!f.appProperties?.kcCoachUpload)
      ).sort((a,b)=>String(b.createdTime||"").localeCompare(String(a.createdTime||"")));
      if(!candidates.length||(coachUpload&&candidates.length!==1)){
        return json({error:"Impossible d’identifier la vidéo envoyée dans Drive."},409);
      }
      const file=candidates[0];
      // The listing can take time. Revalidate the group and folder before
      // the privileged write, including after a change of staff or roster.
      if(coachUpload&&(await destination())?.drive_folder_id!==row.drive_folder_id){
        return json({error:"Accès ou dossier modifié pendant l’envoi."},403);
      }
      const title=String(payload.title||"").trim();
      const comment=coachUpload?null:String(payload.comment||"").trim()||null;
      // The unique Drive ID resolves concurrent finalizations. Never reset
      // feedback, attribution or read state on an existing row.
      const {data:inserted,error:insertErr}=await admin.from("coaching_player_videos").insert({
        group_id:groupId,player_id:row.player_id,drive_file_id:file.id,file_name:file.name,
        mime_type:file.mimeType,size_bytes:size,title:title||null,player_comment:comment,
        uploaded_by:user.id,uploaded_at:file.createdTime||new Date().toISOString(),status:"new"
      }).select("id").single();
      let videoId=inserted?.id;
      if(insertErr){
        if(insertErr.code!=="23505")throw insertErr;
        const {data:existing,error}=await admin.from("coaching_player_videos").select("id")
          .eq("drive_file_id",file.id).eq("group_id",groupId).eq("player_id",row.player_id)
          .eq("uploaded_by",user.id).maybeSingle();
        if(error)throw error;
        if(!existing)return json({error:"Vidéo déjà indexée."},409);
        videoId=existing.id;
      }else if(coachUpload){
        try{
          const {error}=await admin.from("coaching_player_video_reads").insert({video_id:videoId,user_id:user.id});
          if(error)console.warn("[player-drive] author read marker unavailable");
        }catch{
          console.warn("[player-drive] author read marker unavailable");
        }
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
  }catch{
    return json({error:"Opération Drive impossible. Réessaie dans quelques instants."},500);
  }
});
