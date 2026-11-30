/* Versioned local persistence for the training editor. No network side effects. */
((app) => {
  const PREFIX='kinball.training.draft.v1:';
  const ARCHIVE_PREFIX='kinball.training.archive.v1:';
  const SCHEMA_VERSION=1;
  const MAX_HISTORY=10;
  const MAX_ARCHIVES=20;

  const clone=value=>JSON.parse(JSON.stringify(value));
  const sameDocument=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const part=value=>encodeURIComponent(String(value||''));

  function validDocument(document){
    return !!document&&typeof document==='object'&&!Array.isArray(document)
      &&typeof document.fields==='object'&&document.fields!==null
      &&Array.isArray(document.planBlocks)
      &&Array.isArray(document.sessionExercises)
      &&Array.isArray(document.attendance)
      &&typeof document.resultDraft==='object'&&document.resultDraft!==null&&!Array.isArray(document.resultDraft)
      &&(document.resultMeta==null||(typeof document.resultMeta==='object'&&!Array.isArray(document.resultMeta)));
  }

  function validRecord(record){
    return !!record&&typeof record==='object'&&record.schemaVersion===SCHEMA_VERSION
      &&typeof record.userId==='string'&&!!record.userId
      &&typeof record.workspaceId==='string'&&!!record.workspaceId
      &&typeof record.draftId==='string'&&!!record.draftId
      &&Number.isInteger(record.revision)&&record.revision>=1
      &&typeof record.savedAt==='string'&&validDocument(record.document)
      &&Boolean(record.baseVersion==null||Number.isInteger(record.baseVersion))
      &&Array.isArray(record.history);
  }

  app.createTrainingDraftStore = function createTrainingDraftStore(storage=null){
    if(!storage){
      try{storage=window.localStorage}
      catch(accessError){
        storage={get length(){throw accessError},key(){throw accessError},getItem(){throw accessError},setItem(){throw accessError},removeItem(){throw accessError}};
      }
    }
    const scope=({userId,workspaceId})=>`${part(userId)}:${part(workspaceId)}:`;
    const keyFor=identity=>`${PREFIX}${scope(identity)}${part(identity.draftId)}`;
    const archiveKeyFor=identity=>`${ARCHIVE_PREFIX}${scope(identity)}${part(identity.draftId)}`;
    const newestFirst=(a,b)=>Date.parse(b.savedAt)-Date.parse(a.savedAt);

    const parse=(raw,key='')=>{
      try{
        const record=JSON.parse(raw);
        if(!validRecord(record))return {ok:false,kind:record?.schemaVersion!==SCHEMA_VERSION?'incompatible':'invalid',key,raw};
        return {ok:true,record};
      }catch(error){return {ok:false,kind:'invalid',key,raw,error}}
    };

    const read=identity=>{
      let key=keyFor(identity);
      try{
        let raw=storage.getItem(key);
        if(raw==null){key=archiveKeyFor(identity);raw=storage.getItem(key)}
        return raw==null?{ok:true,record:null}:{...parse(raw,key),key,raw};
      }catch(error){return {ok:false,kind:'storage',key,error}}
    };

    const list=({userId,workspaceId,includeSynchronized=false})=>{
      const records=[],unreadable=[];
      try{
        for(let i=0;i<storage.length;i+=1){
          const key=storage.key(i);
          if(!key?.startsWith(PREFIX)&&!(includeSynchronized&&key?.startsWith(ARCHIVE_PREFIX)))continue;
          const raw=storage.getItem(key);
          if(raw==null)continue;
          const parsed=parse(raw,key);
          if(!parsed.ok){unreadable.push(parsed);continue}
          const record=parsed.record;
          if(record.userId!==String(userId||'')||record.workspaceId!==String(workspaceId||''))continue;
          if(key===archiveKeyFor(record)&&storage.getItem(keyFor(record))!==null)continue;
          if(includeSynchronized||!record.synchronized)records.push(record);
        }
        records.sort(newestFirst);
        return {ok:true,records:clone(records),unreadable};
      }catch(error){return {ok:false,kind:'storage',error,records:[],unreadable}}
    };

    // Retention runs only in the archive namespace. A pending write from
    // another tab always uses a different key, even for the same draft ID.
    const pruneArchives=latest=>{
      const prefix=ARCHIVE_PREFIX+scope(latest);
      const latestKey=archiveKeyFor(latest);
      const older=[];
      for(let index=0;index<storage.length;index+=1){
        const key=storage.key(index);
        if(!key?.startsWith(prefix)||key===latestKey)continue;
        const raw=storage.getItem(key);
        const {record}=parse(raw,key);
        if(record?.synchronized===true&&archiveKeyFor(record)===key)older.push({key,raw,savedAt:record.savedAt});
      }
      older.sort(newestFirst).slice(MAX_ARCHIVES-1).forEach(({key,raw})=>{
        const current=storage.getItem(key);
        if(current===raw)storage.removeItem(key);
      });
    };

    const write=(candidate,{checkpointReason='',preserveCurrent=false,synchronized=false,advanceCheckpoint=null}={})=>{
      const identity={userId:candidate.userId,workspaceId:candidate.workspaceId,draftId:candidate.draftId};
      const existingResult=read(identity);
      if(!existingResult.ok)return existingResult;
      const existing=existingResult.record;
      const expected=candidate.expectedRevision??existing?.revision??0;
      if(existing&&existing.revision!==expected){
        return {ok:false,kind:'conflict',record:clone(existing)};
      }

      let history=Array.isArray(existing?.history)?clone(existing.history):[];
      if(checkpointReason){
        const document=preserveCurrent?candidate.document:existing?.document;
        const base=preserveCurrent?candidate:existing;
        const baseVersion=base?.baseVersion??null,sessionId=base?.sessionId??null;
        const last=history.at(-1);
        if(validDocument(document)){
          if(last?.baseVersion===baseVersion&&last.sessionId===sessionId&&sameDocument(last.document,document)){
            if(preserveCurrent)last.retained=true;
          }else{
            history.push({savedAt:new Date().toISOString(),reason:checkpointReason,document:clone(document),
              baseVersion,sessionId,retained:preserveCurrent});
          }
        }
      }
      if(advanceCheckpoint)history=history.map(advanceCheckpoint);
      if(synchronized)history=history.filter(entry=>entry.retained);
      history=history.slice(-MAX_HISTORY);
      const record={
        schemaVersion:SCHEMA_VERSION,
        userId:String(candidate.userId||''),
        workspaceId:String(candidate.workspaceId||''),
        draftId:String(candidate.draftId||''),
        sessionId:candidate.sessionId||null,
        sourceSessionId:candidate.sourceSessionId||null,
        baseUpdatedAt:candidate.baseUpdatedAt||null,
        baseVersion:candidate.baseVersion==null?null:candidate.baseVersion,
        ownerTabId:candidate.ownerTabId||null,
        revision:(existing?.revision??expected)+1,
        savedAt:new Date().toISOString(),
        meta:clone(candidate.meta||{}),
        document:clone(candidate.document),
        history,
        ...(synchronized?{synchronized:true}:{})
      };
      if(!validRecord(record))return {ok:false,kind:'invalid'};
      try{
        const draftKey=keyFor(record);
        storage.setItem(synchronized?archiveKeyFor(record):draftKey,JSON.stringify(record));
        if(synchronized&&existingResult.key===draftKey){
          if(storage.getItem(draftKey)!==existingResult.raw){
            const current=read(identity);
            return current.ok?{ok:false,kind:'conflict',record:current.record}:current;
          }
          storage.removeItem(draftKey);
        }
      }catch(error){return {ok:false,kind:'storage',error}}
      if(synchronized){
        try{pruneArchives(record)}catch(_){/* The saved archive remains available if retention fails. */}
      }
      return {ok:true,record:clone(record)};
    };

    const remove=identity=>{
      const current=read(identity);
      if(!current.ok)return current;
      if(!current.record)return {ok:true};
      const expected=identity.expectedRevision??identity.revision;
      if(expected!=null&&current.record.revision!==expected)return {ok:false,kind:'conflict',record:clone(current.record)};
      if(identity.ownerTabId&&current.record.ownerTabId&&current.record.ownerTabId!==identity.ownerTabId)return {ok:false,kind:'conflict',record:clone(current.record)};
      try{
        storage.removeItem(archiveKeyFor(identity));
        if(current.key===keyFor(identity))storage.removeItem(current.key);
        return {ok:true};
      }
      catch(error){return {ok:false,kind:'storage',error}}
    };

    return {prefix:PREFIX,archivePrefix:ARCHIVE_PREFIX,schemaVersion:SCHEMA_VERSION,maxHistory:MAX_HISTORY,maxArchives:MAX_ARCHIVES,keyFor,read,list,write,remove,validDocument};
  };

  app.TRAINING_DRAFT_SCHEMA_VERSION=SCHEMA_VERSION;
})(window.KinballCoach.app);
