import { REVIEW_PAGE_LINES, REVIEW_PAGE_UNITS } from "../../review-sdk/latest.ts";

// Part of the fixed program sent to the selected machine. Only Git's hunk
// coordinates are consumed. Display text always comes from the hashed readers.
export const diffSource = String.raw`
async function hunks(args, visit) {
  // A patch may contain a single line hundreds of MiB long. Retain at most
  // the numeric prefix of a hunk header, including across pipe boundaries.
  let prefix='';
  await streamGit(args, bytes=>{
    let pos=0;
    while(pos<bytes.length) {
      const lf=bytes.indexOf(10,pos), end=lf<0?bytes.length:lf;
      if(prefix.length<96 && (prefix || bytes[pos]===64))
        prefix+=bytes.toString('latin1',pos,Math.min(end,pos+96-prefix.length));
      else if(!prefix) prefix='-';
      if(lf<0) break;
      if(prefix.startsWith('@@ ')) {
        const m=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(prefix);
        check(m);
        const removed=Number(m[2]??1), added=Number(m[4]??1);
        // Git's zero-length ranges name the preceding line.
        visit(Number(m[1])-Number(removed>0),removed,Number(m[3])-Number(added>0),added);
      }
      prefix=''; pos=lf+1;
    }
  });
}

// The cursor counts aligned rows, not source lines. A replacement takes one
// row per pair, then the surplus rows from the longer side. Keep one page of
// operations even for millions of changes. Source coordinates stay independent.
async function align(oldLines,newLines,args) {
  const offset=(r.line??1)-1;
  let total=0, old=0, now=0, oldStart=1, newStart=1, ops='';
  function run(op,n) {
    check(n>=0);
    const skip=Math.min(n,Math.max(0,offset-total));
    if(op!=='+') { old+=n; oldStart+=skip; }
    if(op!=='-') { now+=n; newStart+=skip; }
    total+=n;
    ops+=op.repeat(Math.min(n-skip,${REVIEW_PAGE_LINES}-ops.length));
  }
  if(!oldLines || !newLines) run(oldLines?'-':'+',oldLines+newLines);
  else {
    await hunks(args,(a,removed,b,added)=>{
      check(a-old===b-now);
      run('=',a-old);
      run('!',Math.min(removed,added));
      if(removed>added) run('-',removed-added);
      if(added>removed) run('+',added-removed);
    });
    check(oldLines-old===newLines-now);
    run('=',oldLines-old);
  }
  check(offset<Math.max(1,total));
  return {total,oldStart,newStart,ops};
}

function page(old,now,plan) {
  const {total,oldStart,newStart,ops}=plan;
  const start=r.line??1, column=r.column??0, limit=${REVIEW_PAGE_UNITS};
  const sides=[old,now], sources=sides.map(s=>s.text??'');
  let stops=[0,0], length=0, advance=0;
  for(const op of ops) {
    if(column && length) break;
    const ends=sources.map((s,i)=>{
      if(op===(i===0?'+':'-')) return stops[i];
      const lf=s.indexOf('\n',stops[i]);
      return lf<0?s.length:lf+1;
    });
    if(ends.some(end=>end>limit)) {
      if(length) break;
      // A single oversized row spans multiple windows. Do not consume the
      // following line of the shorter side or split a surrogate pair.
      advance=limit;
      while(sources.some(s=>/[\uD800-\uDBFF]/.test(s[advance-1]??''))) advance--;
      stops=ends.map(end=>Math.min(advance,end));
      break;
    }
    stops=ends;
    length++;
  }
  const values=sides.map((side,i)=>side===absent?absent:{kind:'file',text:sources[i].slice(0,stops[i]),executable:side.version.executable});
  const next=advance ? {line:start,column:column+advance} : start+length<=total ? {line:start+length,column:0} : undefined;
  return {before:values[0],current:values[1],size:Math.max(old.size??0,now.size??0),total,next,
    oldStart,newStart,ops:ops.slice(0,advance?1:length)};
}
`;
