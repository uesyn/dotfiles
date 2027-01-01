// Machine-side I/O. The caller supplies a fixed program and a JSON request.
export const readerSource = String.raw`const digest = data => createHash('sha256').update(data).digest('hex');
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

`;
