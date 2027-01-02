import { readerSource } from "./machine-reader.ts";
import { diffSource } from "./machine-diff.ts";

// Fixed program, not shell text. Only server-generated commands and bounded JSON
// arguments cross the connection. No checkout, filters, source refs or index writes.
export function reviewProgram(maxBytes: number) {
	if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error("Invalid review limit");
	return String.raw`
const fs = require('node:fs'), path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const {execFileSync,spawn} = require('node:child_process');
const {home,scope,request:r} = JSON.parse(Buffer.from(process.argv[1], 'base64').toString());
const root = process.cwd(), max = ${maxBytes};
const check = ok => { if (!ok) throw Error('Unavailable'); };
${readerSource}
const privateDir = d => {
  const st=fs.lstatSync(d);
  check(st.isDirectory() && st.uid===process.getuid() && !(st.mode & 0o077));
};
function location() {
  check(/^[a-f0-9]{64}$/.test(scope));
  const parent=path.join(fs.realpathSync(home),'.studio-review');
  check(r.kind==='destroy' && root===fs.realpathSync(home));
  return {parent,dir:path.join(parent,scope)};
}
// Serialize cleanup with any earlier installation still using this volume.
// Never steal it on timeout: a disconnected writer may still be running.
function mutate(fn) {
  const {parent}=location();
  privateDir(parent);
  const lock=path.join(parent,'writer.lock');
  const wait=new Int32Array(new SharedArrayBuffer(4));
  for(let tries=0;;tries++) {
    try {fs.mkdirSync(lock,{mode:0o700});break} catch(e){if(e.code!=='EEXIST'||tries>=100) throw e}
    Atomics.wait(wait,0,0,50);
  }
  try {return fn()} finally {fs.rmdirSync(lock)}
}
function rotate(dir) {
  const ticket=randomUUID(), tmp=path.join(dir,ticket);
  fs.writeFileSync(tmp,ticket,{flag:'wx',mode:0o600});
  fs.renameSync(tmp,path.join(dir,'ticket'));
  return ticket;
}
const uuid = value => typeof value==='string' && /^[0-9a-f-]{36}$/.test(value);
function stat(name) { return fs.lstatSync(name,{throwIfNoEntry:false}); }
function marker(name) {
  const st=stat(name);
  check(st?.isFile() && st.nlink===1 && st.uid===process.getuid() && st.size===36);
  const value=fs.readFileSync(name,'utf8');
  check(uuid(value));
  return value;
}
// Only template-free loose stores created here are eligible. Inspect the whole
// tree before moving it, including dangling links. Never recursively rm a path
// supplied by a client, follow links, or descend into an unknown directory.
function inventory(root,volume,partial) {
  privateDir(root);
  const dev=stat(root).dev, files=[], dirs=[];
  check(dev===stat(path.dirname(root)).dev);
  function visit(rel) {
    for(const name of fs.readdirSync(path.join(root,rel))) {
      const key=rel ? rel+'/'+name : name, file=path.join(root,key), st=stat(file);
      check(st && st.uid===process.getuid() && st.dev===dev);
      if(st.isDirectory()) {
        check(/^(objects(\/(info|pack|[0-9a-f]{2}))?|refs(\/(heads|tags|review))?)$/.test(key));
        visit(key); dirs.push(file);
      } else {
        check(st.isFile() && st.nlink===1);
        check(/^(HEAD|config|ticket|volume|objects\/[0-9a-f]{2}\/[0-9a-f]{62}|refs\/review\/[0-9a-f-]{36})$/.test(key));
        if(key!=='volume') files.push(file);
      }
    }
  }
  visit('');
  const id=path.join(root,'volume');
  if(stat(id)) check(marker(id)===volume);
  else check(partial && !files.length && !dirs.length);
  return {files,dirs,id};
}
function destroy() {
  const {dir,parent}=location();
  check(uuid(r.volume) && marker(path.join(parent,'volume'))===r.homeId);
  const owner=path.join(parent,'owner-'+scope), trash=path.join(parent,'retired-'+scope+'-'+r.volume);
  // Invalidate even a prepare delayed before mkdir. No owner + no directory
  // means creation never ran, or the reply to a completed deletion was lost.
  if(stat(owner)) {
    check(marker(owner)===r.volume);
    check(!!stat(dir)!==!!stat(trash));
  } else {
    check(!stat(dir));
    if(stat(trash)) {
      privateDir(trash);
      check(!fs.readdirSync(trash).length);
    }
  }
  if(stat(dir)) inventory(dir,r.volume,false);
  marker(path.join(parent,'ticket'));
  rotate(parent);
  if(stat(dir)) fs.renameSync(dir,trash);
  if(!stat(trash)) return true;
  const {files,dirs,id}=inventory(trash,r.volume,true);
  for(const file of files) fs.unlinkSync(file);
  for(const folder of dirs) fs.rmdirSync(folder);
  if(stat(id)) fs.unlinkSync(id);
  if(stat(owner)) fs.unlinkSync(owner);
  fs.rmdirSync(trash);
  return true;
}
// Untracked files must be independently eligible, not just absent from
// the index. Never turn a staged deletion into a read of its replacement.
function others(spec,head) {
  const list=git(['ls-files','--others','--exclude-standard','-z','--',spec]);
  const text=list.toString();
  check(Buffer.from(text).equals(list));
  if(!text) return [];
  const removed=git(['diff','--cached','--no-ext-diff','--no-textconv','--ignore-submodules=all',
    '--no-renames','--diff-filter=D','--name-only','-z',head,'--',spec]);
  const excluded=new Set(removed.toString().split('\0'));
  return text.split('\0').filter(name=>name && !name.endsWith('/') && !excluded.has(name));
}
function blobContent(header,body) {
  const [,mode,oid]=/^:[0-7]+ (100644|100755) [0-9a-f]+ ([0-9a-f]+) /.exec(header) || [];
  check(mode && oid && !/^0+$/.test(oid));
  return blob(oid,mode==='100755',body);
}
${diffSource}
async function latest() {
  const relative = path.relative(root,r.folder);
  if(relative) allowed(relative);
  check(path.resolve(root,relative)===r.folder);
  const currentHead=()=>git(['rev-parse','--verify','HEAD^{commit}']).toString().trim();
  const head=currentHead();
  const commit=r.comparison && !['latest','tracked','staged'].includes(r.comparison) ? r.comparison : undefined;
  // The binding used by personal progress and Threads is HEAD for live
  // targets, the selected commit (not its parent) for immutable targets.
  const base=commit ?? head;
  check(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base) && base.length===head.length);
  check(r.base===undefined || r.base===base);
  let parent;
  if(commit) {
    check(git(['cat-file','-t',commit]).toString().trim()==='commit');
    git(['merge-base','--is-ancestor',commit,head]);
    // Inspect the stored parent, not a shallow boundary masquerading as a
    // root. If its objects are missing, fail rather than show a full addition.
    const header=git(['cat-file','commit',commit]).toString().split('\n\n',1)[0];
    parent=/^parent ([0-9a-f]+)$/m.exec(header)?.[1];
  } else {
    // Even a name-only worktree diff can run a configured clean filter.
    const config=git(['config','--name-only','--null','--list']).toString();
    check(!config.split('\0').some(k=>/^filter\..*\.(clean|process)$/i.test(k)));
  }
  const prefix=relative?relative+'/':'';
  if(r.path!==undefined) {
    allowed(r.path);
    check(r.path.startsWith(prefix));
  }
  // Git replaces the index atomically. Fence staged changes (including an
  // untrack/re-add ABA) without acquiring an index lock or writing the tree.
  const indexPath=commit || (r.path===undefined && !r.observe) ? undefined : git(['rev-parse','--git-path','index']).toString().slice(0,-1);
  const stamp=()=>{
    if(!indexPath) return;
    const st=fs.statSync(indexPath,{bigint:true,throwIfNoEntry:false});
    return st && [st.dev,st.ino,st.size,st.ctimeNs,st.mtimeNs].join(':');
  };
  const initialStamp=indexPath && stamp();
  const staged=r.comparison==='staged';
  const includeOthers=!commit && !staged && r.comparison!=='tracked';
  const spec=r.path ?? (relative || '.');
  // A conflicted path can have up to three index entries, or no HEAD
  // diff at all. Only Git knows whether the path has been resolved.
  const conflicts=new Set();
  if(!commit && (r.observe || r.path!==undefined)) {
    const bytes=git(['ls-files','--unmerged','-z','--',spec]);
    const entries=bytes.toString().split('\0');
    check(Buffer.from(bytes.toString()).equals(bytes) && entries.pop()==='');
    for(const entry of entries) {
      const name=entry.slice(entry.indexOf('\t')+1);
      check(entry.includes('\t') && name.startsWith(prefix));
      allowed(name);
      conflicts.add(name);
    }
  }
  const conflict=conflicts.has(r.path);
  // Quotes are readable on a conflict; confirmations and index previews are not.
  if(conflict && (staged || r.digestOnly)) return {head,base,files:[]};
  const source=commit ? ['diff-tree','-r','--no-commit-id',...(parent?[]:['--root'])] : ['diff',...(staged?['--cached']:[])];
  const diff=(args=source,revisions=parent?[parent,base]:[base])=>git([...args,'--no-ext-diff','--no-textconv','--ignore-submodules=all','--no-renames',
    '--raw','--numstat','--no-abbrev','-z','--diff-filter=AMDT',...revisions,'--',spec]);
  const raw=diff();
  function parse(raw) {
    // With auto-refresh off, raw M records can describe only a stat change.
    // In the same diff invocation, numstat omits those but retains mode-only
    // changes and empty added/deleted files (0,0). No second index or lock.
    // We only use numstat for membership: accept Git's -/- for large blobs
    // rather than making Git compute a second, full line diff.
    const records=raw.toString().split('\0');
    check(Buffer.from(raw.toString()).equals(raw) && records.pop()==='');
    const changes=new Map(), headers=new Map(), fields=[];
    let cursor=0;
    while(records[cursor]?.startsWith(':')) {
      const header=records[cursor++], name=records[cursor++];
      const type=/ ([AMDT])$/.exec(header);
      check(type && name && !changes.has(name));
      changes.set(name,type[1]);
      headers.set(name,header);
    }
    for(;cursor<records.length;cursor++) {
      const stat=/^(?:[0-9]+|-)\t(?:[0-9]+|-)\t([\s\S]+)$/.exec(records[cursor]);
      check(stat && changes.has(stat[1]));
      fields.push(changes.get(stat[1]),stat[1]);
      changes.delete(stat[1]);
    }
    for(const type of changes.values()) check(type==='M');
    return {fields,headers};
  }
  const {fields,headers}=parse(raw);
  // Join by literal repository path under the same index/HEAD fence. Only
  // listing requests need stage metadata, never previews or confirmations.
  const stages=new Map();
  if(r.observe && !commit && !staged && r.path===undefined) {
    const net=new Set(fields.filter((_,i)=>i%2));
    for(const name of conflicts) {
      stages.set(name,{stage:'conflict'});
      if(!net.has(name)) fields.push('!',name);
    }
    const cached=parse(diff(['diff','--cached']));
    if(cached.fields.length) {
      const working=parse(diff(['diff'],[]));
      const dirty=new Set(working.fields.filter((_,i)=>i%2));
      for(let i=0;i<cached.fields.length;i+=2) {
        const type=cached.fields[i], name=cached.fields[i+1];
        if(conflicts.has(name)) continue;
        // An edit can cancel the staged change, leaving no HEAD-to-disk diff.
        const stage=!net.has(name)?'indexOnly':dirty.has(name)?'partial':'staged';
        stages.set(name,{stage,type,header:cached.headers.get(name)});
        if(stage==='indexOnly') fields.push(type,name);
      }
    }
  }
  if(includeOthers && (!r.path || !fields.length)) {
    for(const name of others(spec,head)) {
      if(conflicts.has(name) || headers.has(name) || (r.path && name!==r.path)) continue;
      // Exclude internal data even on machines that keep review state in the worktree.
      if(name.split('/').some(p=>/^(\.git|\.studio-review)$/i.test(p))) continue;
      fields.push('U',name);
    }
  }
  const files=[];
  const statuses={'!':'noDiff',U:'untracked',A:'added',M:'modified',D:'deleted',T:'typechange'};
  for(let i=0;i<fields.length;i+=2) {
    const status=statuses[fields[i]], name=fields[i+1];
    check(status && name.startsWith(prefix));
    allowed(name);
    const entry=stages.get(name);
    const content=body=>status==='deleted'?absent:(staged||commit)?blobContent(headers.get(name),body):read(name,body);
    if(r.path!==undefined) {
      check(name===r.path && fields.length===2);
      const unavailable={head,base,files:[]};
      if(stamp()!==initialStamp) return unavailable;
      const body=r.digestOnly?0:(r.line??1);
      const current=await content(body);
      const original=line=>commit && !parent ? absent : baseline(name,parent ?? base,line);
      const before=await original(body);
      const version=current.version??current, previous=before.version??before;
      check(status==='deleted'||version.kind==='file');
      if(version.kind===previous.kind && version.digest===previous.digest && version.executable===previous.executable) return unavailable;
      const reply={head,base,files:[],version,conflict};
      if(body) {
        // Thread anchors name a source line on one side, never a diff row.
        const left=r.quoteSide==='new'?absent:before, right=r.quoteSide==='old'?absent:current;
        const plan=await align(left.lines??0,right.lines??0,[...source,'--no-ext-diff','--no-textconv',
          '--ignore-submodules=all','--no-renames','--no-color','--text','--unified=0','--inter-hunk-context=0',
          ...(parent?[parent]:[]),base,'--',spec]);
        const sparse=plan.gaps.length>0;
        const oldPage=sparse ? await original({line:plan.oldStart,gaps:plan.oldGaps}) :
          left===absent || plan.oldStart===body ? left : await original(plan.oldStart);
        // Never mix a Git hunk map with a different working-tree snapshot.
        const mutable=left.lines && right.lines && !commit && !staged;
        const newPage=sparse ? await content({line:plan.newStart,gaps:plan.newGaps}) :
          right===absent || (!mutable && plan.newStart===body) ? right : await content(plan.newStart);
        if(right!==absent && (newPage.version?.digest!==version.digest || newPage.version.executable!==version.executable)) return unavailable;
        const preview=page(oldPage,newPage,plan);
        if(r.column) check([preview.before,preview.current].some(side=>side.text?.length));
        const etag=createHash('sha256').update(JSON.stringify([previous,version,r.line??1,r.column??0,preview])).digest('hex');
        const unchanged=etag===r.ifNoneMatch;
        if(unchanged) for(const side of [preview.before,preview.current]) if(side.kind==='file') side.text='';
        reply.preview={...preview,etag,unchanged};
      }
      if(status==='untracked' && (before.kind!=='deleted' || !others(spec,head).includes(name))) return unavailable;
      if(!commit && (!diff().equals(raw) || stamp()!==initialStamp || currentHead()!==head)) return unavailable;
      return reply;
    }
    if(files.length===3000) break;
    const item={path:name,status};
    if(r.observe) {
      async function observe(target,load) {
        try {
          const value=target.status==='deleted'?absent:await load();
          if(target.status==='deleted'||value.kind==='file') target.version=value;
        } catch(e) { if(e===overLimit) target.overLimit=true; }
      }
      const index=()=>blobContent(entry.header,0);
      if(entry) item.stage=entry.stage;
      if(status!=='noDiff') await observe(item,item.stage==='indexOnly'?index:()=>content(0));
      if(item.stage==='partial') {
        item.index={status:statuses[entry.type]};
        await observe(item.index,index);
      }
    }
    files.push(item);
  }
  if(!commit && r.observe) check(stamp()===initialStamp && currentHead()===head);
  return {head,base,files,conflicts:conflicts.size,partial:fields.length>6000};
}
function run() {
  check(!root.split('/').some(p => /^(\.git|\.studio-review)$/i.test(p)));
  switch(r.kind) {
    case 'latest': return latest();
    case 'history': return git(['log','-100','--no-show-signature','--format=%H%x09%s','HEAD','--']).toString().trimEnd().split('\n').map(line=>{
      const [id,...parts]=line.split('\t');return {id,title:parts.join(' ').slice(0,200)};
    });
    case 'identity': {
      const info=fs.statSync(root), gitdir=fs.statSync(git(['rev-parse','--absolute-git-dir']).toString().trim());
      return [info.dev,info.ino,gitdir.dev,gitdir.ino].join(':');
    }
    case 'destroy': return destroy();
  }
}
Promise.resolve(r.kind==='destroy' ? mutate(run) : run()).then(result=>process.stdout.write(JSON.stringify(result))).catch(()=>{process.exitCode=1});
`;
}
