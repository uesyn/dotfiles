import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { messages } from "./messages.ts";
import type { Version } from "./version.ts";
import type { Comparison, Content } from "../../review-sdk/latest.ts";

// Fixed program, not shell text. Only server-generated commands and bounded JSON
// arguments cross the connection. No checkout, filters, source refs or index writes.
const program = String.raw`
const fs = require('node:fs'), path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {home,scope,request:r} = JSON.parse(Buffer.from(process.argv[1], 'base64').toString());
const root = process.cwd(), max = 256*1024;
const check = ok => { if (!ok) throw Error('Unavailable'); };
const digest = data => createHash('sha256').update(data).digest('hex');
const absent = {kind:'deleted'};
const version = (bytes, executable, body) => {
  check(bytes.length <= max && !bytes.includes(0));
  const text = bytes.toString('utf8');
  check(Buffer.from(text).equals(bytes));
  return {kind:'file', executable, ...(body ? {text} : {digest:digest(bytes)})};
};
function allowed(name) {
  check(!/[\\\x00-\x1f]/.test(name));
  const parts = name.split('/');
  check(parts.every(p => p && p !== '.' && p !== '..' && !/^(\.git|\.studio-review)$/i.test(p)));
  return parts;
}
function read(name, body) {
  const parts = allowed(name), descriptors = [];
  let parent = root;
  // Directory descriptors prevent a parent being replaced with a symlink
  // between the check and the final open. Never fall back to a string walk.
  if(parts.length>1) check(process.platform==='linux' && fs.existsSync('/proc/self/fd'));
  try {
    for (const part of parts.slice(0,-1)) {
      const fd = fs.openSync(path.join(parent,part), fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
      descriptors.push(fd);
      parent = '/proc/self/fd/'+fd;
      check(!fs.existsSync(path.join(parent,'.git')));
    }
    const file = path.join(parent,parts.at(-1));
    const st = fs.lstatSync(file);
    check(st.isFile() && st.size<=max && st.nlink===1);
    const fd = fs.openSync(file, fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    descriptors.push(fd);
    const info = fs.fstatSync(fd);
    check(info.isFile() && info.ino===st.ino && info.dev===st.dev && info.size<=max);
    const data = Buffer.alloc(info.size+1);
    check(fs.readSync(fd,data,0,data.length,0) === info.size);
    const after = fs.fstatSync(fd);
    check(after.ctimeMs===info.ctimeMs && after.size===info.size && after.nlink===1);
    return version(data.subarray(0,info.size),!!(info.mode & 0o100),body);
  } catch(e) {
    if(e.code === 'ENOENT' && fs.existsSync(parent) && fs.existsSync(root)) return absent;
    throw e;
  } finally { for (const fd of descriptors) fs.closeSync(fd); }
}
// A content-identical rewrite can otherwise trigger a stat-only index
// replacement even with --no-optional-locks (git diff auto refresh).
const git = (args,input,cwd=root) => execFileSync('git',['--no-optional-locks','--literal-pathspecs','-c','diff.autoRefreshIndex=false','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','gc.auto=0',...args],{
  cwd, input, stdio:['pipe','pipe','pipe'],timeout:10000,maxBuffer:['diff','diff-tree','ls-files'].includes(args[0])?4*1024*1024:max+4096,
  env:{
    PATH:process.env.PATH,
    // Only ls-files needs global excludes. Keep global drivers and filters
    // disabled in every command that reads file contents.
    ...(args[0]==='ls-files'?{HOME:home,XDG_CONFIG_HOME:process.env.XDG_CONFIG_HOME}:{GIT_CONFIG_GLOBAL:'/dev/null'}),
    GIT_CONFIG_NOSYSTEM:'1',GIT_NO_LAZY_FETCH:'1',GIT_NO_REPLACE_OBJECTS:'1',GIT_TERMINAL_PROMPT:'0'
  }
});
function baseline(name,base) {
  allowed(name);
  check(/^[0-9a-f]{40,64}$/.test(base));
  const entry=git(['ls-tree','-z',base,'--',name]).toString();
  if(!entry) return absent;
  const m=/^(100644|100755) blob ([0-9a-f]+)\t/.exec(entry);
  check(m && entry.slice(m[0].length)===name+'\0');
  return version(git(['cat-file','blob',m[2]]),m[1]==='100755',true);
}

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
  return version(git(['cat-file','blob',oid]),mode==='100755',body);
}
function latest() {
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
  const source=commit ? ['diff-tree','-r','--no-commit-id',...(parent?[]:['--root'])] : ['diff',...(staged?['--cached']:[])];
  const diff=()=>git([...source,'--no-ext-diff','--no-textconv','--ignore-submodules=all','--no-renames',
    '--raw','--numstat','--no-abbrev','-z',...(parent?[parent]:[]),base,'--',spec]);
  const raw=diff();
  // With auto-refresh off, raw M records can describe only a stat change.
  // In the same diff invocation, numstat omits those but retains mode-only
  // changes and empty added/deleted files (0,0). No second index or lock.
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
  if(includeOthers && (!r.path || !fields.length)) {
    for(const name of others(spec,head)) {
      if(headers.has(name) || (r.path && name!==r.path)) continue;
      // Exclude internal data even on machines that keep review state in the worktree.
      if(name.split('/').some(p=>/^(\.git|\.studio-review)$/i.test(p))) continue;
      fields.push('U',name);
    }
  }
  const files=[];
  const statuses={U:'untracked',A:'added',M:'modified',D:'deleted',T:'typechange'};
  for(let i=0;i<fields.length;i+=2) {
    const status=statuses[fields[i]], name=fields[i+1];
    check(status && name.startsWith(prefix));
    allowed(name);
    const content=body=>status==='deleted'?absent:(staged||commit)?blobContent(headers.get(name),body):read(name,body);
    if(r.path!==undefined) {
      check(name===r.path && fields.length===2);
      const unavailable={head,base,files:[]};
      if(stamp()!==initialStamp) return unavailable;
      const current=content(true);
      check(status==='deleted'||current.kind==='file');
      const before=commit && !parent ? absent : baseline(name,parent ?? base);
      // Do not publish a body read across a revert, even if a second edit
      // restores the original Git status before the final diff.
      if(current.kind===before.kind && current.text===before.text && current.executable===before.executable) return unavailable;
      if(status==='untracked' && (before.kind!=='deleted' || !others(spec,head).includes(name))) return unavailable;
      if(!commit && (!diff().equals(raw) || stamp()!==initialStamp || currentHead()!==head)) return unavailable;
      return {head,base,files:[],preview:{current,before}};
    }
    if(files.length===3000) break;
    const item={path:name,status};
    if(r.observe) {
      try {
        const value=content(false);
        if(status==='deleted'||value.kind==='file') item.version=value;
      } catch { /* unreadable, binary or unsafe */ }
    }
    files.push(item);
  }
  if(!commit && r.observe) check(stamp()===initialStamp && currentHead()===head);
  return {head,base,files,partial:fields.length>6000};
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
process.stdout.write(JSON.stringify(r.kind==='destroy' ? mutate(run) : run()));
`;
type Request =
	| { kind: "history" }
	| { kind: "identity" }
	| { kind: "latest"; comparison?: Comparison; folder: string; base?: string; path?: string; observe?: boolean }
	| { kind: "destroy"; homeId: string; volume: string };
type Reply = {
	history: { id: string; title: string }[];
	identity: string;
	latest: {
		head: string;
		base: string;
		partial?: boolean;
		files: { version?: Version; path: string; status: "untracked" | "added" | "modified" | "deleted" | "typechange" }[];
		preview?: { current: Content; before: Content };
	};
	destroy: boolean;
};
export const unavailable = () => invalid("args", "Review unavailable", { message: messages.message("unavailable") });

// Translate only machine failures. Authorization and epoch checks have their own refusals.
export async function reviewCall<R extends Exclude<Request, { kind: "destroy" }>>(
	on: MachineHost,
	root: string,
	request: R,
	ctx: Context,
): Promise<Reply[R["kind"]]> {
	try {
		return await machineCall(on, root, "", request, ctx);
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw unavailable();
	}
}

export async function machineCall<R extends Request>(
	on: MachineHost,
	root: string,
	scope: string,
	request: R,
	ctx: Context,
): Promise<Reply[R["kind"]]> {
	const env: Record<string, string> = { NODE_OPTIONS: "", NODE_PATH: "" };
	const input = Buffer.from(JSON.stringify({ home: on.home, scope, request })).toString("base64");
	if (on.platform !== "posix" || input.length > 110000) throw Error("Unsupported review request");
	let output = "";
	const reply = await on.env.exec(
		["node", "--input-type=commonjs", "-e", program, input],
		{
			cwd: root,
			timeout: 30,
			env,
			onOutput(data, _, info) {
				if (info.stream === "stdout" && output.length < 4 * 1024 * 1024) output += data;
			},
		},
		ctx,
	);
	if (!reply.ok || reply.value.exitCode !== 0 || output.length > 4 * 1024 * 1024)
		throw Error("Review machine unavailable");
	return JSON.parse(output);
}
