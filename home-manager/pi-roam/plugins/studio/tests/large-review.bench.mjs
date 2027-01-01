// sh tests/with-roam.sh node --import @earendil-works/pi-roam/v1/testing/register tests/large-review.bench.mjs
// Needs GNU time and 2 GiB free in tmpdir. TRACKED=1 also exercises a Git baseline.
import { readFileSync, mkdtempSync, openSync, closeSync, writeSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureGit } from './review.mjs';
import { execFileSync } from 'node:child_process';
import { reviewProgram } from '../plugins/changes/machine-program.ts';
import { pageLines } from '../plugins/changes/lines.ts';
const tracked = process.env.TRACKED === "1";
const folder = mkdtempSync(join(tmpdir(), 'studio-size-'));
const program = reviewProgram(2 ** 31);
function run(request) {
  const input = Buffer.from(JSON.stringify({ home: folder, request })).toString('base64');
  const data = execFileSync('time', [
    '-f', '%M', '-o', '.git/rss', process.execPath, '--input-type=commonjs', '-e', program, input,
  ], { cwd: folder, maxBuffer: 4*1024*1024, timeout: 120000 });
  return JSON.parse(data);
}
try {
  const git = fixtureGit(folder);
  git('init','-q'); git('commit','-qm','base','--allow-empty');
  const path = 'large.txt', mb = 1024*1024;
  const block = Buffer.from(('a'.repeat(63)+'\n').repeat(mb/64));
  const fd = openSync(join(folder,path),'w');
  let n=0;
  console.log("MiB scan_ms scan_KiB page_ms page_KiB");
  for(const size of tracked ? [300,500] : [300,500,1024,2048]) {
    while(n<size) { writeSync(fd,block); n++; }
    if (tracked) {
      git("add", path);
      git("commit", "-qm", "baseline");
      writeSync(fd, Buffer.from("b"), 0, 1, size*mb-64);
    }
    for(let pass=0;pass<(tracked ? 1 : 3);pass++) {
      const times=[];
      let version;
      for(const req of [{observe:true},{path,line:size*mb/64-999}]) {
        const start=performance.now();
        const res=run({kind:'latest',folder,...req});
        if(req.observe) version=res.files[0].version;
        else {
          const diff = pageLines(res.preview);
          if(!version || version.digest!==res.version.digest || diff.length!==(tracked ? 1001 : 1000)) throw Error('mismatch');
        }
        times.push(Math.round(performance.now()-start), Number(readFileSync(join(folder,'.git/rss'),'utf8')));
      }
      console.log(size,...times);
    }
  }
  closeSync(fd);
} finally { rmSync(folder,{recursive:true,force:true}); }
