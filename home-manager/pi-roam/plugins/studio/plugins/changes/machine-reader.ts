import { REVIEW_PAGE_UNITS } from "../../review-sdk/latest.ts";

// Machine-side I/O. The caller supplies a fixed program and a JSON request.
export const readerSource = String.raw`
const absent = {kind:'deleted'};
const overLimit = Error('File too large');
// Hash the original bytes, not a re-encoding. Retain only the requested
// window. Decode across chunk boundaries without stripping a leading BOM.
// A positive body is the first source line to collect; zero means digest only.
function reader(executable,body) {
  const hash=createHash('sha256'), decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  const limit=${REVIEW_PAGE_UNITS};
  let size=0, lines=0, tail=false, text='', skip=body-1, column=r.column??0;
  function accept(chunk) {
    if(!body || !chunk.length || column<0 || text.length>limit) return;
    let from=0;
    if(skip>0) {
      while(skip) {
        const i=chunk.indexOf('\n',from);
        if(i<0) return;
        from=i+1; skip--;
      }
    }
    if(column) {
      const end=chunk.indexOf('\n',from);
      if(end>=0 && end-from<column) { column=-1; return; }
      const n=Math.min(column,chunk.length-from);
      column-=n; from+=n;
    }
    if(text.length<=limit) text+=chunk.slice(from,from+limit+1-text.length);
  }
  return {
    push(bytes) {
      size+=bytes.length;
      check(size<=max && !bytes.includes(0));
      hash.update(bytes);
      const chunk=decoder.decode(bytes,{stream:true});
      if(body) {
        for(let i=chunk.indexOf('\n');i>=0;i=chunk.indexOf('\n',i+1)) lines++;
        if(chunk.length) tail=!chunk.endsWith('\n');
        accept(chunk);
      }
    },
    finish() {
      accept(decoder.decode());
      const version={kind:'file',digest:hash.digest('hex'),executable};
      if(!body) return version;
      return {version,size,lines:lines+Number(tail),text};
    }
  };
}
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
    check(st.isFile() && st.nlink===1);
    if(st.size>max) throw overLimit;
    const fd = fs.openSync(file, fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    descriptors.push(fd);
    const info = fs.fstatSync(fd);
    check(info.isFile() && info.ino===st.ino && info.dev===st.dev && info.size<=max);
    const readerState=reader(!!(info.mode & 0o100),body);
    const data=Buffer.allocUnsafe(Math.min(info.size+1,256*1024));
    let total=0;
    for(;;) {
      const n=fs.readSync(fd,data,0,data.length,null);
      if(!n) break;
      total+=n;
      readerState.push(data.subarray(0,n));
    }
    const after = fs.fstatSync(fd);
    check(total===info.size && after.ctimeMs===info.ctimeMs && after.size===info.size && after.nlink===1);
    return readerState.finish();
  } catch(e) {
    if(e.code === 'ENOENT' && fs.existsSync(parent) && fs.existsSync(root)) return absent;
    throw e;
  } finally { for (const fd of descriptors) fs.closeSync(fd); }
}
// A content-identical rewrite can otherwise trigger a stat-only index
// replacement even with --no-optional-locks (git diff auto refresh).
const gitArgs = args => ['--no-optional-locks','--literal-pathspecs','-c','diff.autoRefreshIndex=false','-c','core.bigFileThreshold=10m','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','gc.auto=0',...args];
const gitOptions=(args,input,cwd=root)=>({
  cwd, input, stdio:['pipe','pipe','pipe'],timeout:10000,maxBuffer:['diff','diff-tree','ls-files'].includes(args[0])?4*1024*1024:1024*1024,
  env:{
    PATH:process.env.PATH,
    // Only ls-files needs global excludes. Keep global drivers and filters
    // disabled in every command that reads file contents.
    ...(args[0]==='ls-files'?{HOME:home,XDG_CONFIG_HOME:process.env.XDG_CONFIG_HOME}:{GIT_CONFIG_GLOBAL:'/dev/null'}),
    GIT_CONFIG_NOSYSTEM:'1',GIT_NO_LAZY_FETCH:'1',GIT_NO_REPLACE_OBJECTS:'1',GIT_TERMINAL_PROMPT:'0'
  }
});
const git=(args,input,cwd)=>execFileSync('git',gitArgs(args),gitOptions(args,input,cwd));
async function streamGit(args,accept) {
  const child=spawn('git',gitArgs(args),{...gitOptions(args),stdio:['ignore','pipe','ignore'],timeout:90000});
  const done=new Promise(resolve=>{
    child.on('error',()=>resolve(false));
    child.on('close',code=>resolve(code===0));
  });
  try {
    for await (const bytes of child.stdout) accept(bytes);
    check(await done);
  } finally { if(child.exitCode===null) child.kill(); }
}
async function blob(oid,executable,body) {
  const size=Number(git(['cat-file','-s',oid]));
  check(Number.isSafeInteger(size) && size>=0);
  if(size>max) throw overLimit;
  const state=reader(executable,body);
  let n=0;
  await streamGit(['cat-file','blob',oid],bytes=>{ state.push(bytes); n+=bytes.length; });
  check(n===size);
  return state.finish();
}
function baseline(name,base,body) {
  allowed(name);
  check(/^[0-9a-f]{40,64}$/.test(base));
  const entry=git(['ls-tree','-z',base,'--',name]).toString();
  if(!entry) return absent;
  const m=/^(100644|100755) blob ([0-9a-f]+)\t/.exec(entry);
  check(m && entry.slice(m[0].length)===name+'\0');
  return blob(m[2],m[1]==='100755',body);
}

`;
