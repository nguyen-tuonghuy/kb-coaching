import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", {headers:cors});
  if (req.method !== "POST") return json({error:"Méthode non autorisée"},405);
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({error:"Connexion requise"},401);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global:{headers:{Authorization:auth}}
    });
    const {data:{user},error:authError} = await db.auth.getUser();
    if (authError || !user) return json({error:"Session invalide"},401);
    const {group_id,drive_id} = await req.json();
    if (typeof group_id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(group_id) ||
        typeof drive_id !== "string" || !/^[A-Za-z0-9_-]+$/.test(drive_id)) return json({error:"Référence invalide"},400);

    // RLS authenticates the actual group membership. Never sign a file ID supplied
    // by the caller unless it matches a registered, visible VIDEO reference.
    const {data:reference,error} = await db.from("coaching_group_video_references")
      .select("drive_id").eq("group_id",group_id).eq("drive_id",drive_id).eq("kind","video").maybeSingle();
    if (error) return json({error:"Impossible de vérifier la référence"},500);
    if (!reference) return json({error:"Référence introuvable ou accès refusé"},404);
    const secret = Deno.env.get("KINBALL_WORKER_SECRET");
    if (!secret) return json({error:"Service vidéo indisponible"},503);
    const exp = Math.floor(Date.now()/1000) + 2*60*60;
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const bytes = await crypto.subtle.sign("HMAC",key,encoder.encode(`${reference.drive_id}.${exp}`));
    const sig = Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
    const url = new URL("https://kinball-video-proxy.tuonghuy-ng.workers.dev/");
    url.searchParams.set("file",reference.drive_id);
    url.searchParams.set("exp",String(exp));
    url.searchParams.set("sig",sig);
    return json({stream_url:url.toString(),expires_at:new Date(exp*1000).toISOString()});
  } catch {
    return json({error:"Impossible de préparer la vidéo de référence"},500);
  }
});
