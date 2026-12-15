// Dedicated durable journal; no secrets or cleartext message bodies in the outbox.
export function createSyncJournal({userId,site,conversation}) {
  const key=JSON.stringify([userId,site,conversation]);
  async function access(mode,value) {
    const db=await new Promise((resolve,reject)=>{
      const r=indexedDB.open('amoret-text-sync-pilot-v1',1);
      r.onupgradeneeded=()=>r.result.createObjectStore('journal');
      r.onsuccess=()=>resolve(r.result);
      r.onerror=()=>reject(r.error);
      r.onblocked=()=>reject(Error('Sync journal is blocked'));
    });
    try{
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction('journal',mode==='read'?'readonly':'readwrite');
        const store=tx.objectStore('journal');
        const req=mode==='read'?store.get(key):store.put(value,key);
        tx.oncomplete=()=>resolve(req.result);
        tx.onerror=tx.onabort=()=>reject(tx.error||Error('Sync journal transaction failed'));
      });
    }finally{db.close();}
  }
  return {read:()=>access('read'),write:value=>access('write',value)};
}
