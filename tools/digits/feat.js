// Cuts the shapes out of the drawn pictures exactly like the app does: node feat.js <seed>
const D=require('../../app/digits.js'),fs=require('fs');const s=process.argv[2],X=fs.readFileSync(`x${s}.bin`),Y=fs.readFileSync(`y${s}.bin`);
const G=[],L=[];
for(let i=0;i<Y.length;i++){const p=X.subarray(i*3072,(i+1)*3072);const srt=[...p].sort((a,b)=>a-b),lo=srt[60],hi=srt[3060];if(hi-lo<30)continue;
 for(const q of [.35,.5,.65]){const sh=D.shapes(p,48,64,lo+(hi-lo)*q,1,8,60).sort((a,b)=>b.w*b.h-a.w*a.h)[0];if(!sh||Math.abs(sh.x+sh.w/2-24)>8)continue;
  const g=D.glyph(p,48,sh,1);let l=Y[i];const b=Buffer.alloc(320);for(let k=0;k<320;k++)b[k]=Math.round(g[k]*255);G.push(b);L.push(l);}}
fs.writeFileSync(`g${s}.bin`,Buffer.concat(G));fs.writeFileSync(`l${s}.bin`,Buffer.from(L));console.log(s,L.length);
