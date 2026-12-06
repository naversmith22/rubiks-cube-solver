// Rubik's Cube solver — Kociemba two-phase with multi-try phase 1 and
// inverse-cube retry, deterministic node budgets (no wall-clock decisions).
// make.fun program/v1 IO: reads /input/<id>/cube.txt (54-letter facelet
// string, Kociemba order U,R,F,D,L,B), writes /output/<id>/solution.txt
// (HTM move string), creating /output/<id>/ itself.
// Also supports: node main.ts <facelet54>  -> prints solution (local testing)
//                node main.ts --selftest   -> 10-cube local benchmark

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const CUBE_BUDGET = 1800000;
const REFINE_BUDGET = 3800000;
const REFINE_MAX = 4;
const D1_EXTRA = 4;

// ---------- cubie model ----------
const URF=0,UFL=1,ULB=2,UBR=3,DFR=4,DLF=5,DBL=6,DRB=7;
const UR=0,UF=1,UL=2,UB=3,DR=4,DF=5,DL=6,DB=7,FR=8,FL=9,BL=10,BR=11;
// move cubes for U,R,F,D,L,B (quarter turns, clockwise looking at the face)
const MOVE_CP = [
  [UBR,URF,UFL,ULB,DFR,DLF,DBL,DRB],           // U
  [DFR,UFL,ULB,URF,DRB,DLF,DBL,UBR],           // R
  [UFL,DLF,ULB,UBR,URF,DFR,DBL,DRB],           // F
  [URF,UFL,ULB,UBR,DLF,DBL,DRB,DFR],           // D
  [URF,ULB,DBL,UBR,DFR,UFL,DLF,DRB],           // L
  [URF,UFL,UBR,DRB,DFR,DLF,ULB,DBL],           // B
];
const MOVE_CO = [
  [0,0,0,0,0,0,0,0],
  [2,0,0,1,1,0,0,2],
  [1,2,0,0,2,1,0,0],
  [0,0,0,0,0,0,0,0],
  [0,1,2,0,0,2,1,0],
  [0,0,1,2,0,0,2,1],
];
const MOVE_EP = [
  [UB,UR,UF,UL,DR,DF,DL,DB,FR,FL,BL,BR],       // U
  [FR,UF,UL,UB,BR,DF,DL,DB,DR,FL,BL,UR],       // R
  [UR,FL,UL,UB,DR,FR,DL,DB,UF,DF,BL,BR],       // F
  [UR,UF,UL,UB,DF,DL,DB,DR,FR,FL,BL,BR],       // D
  [UR,UF,BL,UB,DR,DF,FL,DB,FR,UL,DL,BR],       // L
  [UR,UF,UL,BR,DR,DF,DL,BL,FR,FL,UB,DB],       // B
];
const MOVE_EO = [
  [0,0,0,0,0,0,0,0,0,0,0,0],
  [0,0,0,0,0,0,0,0,0,0,0,0],
  [0,1,0,0,0,1,0,0,1,1,0,0],
  [0,0,0,0,0,0,0,0,0,0,0,0],
  [0,0,0,0,0,0,0,0,0,0,0,0],
  [0,0,0,1,0,0,0,1,0,0,1,1],
];
// 18 moves: index = face*3 + power (0=quarter,1=half,2=three-quarter)
const FACE_NAMES = ["U","R","F","D","L","B"];
const MOVE_NAMES = [];
for (let f=0;f<6;f++) for (let p=0;p<3;p++) MOVE_NAMES.push(FACE_NAMES[f] + (p===1?"2":p===2?"'":""));

function identityCube(){
  return { cp:[0,1,2,3,4,5,6,7], co:[0,0,0,0,0,0,0,0],
           ep:[0,1,2,3,4,5,6,7,8,9,10,11], eo:[0,0,0,0,0,0,0,0,0,0,0,0] };
}
function applyMove(c, m){
  const f = (m/3)|0, p = m%3;
  let r = c;
  for (let k=0;k<=p;k++){
    const n = { cp:new Array(8), co:new Array(8), ep:new Array(12), eo:new Array(12) };
    for (let i=0;i<8;i++){ n.cp[i]=r.cp[MOVE_CP[f][i]]; n.co[i]=(r.co[MOVE_CP[f][i]]+MOVE_CO[f][i])%3; }
    for (let i=0;i<12;i++){ n.ep[i]=r.ep[MOVE_EP[f][i]]; n.eo[i]=(r.eo[MOVE_EP[f][i]]+MOVE_EO[f][i])&1; }
    r = n;
  }
  return r;
}
function invertCube(c){
  const n = identityCube();
  for (let i=0;i<8;i++){ n.cp[c.cp[i]]=i; n.co[c.cp[i]]=(3-c.co[i])%3; }
  for (let i=0;i<12;i++){ n.ep[c.ep[i]]=i; n.eo[c.ep[i]]=c.eo[i]; }
  return n;
}
function isSolved(c){
  for (let i=0;i<8;i++) if (c.cp[i]!==i||c.co[i]!==0) return false;
  for (let i=0;i<12;i++) if (c.ep[i]!==i||c.eo[i]!==0) return false;
  return true;
}

// ---------- facelet parsing (Kociemba order U,R,F,D,L,B) ----------
const CORNER_FACELETS = [
  [8,9,20],[6,18,38],[0,36,47],[2,45,11],[29,26,15],[27,44,24],[33,53,42],[35,17,51],
];
const CORNER_COLORS = [
  ["U","R","F"],["U","F","L"],["U","L","B"],["U","B","R"],
  ["D","F","R"],["D","L","F"],["D","B","L"],["D","R","B"],
];
const EDGE_FACELETS = [
  [5,10],[7,19],[3,37],[1,46],[32,16],[28,25],[30,43],[34,52],[23,12],[21,41],[50,39],[48,14],
];
const EDGE_COLORS = [
  ["U","R"],["U","F"],["U","L"],["U","B"],["D","R"],["D","F"],["D","L"],["D","B"],
  ["F","R"],["F","L"],["B","L"],["B","R"],
];
function faceletToCubie(s){
  const c = identityCube();
  const col = (i)=>s[i];
  for (let i=0;i<8;i++){
    const f = CORNER_FACELETS[i];
    const cols = [col(f[0]),col(f[1]),col(f[2])];
    // orientation: position of U/D color
    let ori = 0;
    for (let k=0;k<3;k++) if (cols[k]==="U"||cols[k]==="D") ori = k;
    const c1 = cols[(ori+1)%3], c2 = cols[(ori+2)%3];
    let found = -1;
    for (let j=0;j<8;j++){
      if (CORNER_COLORS[j][1]===c1 && CORNER_COLORS[j][2]===c2){ found=j; break; }
    }
    if (found<0) throw new Error("bad corner at "+i);
    c.cp[i]=found; c.co[i]=ori;
  }
  for (let i=0;i<12;i++){
    const f = EDGE_FACELETS[i];
    const cols = [col(f[0]),col(f[1])];
    let found=-1, ori=0;
    for (let j=0;j<12;j++){
      if (EDGE_COLORS[j][0]===cols[0]&&EDGE_COLORS[j][1]===cols[1]){ found=j; ori=0; break; }
      if (EDGE_COLORS[j][0]===cols[1]&&EDGE_COLORS[j][1]===cols[0]){ found=j; ori=1; break; }
    }
    if (found<0) throw new Error("bad edge at "+i);
    c.ep[i]=found; c.eo[i]=ori;
  }
  return c;
}

// ---------- coordinates ----------
function twistCoord(c){ let x=0; for (let i=0;i<7;i++) x=x*3+c.co[i]; return x; }
function flipCoord(c){ let x=0; for (let i=0;i<11;i++) x=x*2+c.eo[i]; return x; }
const Cnk = [];
for (let n=0;n<13;n++){ Cnk.push(new Array(13).fill(0)); Cnk[n][0]=1; for (let k=1;k<=n;k++) Cnk[n][k]=Cnk[n-1][k-1]+Cnk[n-1][k]; }
function sliceCoord(c){ // positions of slice edges (cubies 8..11), colex rank, home=494
  let x=0, k=0;
  for (let i=0;i<12;i++){
    if (c.ep[i]>=8){ x += Cnk[i][k+1]; k++; }
  }
  return x;
}
function permCoord(arr, n){ // Lehmer code of first n entries (values must be a perm of 0..n-1)
  let x=0;
  for (let i=0;i<n;i++){
    let cnt=0;
    for (let j=i+1;j<n;j++) if (arr[j]<arr[i]) cnt++;
    x = x*(n-i)+cnt;
  }
  return x;
}
function cornerPermCoord(c){ return permCoord(c.cp,8); }
function udEdgePermCoord(c){ return permCoord(c.ep.slice(0,8),8); }
function slicePermCoord(c){ const a=[]; for (let i=8;i<12;i++) a.push(c.ep[i]-8); return permCoord(a,4); }

// representative cubes for coordinate move tables
function cubeFromTwist(x){ const c=identityCube(); let s=0; for (let i=6;i>=0;i--){ c.co[i]=x%3; s+=c.co[i]; x=(x/3)|0; } c.co[7]=(3-(s%3))%3; return c; }
function cubeFromFlip(x){ const c=identityCube(); let s=0; for (let i=10;i>=0;i--){ c.eo[i]=x&1; s+=c.eo[i]; x>>=1; } c.eo[11]=s&1; return c; }
function cubeFromSlice(x){ const c=identityCube(); const pos=[]; let k=4;
  for (let i=11;i>=0;i--){ if (x>=Cnk[i][k]){ x-=Cnk[i][k]; pos.push(i); k--; } }
  // pos = positions (desc) holding slice edges; assign cubies 8..11 in order
  const sliceCubies=[8,9,10,11]; const rest=[0,1,2,3,4,5,6,7];
  const posSet=new Set(pos); let si=0, ri=0;
  for (let i=0;i<12;i++) c.ep[i]= posSet.has(i)? sliceCubies[si++] : rest[ri++];
  return c;
}
function permFromCoord(x,n){ const a=[]; const used=new Array(n).fill(false);
  for (let i=0;i<n;i++){ const f=FACT[n-1-i]; let idx=(x/f)|0; x%=f; let cnt=-1;
    for (let j=0;j<n;j++){ if(!used[j]){ cnt++; if(cnt===idx){ a.push(j); used[j]=true; break; } } } }
  return a;
}
const FACT=[1,1,2,6,24,120,720,5040,40320];
function cubeFromCornerPerm(x){ const c=identityCube(); c.cp=permFromCoord(x,8); return c; }
function cubeFromUDEdgePerm(x){ const c=identityCube(); const p=permFromCoord(x,8); for(let i=0;i<8;i++) c.ep[i]=p[i]; return c; }
function cubeFromSlicePerm(x){ const c=identityCube(); const p=permFromCoord(x,4); for(let i=0;i<4;i++) c.ep[8+i]=p[i]+8; return c; }

// ---------- tables ----------
let twistMove, flipMove, sliceMove, cpMove, epMove, spMove;
let pruneTwistSlice, pruneFlipSlice, pruneCPSP, pruneEPSP;
const PHASE2_MOVES=[0,1,2, 9,10,11, 4,7,13,16]; // U,U2,U',D,D2,D',R2,F2,L2,B2

function buildMoveTable(size, fromCoord, toCoord, moves){
  const t=new Int32Array(size*moves.length);
  for (let x=0;x<size;x++){
    const c=fromCoord(x);
    for (let mi=0;mi<moves.length;mi++) t[x*moves.length+mi]=toCoord(applyMove(c,moves[mi]));
  }
  return t;
}
function buildPrune(sizeA, moveA, nA, sizeB, moveB, nB, moves, goalA, goalB){
  const size=sizeA*sizeB;
  const t=new Uint8Array(size).fill(255);
  const q=new Int32Array(size); let qh=0, qt=0;
  const start=goalA*sizeB+goalB; t[start]=0; q[qt++]=start;
  while (qh<qt){
    const cur=q[qh++]; const a=(cur/sizeB)|0, b=cur%sizeB; const d=t[cur]+1;
    for (let mi=0;mi<moves.length;mi++){
      const na=moveA[a*nA+mi], nb=moveB[b*nB+mi];
      const idx=na*sizeB+nb;
      if (t[idx]===255){ t[idx]=d; q[qt++]=idx; }
    }
  }
  return t;
}
function initTables(){
  const ALL=[]; for(let m=0;m<18;m++) ALL.push(m);
  twistMove=buildMoveTable(2187, cubeFromTwist, twistCoord, ALL);
  flipMove=buildMoveTable(2048, cubeFromFlip, flipCoord, ALL);
  sliceMove=buildMoveTable(495, cubeFromSlice, sliceCoord, ALL);
  cpMove=buildMoveTable(40320, cubeFromCornerPerm, cornerPermCoord, PHASE2_MOVES);
  epMove=buildMoveTable(40320, cubeFromUDEdgePerm, udEdgePermCoord, PHASE2_MOVES);
  spMove=buildMoveTable(24, cubeFromSlicePerm, slicePermCoord, PHASE2_MOVES);
  const sliceHome=sliceCoord(identityCube());
  pruneTwistSlice=buildPrune(2187,twistMove,18,495,sliceMove,18,ALL,0,sliceHome);
  pruneFlipSlice=buildPrune(2048,flipMove,18,495,sliceMove,18,ALL,0,sliceHome);
  pruneCPSP=buildPrune(40320,cpMove,10,24,spMove,10,PHASE2_MOVES,0,0);
  pruneEPSP=buildPrune(40320,epMove,10,24,spMove,10,PHASE2_MOVES,0,0);
}

// ---------- search ----------
let nodes=0, nodeBudget=0;
// scratch candidate buffers per depth (avoid allocation in hot loops)
const SC_H=[], SC_M=[], SC_A=[], SC_B=[], SC_C=[];
for (let d=0;d<24;d++){ SC_H.push(new Int32Array(18)); SC_M.push(new Int32Array(18)); SC_A.push(new Int32Array(18)); SC_B.push(new Int32Array(18)); SC_C.push(new Int32Array(18)); }
// Phase-2 transposition table: open-addressing hash on typed arrays.
// Key (cp,ep,sp,prevFace) -> largest remaining depth proven unsolvable.
const TT_SIZE=1<<21, TT_MASK=TT_SIZE-1;
const ttKeys=new Float64Array(TT_SIZE).fill(-1);
const ttVals=new Int8Array(TT_SIZE);
function ttIndex(key){
  return (Math.imul(key|0,2654435761) ^ Math.imul((key/4294967296)|0,40503))>>>0 & TT_MASK;
}
function ttGet(key){
  let i=ttIndex(key);
  while (true){ const k=ttKeys[i]; if (k===-1) return -1; if (k===key) return ttVals[i]; i=(i+1)&TT_MASK; }
}
function ttSet(key,val){
  let i=ttIndex(key);
  while (true){ const k=ttKeys[i]; if (k===-1||k===key){ ttKeys[i]=key; if (val>ttVals[i]) ttVals[i]=val; return; } i=(i+1)&TT_MASK; }
}
function ttReset(){ ttKeys.fill(-1); ttVals.fill(0); }
// Bounded DFS: find any phase-2 solution of length <= depth.
function phase2Search(cp,ep,sp,depth,path,prevFace){
  if (cp===0&&ep===0&&sp===0) return true;
  if (depth===0) return false;
  if (nodes++>nodeBudget) return false;
  if (Math.max(pruneCPSP[cp*24+sp], pruneEPSP[ep*24+sp])>depth) return false;
  const key=((cp*40320+ep)*24+sp)*7+(prevFace+1);
  if (ttGet(key)>=depth) return false;
  const hs=SC_H[depth], ms=SC_M[depth], as=SC_A[depth], bs=SC_B[depth], cs=SC_C[depth];
  let n=0;
  for (let mi=0;mi<10;mi++){
    const m=PHASE2_MOVES[mi]; const f=(m/3)|0;
    if (f===prevFace) continue;
    if (prevFace>=0 && f%3===prevFace%3 && f<prevFace) continue;
    const ncp=cpMove[cp*10+mi], nep=epMove[ep*10+mi], nsp=spMove[sp*10+mi];
    const h=Math.max(pruneCPSP[ncp*24+nsp], pruneEPSP[nep*24+nsp]);
    if (h<=depth-1){ hs[n]=h; ms[n]=mi; as[n]=ncp; bs[n]=nep; cs[n]=nsp; n++; }
  }
  for (let i=1;i<n;i++){ const h=hs[i],m=ms[i],a=as[i],b=bs[i],c=cs[i]; let j=i-1;
    while (j>=0&&hs[j]>h){ hs[j+1]=hs[j]; ms[j+1]=ms[j]; as[j+1]=as[j]; bs[j+1]=bs[j]; cs[j+1]=cs[j]; j--; }
    hs[j+1]=h; ms[j+1]=m; as[j+1]=a; bs[j+1]=b; cs[j+1]=c; }
  for (let i=0;i<n;i++){
    path.push(PHASE2_MOVES[ms[i]]);
    if (phase2Search(as[i],bs[i],cs[i],depth-1,path,(PHASE2_MOVES[ms[i]]/3)|0)) return true;
    path.pop();
    if (nodes>nodeBudget) return false;
  }
  ttSet(key,depth);
  return false;
}
function solvePhase2Coords(cp,ep,sp, maxDepth){
  const lb=Math.max(pruneCPSP[cp*24+sp], pruneEPSP[ep*24+sp]);
  if (lb>maxDepth) return null;
  const path=[];
  return phase2Search(cp,ep,sp,maxDepth,path,-1)? path : null;
}
let SLICE_HOME=0;
const SCRATCH={cp:new Int32Array(8),co:new Int32Array(8),ep:new Int32Array(12),eo:new Int32Array(12)};
const AM_TCP=new Int32Array(8), AM_TCO=new Int32Array(8), AM_TEP=new Int32Array(12), AM_TEO=new Int32Array(12);
function applyMoveInPlace(c,m){
  const f=(m/3)|0, p=m%3;
  for (let k=0;k<=p;k++){
    AM_TCP.set(c.cp); AM_TCO.set(c.co); AM_TEP.set(c.ep); AM_TEO.set(c.eo);
    for (let i=0;i<8;i++){ c.cp[i]=AM_TCP[MOVE_CP[f][i]]; c.co[i]=(AM_TCO[MOVE_CP[f][i]]+MOVE_CO[f][i])%3; }
    for (let i=0;i<12;i++){ c.ep[i]=AM_TEP[MOVE_EP[f][i]]; c.eo[i]=(AM_TEO[MOVE_EP[f][i]]+MOVE_EO[f][i])&1; }
  }
}
// Phase-2 search over collected endpoints, best total lower bound first.
// Updates ctx.limit/ctx.best when a shorter solution is found.
function processEndpoints(ctx){
  const eps=ctx.endpoints;
  if (!eps.length) return;
  eps.sort((a,b)=>a[0]-b[0]);
  for (const [totLB,u,p1,cp,ep,sp] of eps){
    if (totLB>=ctx.limit) break;
    let cap=ctx.limit-u-1;
    let p2=solvePhase2Coords(cp,ep,sp,cap);
    while (p2){
      const total=p1.concat(p2);
      if (total.length<ctx.limit){ ctx.limit=total.length; ctx.best=total; }
      cap=p2.length-1;
      if (u+cap<totLB || nodes>nodeBudget) break;
      p2=solvePhase2Coords(cp,ep,sp,cap);
    }
    if (nodes>nodeBudget) break;
  }
  ctx.endpoints=[];
}
// Single phase-1 traversal collecting G1 endpoints at any depth up to
// ctx.dmax. Collection stops at ctx.collectBudget so phase 2 always keeps
// a reserve; batches are phase-2 searched inline so the limit tightens
// during collection. Returns true to stop.
function collectEndpoints(tw,fl,sl,u,prevFace,path,ctx){
  if (nodes++>ctx.collectBudget) return true;
  if (tw===0&&fl===0&&sl===SLICE_HOME){
    nodes+=50;
    ctx.leaves++;
    SCRATCH.cp.set(ctx.root.cp); SCRATCH.co.set(ctx.root.co);
    SCRATCH.ep.set(ctx.root.ep); SCRATCH.eo.set(ctx.root.eo);
    for (const m of path) applyMoveInPlace(SCRATCH,m);
    const sp=slicePermCoord(SCRATCH);
    const cp=cornerPermCoord(SCRATCH), ep=udEdgePermCoord(SCRATCH);
    const lb2=Math.max(pruneCPSP[cp*24+sp], pruneEPSP[ep*24+sp]);
    if (u+lb2<ctx.limit) ctx.endpoints.push([u+lb2,u,path.slice(),cp,ep,sp]);
    if (ctx.endpoints.length>=600) processEndpoints(ctx);
    return ctx.leaves>=8000;
  }
  const h1=Math.max(pruneTwistSlice[tw*495+sl], pruneFlipSlice[fl*495+sl]);
  if (u+h1>ctx.dmax || u+h1>=ctx.limit) return false;
  const hs=SC_H[u], ms=SC_M[u], as=SC_A[u], bs=SC_B[u], cs=SC_C[u];
  let n=0;
  for (let m=0;m<18;m++){
    const f=(m/3)|0;
    if (f===prevFace) continue;
    if (prevFace>=0 && f%3===prevFace%3 && f<prevFace) continue;
    const ntw=twistMove[tw*18+m], nfl=flipMove[fl*18+m], nsl=sliceMove[sl*18+m];
    const hh=Math.max(pruneTwistSlice[ntw*495+nsl], pruneFlipSlice[nfl*495+nsl]);
    if (u+1+hh<=ctx.dmax && u+1+hh<ctx.limit){ hs[n]=hh; ms[n]=m; as[n]=ntw; bs[n]=nfl; cs[n]=nsl; n++; }
  }
  for (let i=1;i<n;i++){ const h=hs[i],m=ms[i],a=as[i],b=bs[i],c=cs[i]; let j=i-1;
    while (j>=0&&hs[j]>h){ hs[j+1]=hs[j]; ms[j+1]=ms[j]; as[j+1]=as[j]; bs[j+1]=bs[j]; cs[j+1]=cs[j]; j--; }
    hs[j+1]=h; ms[j+1]=m; as[j+1]=a; bs[j+1]=b; cs[j+1]=c; }
  for (let i=0;i<n;i++){
    path.push(ms[i]);
    if (collectEndpoints(as[i],bs[i],cs[i],u+1,(ms[i]/3)|0,path,ctx)) { path.pop(); return true; }
    path.pop();
    if (nodes>ctx.collectBudget) return true;
  }
  return false;
}
// Find a solution shorter than capLen (default: any, max total 22).
// Collection rounds widen the phase-1 bound while the limit tightens.
function solveCube(cube, budget, capLen){
  nodes=0; nodeBudget=budget;
  ttReset();
  const ctx={root:cube, limit: capLen===undefined? 22 : capLen, best:null,
             endpoints:[], leaves:0, dmax:0, collectBudget:0};
  const tw=twistCoord(cube), fl=flipCoord(cube), sl=sliceCoord(cube);
  const lb1=Math.max(pruneTwistSlice[tw*495+sl], pruneFlipSlice[fl*495+sl]);
  const rounds=[[4,0.3],[6,0.6],[8,0.85]];
  for (const [extra,frac] of rounds){
    ctx.dmax=Math.min(lb1+extra, ctx.limit-1);
    ctx.collectBudget=Math.floor(budget*frac);
    ctx.endpoints=[]; ctx.leaves=0;
    collectEndpoints(tw,fl,sl,0,-1,[],ctx);
    processEndpoints(ctx);
    if (ctx.best && ctx.limit<=lb1+5) break;
    if (nodes>budget*0.9) break;
  }
  return ctx.best;
}
function invertMoves(moves){
  const inv=[];
  for (let i=moves.length-1;i>=0;i--){
    const m=moves[i], f=(m/3)|0, p=m%3;
    inv.push(f*3 + (p===0?2:p===2?0:1));
  }
  return inv;
}
// ---------- whole-cube rotations (axis variants) ----------
// Rotating the cube changes which axis is the two-phase UD axis, giving
// different G1 subgroups and often shorter solutions. Facelet geometry:
// index -> [face, x, y, z] in the Kociemba facelet layout.
const FACELET_GEO=[];
function addFaceGeo(normal, coords){ for (const c of coords) FACELET_GEO.push([normal,...c]); }
addFaceGeo('U', [[-1,1,-1],[0,1,-1],[1,1,-1],[-1,1,0],[0,1,0],[1,1,0],[-1,1,1],[0,1,1],[1,1,1]]);
addFaceGeo('R', [[1,1,1],[1,1,0],[1,1,-1],[1,0,1],[1,0,0],[1,0,-1],[1,-1,1],[1,-1,0],[1,-1,-1]]);
addFaceGeo('F', [[-1,1,1],[0,1,1],[1,1,1],[-1,0,1],[0,0,1],[1,0,1],[-1,-1,1],[0,-1,1],[1,-1,1]]);
addFaceGeo('D', [[-1,-1,1],[0,-1,1],[1,-1,1],[-1,-1,0],[0,-1,0],[1,-1,0],[-1,-1,-1],[0,-1,-1],[1,-1,-1]]);
addFaceGeo('L', [[-1,1,-1],[-1,1,0],[-1,1,1],[-1,0,-1],[-1,0,0],[-1,0,1],[-1,-1,-1],[-1,-1,0],[-1,-1,1]]);
addFaceGeo('B', [[1,1,-1],[0,1,-1],[-1,1,-1],[1,0,-1],[0,0,-1],[-1,0,-1],[1,-1,-1],[0,-1,-1],[-1,-1,-1]]);
const FACE_NORMALS={'U':[0,1,0],'R':[1,0,0],'F':[0,0,1],'D':[0,-1,0],'L':[-1,0,0],'B':[0,0,-1]};
function faceOfNormal(n){ for (const f in FACE_NORMALS){ const m=FACE_NORMALS[f]; if (m[0]===n[0]&&m[1]===n[1]&&m[2]===n[2]) return f; } }
function makeRotation(fn){
  const perm=new Array(54); const sigma={};
  for (let i=0;i<54;i++){
    const g=FACELET_GEO[i]; const r=fn(g[1],g[2],g[3]);
    const nf=faceOfNormal(fn(...FACE_NORMALS[g[0]]));
    sigma[g[0]]=nf;
    for (let j=0;j<54;j++){ const h=FACELET_GEO[j]; if (h[0]===nf&&h[1]===r[0]&&h[2]===r[1]&&h[3]===r[2]){ perm[j]=i; break; } }
  }
  // face index map for solution moves: sigma^-1
  const faceMap=FACE_NAMES.map(f=>FACE_NAMES.indexOf(Object.keys(sigma).find(k=>sigma[k]===f)));
  return {perm, sigma, faceMap};
}
const ROTATIONS=[
  makeRotation((x,y,z)=>[x,-z,y]),  // UD axis -> FB axis
  makeRotation((x,y,z)=>[-y,x,z]),  // UD axis -> RL axis
  makeRotation((x,y,z)=>[z,y,-x]),  // UD axis kept, search order rotated
];
function rotateFaceletString(s, rot){
  // rotate facelets, then rename colours by sigma so centres match the fixed scheme
  let out='';
  for (let j=0;j<54;j++) out+=rot.sigma[s[rot.perm[j]]];
  return out;
}
function mapRotatedMoves(moves, rot){
  return moves.map(m=>rot.faceMap[(m/3)|0]*3 + (m%3));
}

function solveFacelet(s, budgetPerCube, incumbentLen){
  const cube=faceletToCubie(s);
  if (isSolved(cube)) return [];
  let best=null;
  let cap = incumbentLen===undefined? 22 : incumbentLen;
  const consider=(cand)=>{ if (cand && cand.length<cap){ best=cand; cap=cand.length; } };
  const refine = incumbentLen!==undefined;
  const tries=[
    {cube, share: refine?0.20:0.30, map:(m)=>m},
    {cube:invertCube(cube), share: refine?0.16:0.24, map:invertMoves},
  ];
  const rots = refine? ROTATIONS : ROTATIONS.slice(0,2);
  for (const rot of rots){
    const rc=faceletToCubie(rotateFaceletString(s,rot));
    tries.push({cube:rc, share: refine?0.13:0.16, map:(m)=>mapRotatedMoves(m,rot)});
    tries.push({cube:invertCube(rc), share: refine?0.10:0.07, map:(m)=>mapRotatedMoves(invertMoves(m),rot)});
  }
  let tried=0;
  for (const t of tries){
    if (cap<=15) break;
    if (cap<=16 && tried>=4) break;
    if (cap<=17 && tried>=6) break;
    const cand=solveCube(t.cube, Math.floor(budgetPerCube*t.share), cap);
    if (cand) consider(t.map(cand));
    tried++;
  }
  if (!best && incumbentLen===undefined){
    best=solveCube(cube, budgetPerCube*4, 22);
  }
  if (!best && incumbentLen===undefined) throw new Error("no solution found within budget");
  if (best){
    let c=cube; for (const m of best) c=applyMove(c,m);
    if (!isSolved(c)) throw new Error("internal: solution does not solve");
  }
  return best;
}

// ---------- main ----------
function extractFacelets(text){
  const out=[]; const re=/[URFDLB]{54}/g; let m;
  while ((m=re.exec(text))!==null) out.push(m[0]);
  return out;
}
function main(){
  initTables();
  SLICE_HOME=sliceCoord(identityCube());
  const arg=process.argv[2];
  if (arg && /^[URFDLB]{54}$/.test(arg)){
    const sol=solveFacelet(arg, CUBE_BUDGET);
    console.log(sol.map(m=>MOVE_NAMES[m]).join(" "));
    console.error("moves="+sol.length);
    return;
  }
  if (arg==="--selftest"){ selftest(); return; }
  const inDir=process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outDir=process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const ids=readdirSync(inDir).sort();
  const entries=[];
  for (const id of ids){
    const text=readFileSync(join(inDir,id,"cube.txt"),"utf8");
    const cubes=extractFacelets(text);
    if (cubes.length!==1) throw new Error(id+"/cube.txt: expected one 54-letter facelet string, found "+cubes.length);
    const sol=solveFacelet(cubes[0],CUBE_BUDGET);
    entries.push({id, facelet:cubes[0], sol});
    mkdirSync(join(outDir,id),{recursive:true});
    writeFileSync(join(outDir,id,"solution.txt"), sol.map(m=>MOVE_NAMES[m]).join(" ")+"\n");
  }
  // refinement pass: spend a second, larger node budget on the longest
  // solutions first (deterministic order), keeping any shorter result.
  const order=entries.slice().sort((a,b)=> b.sol.length-a.sol.length || (a.id<b.id?-1:1));
  let refined=0;
  for (const e of order){
    if (refined>=REFINE_MAX) break;
    if (e.sol.length<=15) continue;
    refined++;
    const better=solveFacelet(e.facelet, REFINE_BUDGET, e.sol.length);
    if (better && better.length<e.sol.length){
      e.sol=better;
      writeFileSync(join(outDir,e.id,"solution.txt"), better.map(m=>MOVE_NAMES[m]).join(" ")+"\n");
    }
  }
}
function selftest(){
  // deterministic scramble generator: 16-18 HTM moves, no cancelling neighbours
  let seed=123456789;
  const rnd=()=>{ seed=(seed*1103515245+12345)&0x7fffffff; return seed/0x7fffffff; };
  const faceletOf=(c)=>{
    // build facelet string from cubie cube
    const s=new Array(54);
    const centers={4:"U",13:"R",22:"F",31:"D",40:"L",49:"B"};
    for (let i=0;i<54;i++) s[i]=centers[i]||"?";
    for (let i=0;i<8;i++){
      const cub=c.cp[i], ori=c.co[i];
      for (let k=0;k<3;k++) s[CORNER_FACELETS[i][(ori+k)%3]]=CORNER_COLORS[cub][k];
    }
    for (let i=0;i<12;i++){
      const cub=c.ep[i], ori=c.eo[i];
      s[EDGE_FACELETS[i][ori]]=EDGE_COLORS[cub][0];
      s[EDGE_FACELETS[i][1-ori]]=EDGE_COLORS[cub][1];
    }
    return s.join("");
  };
  let sumOverPar=0;
  const N=10;
  for (let t=0;t<N;t++){
    const len=16+((rnd()*3)|0);
    let c=identityCube(); const scr=[]; let pf=-1;
    for (let i=0;i<len;i++){
      let m; do { m=(rnd()*18)|0; } while (((m/3)|0)===pf);
      pf=(m/3)|0; scr.push(m); c=applyMove(c,m);
    }
    const fs=faceletOf(c);
    const sol=solveFacelet(fs,CUBE_BUDGET);
    const par=len-2;
    sumOverPar+=sol.length-par;
    console.log("cube "+t+": scramble="+len+" sol="+sol.length+" par="+par+" over="+(sol.length-par));
  }
  console.log("avgOverPar="+(sumOverPar/N));
}
main();
