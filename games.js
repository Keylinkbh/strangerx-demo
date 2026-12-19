'use strict';
const KINDS=new Set(['tic-tac-toe','connect-four','rock-paper-scissors']);
const OPTIONS=['rock','paper','scissors'];
function init(g,kind,x){
 Object.assign(g,{kind,x,turn:x,cells:Array(kind==='connect-four'?42:kind==='tic-tac-toe'?9:0).fill(''),done:false,status:kind==='rock-paper-scissors'?'Choose your move':'X turn',choices:{},round:((g.round||0)+1)});
}
function symbol(g,id){return g.x===id?'X':'O';}
function move(g,user,peer,b){
 if(g.done)return false;
 if(g.kind==='rock-paper-scissors'){
  if(!OPTIONS.includes(b.choice)||g.choices[user])return false;
  g.choices[user]=b.choice;
  if(g.choices[peer]){
   const x=g.choices[g.x],o=g.choices[g.x===user?peer:user];
   g.done=true;g.status=x===o?'Draw':({'rock':'scissors','paper':'rock','scissors':'paper'}[x]===o?'X wins':'O wins');
  }
  return true;
 }
 if(g.turn!==user||!Number.isInteger(b.cell))return false;
 let i=b.cell;
 if(g.kind==='connect-four'){
  if(i<0||i>=7)return false;
  while(i+7<42&&!g.cells[i+7])i+=7;
 }
 if(i<0||i>=g.cells.length||g.cells[i])return false;
 const mark=symbol(g,user);g.cells[i]=mark;
 let win=false;
 if(g.kind==='tic-tac-toe')win=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]].some(a=>a.every(j=>g.cells[j]===mark));
 else {
  const row=Math.floor(i/7),col=i%7;
  for(const [dr,dc] of [[1,0],[0,1],[1,1],[1,-1]]){let count=1;for(const sign of [-1,1])for(let k=1;k<4;k++){const r=row+dr*k*sign,c=col+dc*k*sign;if(r<0||r>=6||c<0||c>=7||g.cells[r*7+c]!==mark)break;count++;}if(count>=4)win=true;}
 }
 g.done=win||g.cells.every(Boolean);g.turn=peer;g.status=win?mark+' wins':g.done?'Draw':symbol(g,peer)+' turn';return true;
}
function snapshot(g,u,p){if(!g)return null;return {kind:g.kind,cells:g.cells,status:g.status,done:g.done,round:g.round,canPlay:!g.done&&(g.kind==='rock-paper-scissors'?!g.choices[u]:g.turn===u),choice:g.choices?.[u]||null,peerChoice:g.done?g.choices?.[p]||null:null};}
module.exports={KINDS,init,move,snapshot};
