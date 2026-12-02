import "jsr:@supabase/functions-js@2.120.0/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const folderType = "application/vnd.google-apps.folder";
const driveApi = "https://www.googleapis.com/drive/v3";
const driveId = /^[A-Za-z0-9_-]{10,200}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const errors = {
  invalid_request: [400, "Paramètres vidéo invalides."],
  session_expired: [401, "Session expirée. Reconnecte-toi puis réessaie."],
  forbidden: [403, "Tu n’as pas les droits nécessaires pour cette opération."],
  video_not_found: [404, "Vidéo introuvable."],
  root_missing: [409, "Le dossier Drive racine de ce groupe n’est pas configuré. Contacte ton entraîneur."],
  root_unavailable: [409, "Le dossier Drive racine est inaccessible ou ne permet pas de créer de dossier."],
  legacy_folder: [409, "Un dossier historique porte ce nom. Demande à ton entraîneur de vérifier et d’associer le bon dossier."],
  folder_unavailable: [409, "Le dossier individuel associé est inaccessible. Demande à ton entraîneur de le vérifier dans Drive."],
  folder_conflict: [409, "Ce dossier est déjà utilisé, ou une autre configuration a été enregistrée. Actualise puis réessaie."],
  invalid_folder: [422, "Choisis un dossier Drive accessible, situé directement dans le dossier racine du groupe pour une association individuelle."],
  folder_create_failed: [502, "Impossible de créer le dossier Google Drive. Réessaie ou contacte ton entraîneur."],
  drive_unavailable: [503, "Google Drive est temporairement indisponible. Réessaie dans un instant."],
  upload_failed: [502, "Impossible de démarrer le transfert de la vidéo vers Google Drive."],
  upload_not_found: [409, "Le transfert n’est pas encore confirmé dans Google Drive. Réessaie."],
  upload_ambiguous: [409, "Plusieurs transferts correspondent à cette vidéo. Actualise la page avant de relancer l’envoi."],
  upload_expired: [409, "La session de transfert a expiré. Relance l’envoi."],
  finalize_failed: [502, "Impossible de finaliser le transfert. Réessaie pour reprendre la finalisation."],
  setup_failed: [503, "Impossible d’enregistrer la configuration vidéo. Réessaie dans un instant."],
  video_error: [500, "Une erreur est survenue dans le module vidéo. Réessaie dans un instant."],
  review_gone: [410, "Les retours sont désormais conservés uniquement dans Kinball Coach."],
} as const;

type ErrorCode = keyof typeof errors;
class VideoError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}
function fail(code: ErrorCode): never { throw new VideoError(code); }
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {status, headers: cors});
}
function databaseError(error: {code?: string}, fallback: ErrorCode) {
  console.error("player-drive database", error?.code ?? "unknown");
  if (error?.code === "42501") fail("forbidden");
  if (error?.code === "23505" || error?.code === "40001") fail("folder_conflict");
  fail(fallback);
}

async function hmacSha256Hex(secret: string, message: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2,"0")).join("");
}

function signingSecret() {
  const secret = Deno.env.get("KINBALL_WORKER_SECRET");
  if (!secret) {
    console.error("player-drive signing secret missing");
    fail("video_error");
  }
  return secret;
}

async function googleFetch(url: string | URL, options: RequestInit = {}) {
  try {
    return await fetch(url, {...options, signal: AbortSignal.timeout(15000), redirect: "error"});
  } catch (error) {
    console.error("player-drive Google transport", error instanceof Error ? error.name : "unknown");
    fail("drive_unavailable");
  }
}

async function googleToken() {
  const clientId = Deno.env.get("GOOGLE_DRIVE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_DRIVE_CLIENT_SECRET");
  const refreshToken = Deno.env.get("GOOGLE_DRIVE_REFRESH_TOKEN");
  if (!clientId || !clientSecret || !refreshToken) {
    console.error("player-drive Google credentials missing");
    fail("drive_unavailable");
  }
  const body = new URLSearchParams({
    client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token",
  });
  const response = await googleFetch("https://oauth2.googleapis.com/token", {method:"POST", body});
  if (!response.ok) {
    console.error("player-drive Google OAuth status", response.status);
    fail("drive_unavailable");
  }
  const data = await response.json();
  if (!data.access_token) fail("drive_unavailable");
  return data.access_token as string;
}

async function driveFetch(token: string, url: string | URL, options: RequestInit = {}) {
  return await googleFetch(url, {...options, headers: {Authorization:"Bearer "+token, ...options.headers}});
}

async function driveFailure(response: Response, operation: string, code: ErrorCode): Promise<never> {
  const detail = await response.json().catch(() => null);
  const reason = detail?.error?.errors?.[0]?.reason;
  console.error("player-drive Google API", operation, response.status, /^[A-Za-z_]+$/.test(reason ?? "") ? reason : "unknown");
  if (response.status >= 500 || response.status === 401 || response.status === 429 || /^(rateLimitExceeded|userRateLimitExceeded|backendError)$/.test(reason ?? "")) {
    fail("drive_unavailable");
  }
  fail(code);
}

type DriveFile = {
  id: string; name: string; mimeType: string; size?: string;
  createdTime?: string; parents?: string[]; trashed?: boolean;
  driveId?: string; capabilities?: {canAddChildren?: boolean};
  appProperties?: Record<string,string>;
};

async function getDriveFile(token: string, id: string, fields: string, code: ErrorCode, missingAllowed = false): Promise<DriveFile | null> {
  if (!driveId.test(id)) fail(code);
  const url = new URL(driveApi + "/files/" + encodeURIComponent(id));
  url.searchParams.set("supportsAllDrives","true");
  url.searchParams.set("fields",fields);
  const response = await driveFetch(token,url);
  if (missingAllowed && response.status === 404) return null;
  if (!response.ok) await driveFailure(response,"files.get",code);
  return await response.json();
}

async function getFolder(token: string, id: string, code: ErrorCode, writable = false) {
  const file = await getDriveFile(token,id,"id,name,mimeType,trashed,parents,driveId,capabilities(canAddChildren),appProperties",code);
  if (!file || file.id !== id || file.trashed || file.mimeType !== folderType || (writable && !file.capabilities?.canAddChildren)) fail(code);
  return file;
}

async function unassignedSubfolders(admin: Client, folders: DriveFile[]) {
  const available: DriveFile[] = [];
  for (let i=0; i<folders.length; i+=50) {
    const batch = folders.slice(i,i+50);
    // Use one MVCC snapshot: a reservation can become a link or retired ID between requests.
    const topology = await readTopology(admin,batch.map(folder => folder.id));
    const registered = new Set(topology.folders.map(folder => folder.folder_id));
    available.push(...batch.filter(folder => !registered.has(folder.id)));
  }
  return available;
}

type Boundary = {folder_id: string; group_id: string; kind: "root" | "individual" | "retired"; parent_id: string | null};
type Topology = {version: string; folders: Boundary[]};

async function readTopology(admin: Client, ids: string[] | null = null): Promise<Topology> {
  const {data,error} = await admin.rpc("get_video_drive_topology",{p_folder_ids:ids});
  if (error || !data) databaseError(error ?? {},"setup_failed");
  return data;
}

async function validateTopology(token: string, topology: Topology, candidate: DriveFile, group: string, kind: "root" | "individual", newId = false) {
  const cache = new Map<string,Promise<DriveFile | null>>([[candidate.id,Promise.resolve(candidate)]]);
  const read = (id: string) => {
    if (!cache.has(id)) cache.set(id,getDriveFile(token,id,"id,parents,trashed","invalid_folder",true));
    return cache.get(id)!;
  };
  async function ancestors(parents: string[]) {
    const pending = [...parents];
    const seen = new Set<string>();
    while (pending.length) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const parent = await read(id);
      // An inaccessible intermediate parent hides the rest of the lineage.
      if (!parent || parent.trashed) fail("invalid_folder");
      pending.push(...(parent.parents ?? []));
    }
    return seen;
  }

  const above = await ancestors(candidate.parents ?? []);
  const incompatible = topology.folders.filter(other =>
    other.group_id !== group || kind === "individual" || other.kind !== "root");
  for (const other of incompatible) {
    if (other.folder_id === candidate.id) continue; // SQL checks exact-ID collisions under the lock.
    if (above.has(other.folder_id) && !(other.group_id === group && other.kind === "root")) fail("invalid_folder");
  }
  if (newId) return;
  for (let i=0; i<incompatible.length; i+=8) {
    await Promise.all(incompatible.slice(i,i+8).map(async other => {
      if (other.folder_id === candidate.id ||
          (kind === "root" && other.group_id === group && other.kind !== "root")) return;
      const folder = await read(other.folder_id);
      if (folder?.trashed || (!folder && other.kind === "retired")) return;
      if (!folder && !other.parent_id) fail("invalid_folder");
      // A pending reservation may only exist in SQL. Its known parent still bounds it.
      const parents = folder ? folder.parents ?? [] : [other.parent_id!];
      if (parents.includes(candidate.id)) fail("invalid_folder");
      if ((await ancestors(parents)).has(candidate.id)) fail("invalid_folder");
    }));
  }
}

function driveLiteral(value: string) { return "'" + value.replaceAll("\\","\\\\").replaceAll("'","\\'") + "'"; }

async function listDrive(token: string, folder: DriveFile, filter = "", extraFields = ""): Promise<DriveFile[]> {
  let pageToken = "";
  const files: DriveFile[] = [];
  do {
    const url = new URL(driveApi + "/files");
    url.searchParams.set("q",driveLiteral(folder.id) + " in parents and trashed=false" + filter);
    url.searchParams.set("fields","nextPageToken,files(id,name,mimeType,size,createdTime,driveId" + extraFields + ")");
    url.searchParams.set("pageSize","1000");
    url.searchParams.set("supportsAllDrives","true");
    url.searchParams.set("includeItemsFromAllDrives","true");
    if (folder.driveId) {
      url.searchParams.set("corpora","drive");
      url.searchParams.set("driveId",folder.driveId);
    }
    if (pageToken) url.searchParams.set("pageToken",pageToken);
    const response = await driveFetch(token,url);
    if (!response.ok) await driveFailure(response,"files.list","drive_unavailable");
    const page = await response.json();
    files.push(...(page.files || []));
    pageToken = page.nextPageToken || "";
  } while (pageToken);
  return files;
}

async function newDriveId(token: string, code: ErrorCode): Promise<string> {
  const response = await driveFetch(token,driveApi+"/files/generateIds?count=1&space=drive");
  if (!response.ok) await driveFailure(response,"files.generateIds",code);
  const id = (await response.json()).ids?.[0];
  if (typeof id !== "string" || !driveId.test(id)) fail(code);
  return id;
}

type VideoConfig = {player_id: string; player_name: string; drive_folder_id: string | null};
type Reservation = {folder_id: string; parent_id: string; folder_name: string};
type Client = SupabaseClient;

async function config(db: Client, group: string, player: string | null): Promise<VideoConfig> {
  const {data,error} = await db.rpc("get_player_video_config",{p_group_id:group,p_player_id:player});
  if (error) databaseError(error,"video_error");
  if (!data?.[0]?.player_id) fail("forbidden");
  return data[0];
}

async function rootId(admin: Client, group: string): Promise<string | null> {
  const {data,error} = await admin.from("coaching_group_drive_roots").select("folder_id").eq("group_id",group).maybeSingle();
  if (error) databaseError(error,"setup_failed");
  return data?.folder_id ?? null;
}

function driveSetup(admin: Client, actor: string, group: string) {
  return async (action: string, player: string | null, folder: string | null, parent: string | null = null, issue: string | null = null, version: string | null = null) => {
    const {data,error} = await admin.rpc("write_player_video_drive_setup",{
      p_action:action,p_actor:actor,p_group_id:group,p_player_id:player,p_folder_id:folder,p_parent_id:parent,p_issue:issue,p_topology_version:version,
    });
    if (error) databaseError(error,"setup_failed");
    return data;
  };
}

function identity(group: string, player: string) {
  return {kinballGroup:group,kinballPlayer:player};
}

async function verifiedFolder(token: string, id: string, code: ErrorCode, writable: boolean, note: () => Promise<unknown>) {
  try {
    return await getFolder(token,id,code,writable);
  } catch (error) {
    if (error instanceof VideoError && error.code === code) {
      await note().catch(() => console.error("player-drive could not record unavailable folder"));
    }
    throw error;
  }
}

async function prepareFolder(admin: Client, actor: string, group: string, player: VideoConfig) {
  const playerId = player.player_id;
  const write = driveSetup(admin,actor,group);
  if (player.drive_folder_id) {
    const id = player.drive_folder_id;
    const token = await googleToken();
    const folder = await verifiedFolder(token,id,"folder_unavailable",true,() => write("issue",playerId,id,null,"folder_unavailable"));
    return {folder,token};
  }

  const {data,error} = await admin.from("coaching_player_drive_setup").select("folder_id,parent_id,folder_name")
    .eq("group_id",group).eq("player_id",playerId).maybeSingle();
  if (error) databaseError(error,"setup_failed");
  let reservation: Reservation | null = data?.folder_id ? data as Reservation : null;
  const properties = identity(group,playerId);
  let parent = reservation?.parent_id ?? await rootId(admin,group);
  if (!parent) fail("root_missing");
  const token = await googleToken();
  let checkedParent = false;
  if (!reservation) {
    const root = await verifiedFolder(token,parent,"root_unavailable",true,() => write("issue",playerId,null,parent,"root_unavailable"));
    checkedParent = true;
    const sameName = await listDrive(token,root,
      " and mimeType=" + driveLiteral(folderType) + " and name=" + driveLiteral(player.player_name),",appProperties");
    const unmarked = sameName.filter(file => !file.appProperties?.kinballGroup && !file.appProperties?.kinballPlayer);
    if (unmarked.length) {
      // Ignore legacy folders already associated to someone else, including homonyms.
      const ids = unmarked.map(file => file.id);
      for (let i=0; i<ids.length; i+=50) {
        const batch = ids.slice(i,i+50);
        const {data:links,error:linkError} = await admin.from("coaching_player_drive_links").select("drive_folder_id").in("drive_folder_id",batch);
        if (linkError) databaseError(linkError,"setup_failed");
        if (batch.some(id => !links?.some(link => link.drive_folder_id === id))) {
          await write("issue",playerId,null,parent,"legacy_folder");
          fail("legacy_folder");
        }
      }
    }

    const topology = await readTopology(admin);
    const reservedId = await newDriveId(token,"folder_create_failed");
    await validateTopology(token,topology,{...root,id:reservedId,parents:[root.id]},group,"individual",true);
    const result = await write("reserve",playerId,reservedId,parent,null,topology.version);
    if (result.linked) return {folder:await getFolder(token,result.linked,"folder_unavailable",true),token};
    reservation = result as Reservation;
    checkedParent = checkedParent && parent === reservation.parent_id;
    parent = reservation.parent_id;
  }

  const id = reservation.folder_id;
  const fields = "id,name,mimeType,trashed,parents,driveId,capabilities(canAddChildren),appProperties";
  let folder = await getDriveFile(token,id,fields,"folder_create_failed",true);
  if (!folder) {
    if (!checkedParent) await verifiedFolder(token,parent,"root_unavailable",true,() => write("issue",playerId,null,parent,"root_unavailable"));
    const started = await write("begin_create",playerId,id,parent);
    if (started.linked) return {folder:await getFolder(token,id,"folder_unavailable",true),token};
    const response = await driveFetch(token,driveApi+"/files?supportsAllDrives=true&fields="+encodeURIComponent(fields),{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id,name:reservation.folder_name,mimeType:folderType,parents:[parent],appProperties:properties}),
    });
    // Drive rejects a second creation with the same pre-generated ID.
    if (response.status === 409) folder = await getDriveFile(token,id,fields,"folder_create_failed");
    else if (!response.ok) await driveFailure(response,"folders.create","folder_create_failed");
    else folder = await response.json();
  }
  if (!folder || folder.id !== id || folder.mimeType !== folderType || folder.trashed || !folder.capabilities?.canAddChildren ||
      !folder.parents?.includes(parent) || folder.appProperties?.kinballGroup !== group ||
      folder.appProperties?.kinballPlayer !== playerId) fail("folder_create_failed");
  const result = await write("complete",playerId,id,parent);
  if (result.linked !== id) fail("folder_conflict");
  return {folder,token};
}

type Ticket = {
  user: string; group: string; player: string; folder: string; file: string;
  name: string; mime: string; size: number; expires: number;
};
async function ticketSignature(encoded: string) {
  return await hmacSha256Hex(signingSecret(),"kinball:upload:v2:"+encoded);
}
async function encodeTicket(ticket: Ticket) {
  const encoded = encodeURIComponent(JSON.stringify(ticket));
  return encoded + "." + await ticketSignature(encoded);
}
async function verifyTicket(signed: string, user: string, group: string, row: VideoConfig): Promise<Ticket> {
  if (signed.length > 5000) fail("invalid_request");
  const dot = signed.lastIndexOf(".");
  const encoded = signed.slice(0,dot);
  const signature = signed.slice(dot+1);
  if (dot < 1 || !/^[0-9a-f]{64}$/.test(signature)) fail("invalid_request");
  const expected = await ticketSignature(encoded);
  let difference = 0;
  for (let i=0; i<expected.length; i++) difference |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  if (difference) fail("forbidden");
  const ticket = JSON.parse(decodeURIComponent(encoded)) as Ticket;
  if (ticket.user !== user || ticket.group !== group || ticket.player !== row.player_id || ticket.folder !== row.drive_folder_id) fail("forbidden");
  if (ticket.expires <= Date.now()) fail("upload_expired");
  return ticket;
}

function fileInput(payload: Record<string,unknown>) {
  const name = String(payload.file_name || "").trim();
  const mime = String(payload.mime_type || "");
  const size = Number(payload.size_bytes || 0);
  if (!name || name.length>255 || !/^video\/[A-Za-z0-9.+_-]+$/i.test(mime) || !Number.isSafeInteger(size) || size<=0) fail("invalid_request");
  return {name,mime,size};
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok",{headers:cors});
  let action: string | undefined;
  try {
    if (req.method !== "POST") fail("invalid_request");
    const auth = req.headers.get("Authorization");
    if (!auth) fail("session_expired");
    const url = Deno.env.get("SUPABASE_URL")!;
    const db = createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:auth}}});
    const {data:{user},error:userError} = await db.auth.getUser();
    if (userError || !user) fail("session_expired");
    const payload = await req.json().catch(() => null);
    action = payload?.action;
    const group = String(payload?.group_id || "").toLowerCase();
    if (!uuid.test(group)) fail("invalid_request");
    const admin = createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const write = driveSetup(admin,user.id,group);

    if (action === "set_group_root" || action === "associate_folder" || action === "reset_reservation") {
      const {data:setup,error} = await db.rpc("get_group_video_drive_setup",{p_group_id:group});
      if (error) databaseError(error,"setup_failed");
      if (!setup?.can_manage) fail("forbidden");
      const topology = await readTopology(admin);
      if (action === "reset_reservation") {
        const player = String(payload.player_id || "").toLowerCase();
        if (!uuid.test(player)) fail("invalid_request");
        const row = await config(db,group,player);
        if (row.drive_folder_id) fail("folder_conflict");
        const {data:reservation,error:readError} = await admin.from("coaching_player_drive_setup")
          .select("folder_id,parent_id").eq("group_id",group).eq("player_id",player).maybeSingle();
        if (readError) databaseError(readError,"setup_failed");
        const replacement = await rootId(admin,group);
        if (!reservation?.folder_id || !replacement || reservation.parent_id===replacement) fail("folder_conflict");
        const token = await googleToken();
        await getFolder(token,replacement,"root_unavailable",true);
        const previous = await getDriveFile(token,reservation.parent_id,"id,trashed","root_unavailable",true);
        if (previous && !previous.trashed) fail("folder_conflict");
        const folder = await getDriveFile(token,reservation.folder_id,"id,trashed","folder_unavailable",true);
        if (folder && !folder.trashed) fail("folder_conflict");
        await write("reset",player,reservation.folder_id,reservation.parent_id,null,topology.version);
        return json({ok:true});
      }
      const id = typeof payload.folder_id === "string" ? payload.folder_id.trim() : "";
      if (!driveId.test(id)) fail("invalid_folder");
      if (action === "set_group_root") {
        const token = await googleToken();
        const folder = await getFolder(token,id,"invalid_folder",true);
        if (folder.appProperties?.kinballGroup || folder.appProperties?.kinballPlayer) fail("invalid_folder");
        await validateTopology(token,topology,folder,group,"root");
        await write("root",null,id,null,null,topology.version);
      } else {
        const player = String(payload.player_id || "").toLowerCase();
        if (!uuid.test(player)) fail("invalid_request");
        const row = await config(db,group,player);
        if (row.drive_folder_id) fail("folder_conflict");
        if (!setup.root_id) fail("root_missing");
        const token = await googleToken();
        const folder = await getFolder(token,id,"invalid_folder",true);
        if (!folder.parents?.includes(setup.root_id)) fail("invalid_folder");
        const tags = folder.appProperties;
        if ((tags?.kinballGroup || tags?.kinballPlayer) && (tags.kinballGroup !== group || tags.kinballPlayer !== player)) fail("invalid_folder");
        await validateTopology(token,topology,folder,group,"individual");
        await write("manual",player,id,setup.root_id,null,topology.version);
      }
      return json({ok:true});
    }

    if (action === "init_upload" || action === "resume_upload") {
      const row = await config(db,group,null);
      let file, folderId, id, ticket, token;
      if (action === "resume_upload") {
        if (typeof payload.upload_ticket !== "string") fail("invalid_request");
        const previous = await verifyTicket(payload.upload_ticket,user.id,group,row);
        token = await googleToken();
        await getFolder(token,previous.folder,"folder_unavailable",true);
        file = previous;
        folderId = previous.folder;
        id = previous.file;
        ticket = payload.upload_ticket;
      } else {
        file = fileInput(payload);
        const prepared = await prepareFolder(admin,user.id,group,row);
        folderId = prepared.folder.id;
        token = prepared.token;
        id = payload.upload_protocol === 2 ? await newDriveId(token,"upload_failed") : null;
        ticket = id ? await encodeTicket({
          user:user.id,group,player:row.player_id,folder:folderId,file:id,...file,expires:Date.now()+24*60*60*1000,
        }) : null;
      }
      const response = await driveFetch(token,
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size",{
        method:"POST",
        headers:{
          "Content-Type":"application/json; charset=UTF-8",
          "X-Upload-Content-Type":file.mime,
          "X-Upload-Content-Length":String(file.size),
        },
        body:JSON.stringify({
          id:id ?? undefined,name:file.name,parents:[folderId],
          // Legacy callers do not receive a ticket. Mark the destination at initialization.
          appProperties:id ? undefined : {
            kinballUploadGroup:group,kinballUploadPlayer:row.player_id,kinballUploadFolder:folderId,
          },
        }),
      });
      if (response.status === 409 && action === "resume_upload") fail("upload_not_found");
      if (!response.ok) await driveFailure(response,"uploads.init","upload_failed");
      const uploadUrl = response.headers.get("Location");
      if (!uploadUrl || !uploadUrl.startsWith("https://www.googleapis.com/upload/drive/")) fail("upload_failed");
      return json({upload_url:uploadUrl,upload_ticket:ticket,drive_folder_id:folderId,player_id:row.player_id});
    }

    if (action === "finalize_upload") {
      const row = await config(db,group,null);
      if (!row.drive_folder_id) fail("folder_unavailable");
      const isModern = payload.upload_protocol === 2 || typeof payload.upload_ticket === "string";
      if (isModern && typeof payload.upload_ticket !== "string") fail("invalid_request");
      const ticket = isModern ? await verifyTicket(payload.upload_ticket,user.id,group,row) : null;
      const title = String(payload.title || "").trim().slice(0,180);
      const comment = String(payload.comment || "").trim().slice(0,1500);
      const input = ticket ?? fileInput(payload);
      const token = await googleToken();
      let file: DriveFile | undefined | null;
      if (ticket) {
        file = await getDriveFile(token,ticket.file,"id,name,mimeType,size,createdTime,parents,trashed","finalize_failed",true);
        if (file && (file.id !== ticket.file || file.trashed || !file.parents?.includes(ticket.folder) ||
          Number(file.size) !== ticket.size || !file.mimeType.startsWith("video/"))) fail("finalize_failed");
      } else {
        // Cached clients keep their pre-existing contract during rollout.
        const folder = await getFolder(token,row.drive_folder_id,"folder_unavailable");
        const children = await listDrive(token,folder," and name="+driveLiteral(input.name),",appProperties");
        const matching = children.filter(f => f.name===input.name && f.mimeType.startsWith("video/") &&
          Number(f.size)===input.size && f.appProperties?.kinballUploadGroup===group &&
          f.appProperties?.kinballUploadPlayer===row.player_id && f.appProperties?.kinballUploadFolder===folder.id);
        if (matching.length>1) fail("upload_ambiguous");
        file = matching[0];
      }
      if (!file) fail("upload_not_found");

      const {error:insertError} = await admin.from("coaching_player_videos").upsert({
        group_id:group,player_id:row.player_id,drive_file_id:file.id,file_name:file.name,
        mime_type:file.mimeType,size_bytes:Number(file.size),title:title||null,player_comment:comment||null,
        uploaded_by:user.id,uploaded_at:file.createdTime||new Date().toISOString(),status:"new",
      },{onConflict:"drive_file_id",ignoreDuplicates:true});
      if (insertError) databaseError(insertError,"finalize_failed");
      const scoped = () => admin.from("coaching_player_videos");
      const {data:existing,error:readError} = await scoped().select("id,uploaded_by,title,player_comment").eq("drive_file_id",file.id)
        .eq("group_id",group).eq("player_id",row.player_id).maybeSingle();
      if (readError) databaseError(readError,"finalize_failed");
      if (!existing) fail("folder_conflict");
      if (!existing.uploaded_by) {
        // Only a row discovered by Drive sync can be completed. The predicate also fences concurrent replays.
        const {error:updateError} = await scoped().update({title:existing.title ?? (title||null),player_comment:existing.player_comment ?? (comment||null),uploaded_by:user.id})
          .eq("id",existing.id).eq("group_id",group).eq("player_id",row.player_id).is("uploaded_by",null);
        if (updateError) databaseError(updateError,"finalize_failed");
      }
      return json({ok:true,video_id:existing.id,drive_file_id:file.id,name:file.name});
    }

    if (action === "get_stream_url") {
      const videoId = String(payload.video_id || "");
      if (!uuid.test(videoId)) fail("invalid_request");
      const {data:video,error} = await admin.from("coaching_player_videos").select("player_id,drive_file_id")
        .eq("id",videoId).eq("group_id",group).maybeSingle();
      if (error) databaseError(error,"video_error");
      if (!video?.drive_file_id) fail("video_not_found");
      await config(db,group,video.player_id);

      const exp = Math.floor(Date.now()/1000)+(2*60*60);
      const sig = await hmacSha256Hex(signingSecret(),`${video.drive_file_id}.${exp}`);
      const workerUrl = new URL("https://kinball-video-proxy.tuonghuy-ng.workers.dev/");
      workerUrl.searchParams.set("file",video.drive_file_id);
      workerUrl.searchParams.set("exp",String(exp));
      workerUrl.searchParams.set("sig",sig);
      return json({stream_url:workerUrl.toString(),expires_at:new Date(exp*1000).toISOString(),transport:"cloudflare_worker"});
    }

    if (action === "sync") {
      const player = payload.player_id ? String(payload.player_id).toLowerCase() : null;
      if (player && !uuid.test(player)) fail("invalid_request");
      const row = await config(db,group,player);
      if (!row.drive_folder_id) return json({count:0});
      const token = await googleToken();
      const id = row.drive_folder_id;
      const folder = await verifiedFolder(token,id,"folder_unavailable",false,() => write("issue",row.player_id,id,null,"folder_unavailable"));
      const queue = [folder];
      const seen = new Set<string>();
      let count = 0;
      while (queue.length) {
        const parent = queue.shift()!;
        if (seen.has(parent.id)) continue;
        seen.add(parent.id);
        const files = await listDrive(token,parent);
        const videos = files.filter(f => f.mimeType.startsWith("video/"));
        queue.push(...await unassignedSubfolders(admin,files.filter(f => f.mimeType === folderType)));
        for (const file of videos) {
          const {error} = await admin.from("coaching_player_videos").upsert({
            group_id:group,player_id:row.player_id,drive_file_id:file.id,file_name:file.name,
            mime_type:file.mimeType,size_bytes:file.size?Number(file.size):null,
            uploaded_at:file.createdTime||new Date().toISOString(),status:"seen",
          },{onConflict:"drive_file_id",ignoreDuplicates:true});
          if (error) databaseError(error,"video_error");
        }
        count += videos.length;
      }
      await write("issue",row.player_id,id).catch(() => console.error("player-drive could not clear unavailable folder"));
      return json({count});
    }

    fail(action === "append_review" ? "review_gone" : "invalid_request");
  } catch (error) {
    const code = error instanceof VideoError ? error.code : action === "finalize_upload" ? "finalize_failed" : "video_error";
    if (!(error instanceof VideoError)) console.error("player-drive unexpected",error instanceof Error ? error.name : "unknown");
    const [status,message] = errors[code];
    return json({code,error:message},status);
  }
});
