import { REVIEW_PAGE_LINES, REVIEW_PAGE_BYTES } from "../../review-sdk/latest.ts";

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
  // One lookahead operation keeps a trailing fold at an exact page boundary.
  const capacity=${REVIEW_PAGE_LINES}+1;
  const offset=(r.line??1)-1;
  let total=0, old=0, now=0, oldStart=1, newStart=1, ops='';
  const gaps=[], oldGaps=[], newGaps=[];
  const expanded=r.context && !r.column ? new Map(r.context.map(e=>[e.id,e])) : undefined;
  function run(op,n) {
    check(n>=0);
    const skip=Math.min(n,Math.max(0,offset-total));
    if(op!=='+') { old+=n; oldStart+=skip; }
    if(op!=='-') { now+=n; newStart+=skip; }
    total+=n;
    ops+=op.repeat(Math.min(n-skip,capacity-ops.length));
  }
  // Fold only the interior of a Git context run. Its original aligned start
  // identifies the gap across expansions, even after insertions or deletions.
  function context(n,tail=false) {
    if(!expanded || !n) return run('=',n);
    const id=total+1, amount=expanded.get(id);
    const down=(total ? 3 : 0)+(amount?.down??0), up=(tail ? 0 : 3)+(amount?.up??0);
    const end=total+n-up;
    if(n<=down+up || end<=offset || (tail && !total)) return run('=',n);
    run('=',Math.max(down,offset-total));
    const count=end-total;
    if(ops.length<capacity) {
      gaps.push({at:ops.length,id,count});
      oldGaps.push({start:old+1,count});
      newGaps.push({start:now+1,count});
    }
    old+=count; now+=count; total+=count;
    run('=',up);
  }
  if(!oldLines || !newLines) run(oldLines?'-':'+',oldLines+newLines);
  else {
    await hunks(args,(a,removed,b,added)=>{
      check(a-old===b-now);
      context(a-old);
      run('!',Math.min(removed,added));
      if(removed>added) run('-',removed-added);
      if(added>removed) run('+',added-removed);
    });
    check(oldLines-old===newLines-now);
    context(oldLines-old,true);
  }
  check(offset<Math.max(1,total));
  return {total,oldStart,newStart,ops,gaps,oldGaps,newGaps};
}

function page(old,now,plan) {
  const {total,oldStart,newStart,ops}=plan;
  const start=r.line??1, column=r.column??0, limit=${REVIEW_PAGE_BYTES};
  const sides=[old,now], sources=sides.map(s=>s.text??'');
  let stops=[0,0], length=0, advance=0, bytes=0, lines=0;
  for(const op of ops) {
    if((column && length) || lines===${REVIEW_PAGE_LINES}) break;
    const parts=sources.map((s,i)=>{
      if(op===(i===0?'+':'-')) return '';
      const lf=s.indexOf('\n',stops[i]);
      return s.slice(stops[i],lf<0?s.length:lf+1);
    });
    // Match the unified renderer: identical context appears once, while a
    // replacement costs both '-' and '+' lines. Never separate a pair.
    const same=op==='=' && parts[0]===parts[1];
    const body=same ? [parts[0]] : parts.filter(Boolean);
    const cost=body.reduce((sum,s)=>sum+1+Buffer.byteLength(s),0);
    if(lines+body.length>${REVIEW_PAGE_LINES} || bytes+cost>limit) {
      if(length) break;
      // A single oversized row spans pages. UTF-16 offsets need not coincide
      // on the two sides (e.g. emoji), so resume by code point instead.
      const iterators=parts.map(s=>s[Symbol.iterator]());
      let remaining=limit-body.length;
      for(;;) {
        const a=iterators[0].next().value??'', b=iterators[1].next().value??'';
        const size=Buffer.byteLength(a)+(same?0:Buffer.byteLength(b));
        if(!size || size>remaining) break;
        remaining-=size;
        stops[0]+=a.length; stops[1]+=b.length; advance++;
      }
      check(advance>0);
      break;
    }
    bytes+=cost; lines+=body.length;
    stops[0]+=parts[0].length; stops[1]+=parts[1].length;
    length++;
  }
  const values=sides.map((side,i)=>side===absent?absent:{kind:'file',text:sources[i].slice(0,stops[i]),executable:side.version.executable});
  // Gaps take no text budget, but the cursor still counts their source rows.
  const gaps=plan.gaps.filter(g=>g.at<=length);
  const line=start+length+gaps.reduce((sum,g)=>sum+g.count,0);
  const next=advance ? {line,column:column+advance} : line<=total ? {line,column:0} : undefined;
  return {before:values[0],current:values[1],size:Math.max(old.size??0,now.size??0),total,next,
    oldStart,newStart,gaps,ops:ops.slice(0,advance?1:length)};
}
`;
