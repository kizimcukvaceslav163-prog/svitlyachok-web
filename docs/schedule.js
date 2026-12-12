import {kyiv,clock} from './sources.js';
const emergency=/(?:діють|застосовано|запроваджено|введено|тривають)\s+(?:екстрені|аварійні)|графіки\s+(?:наразі\s+)?не\s+(?:діють|застосовуються)/i;
export const empty=Object.freeze(Array(48).fill(0));
export const slotKeys=['Unknown','On','Off','Possible'];
export function shift(date,n) {
  const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);
}
export function slots(feed,date,group) {return feed?.days.get(date)?.get(group) || empty;}
export function blocks(cells) {
  const result=[];
  for(let i=0;i<48;) {
    let end=i+1;while(end<48 && cells[end]===cells[i])end++;
    result.push({state:cells[i],range:clock(30*i)+'–'+clock(30*end)});i=end;
  }
  return result;
}
export function status(feed,group,at=Date.now(),issue=feed?.issue || '') {
  const now=kyiv(at), pos=Math.floor(now.minutes/30);
  const a=slots(feed,now.date,group), b=slots(feed,shift(now.date,1),group);
  const warning=issue || (emergency.test(feed?.notice || '')?'Regime':'');
  const state=warning?0:a[pos];
  const result={state,title:warning || ['NoCurrent','OnNow','OffNow','Possible'][state],
    cat:warning==='Regime'?'cry':state===1?'happy':state===2?'sleep':null,transition:null};
  const all=a.concat(b);
  if(!state)return result;
  if(state===2) {
    const history=slots(feed,shift(now.date,-1),group).concat(a);
    let start=48+pos;while(start>0 && history[start-1]===2)start--;
    if((48+pos-start)*30+now.minutes%30>180) result.cat='sad';
  }
  let i=pos+1;while(i<96 && all[i]===state)i++;
  if(i===96 || !all[i] || (state!==1 && all[i]!==1))return result;
  const date=i<48?now.date:shift(now.date,1), time=clock(i%48*30);
  // Find the physical instant for this Kyiv wall-clock slot, including DST changes.
  const boundary=Math.floor(at/1800000)*1800000;
  for(let step=1;step<=100;step++){
    const when=boundary+step*1800000, local=kyiv(when);
    if(local.date!==date || local.minutes!==i%48*30)continue;
    const left=Math.ceil((when-at)/60000);
    result.transition={when,left,time,date,state:all[i]};
    if(state===2 && all[i]===1 && left<=30)result.cat='wake';
    break;
  }
  return result;
}
