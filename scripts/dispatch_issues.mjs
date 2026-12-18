import {readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
const key = process.env.ISSUE_DISPATCH_KEY;
if (!key) throw new Error('Missing ISSUE_DISPATCH_KEY');
const versions = JSON.parse(readFileSync('data/reader/versions.json'));
const latest = Object.fromEntries(Object.entries(versions).map(([mag,{latest:[y,i]}])=>[mag,100*y+i]));
const paper=JSON.parse(readFileSync('data/studytimes/catalog.json'));
const month=Object.keys(paper.months).sort().pop();
latest.studytimes=Number(paper.months[month][0].date.replace(/-/g,''));
for (let attempt=0; attempt<60; attempt++) {
  const response=await fetch('https://paper.zhouhao.cn/issue-reminders',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(90000),
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({action:'dispatch',latest})
  });
  if (response.status===409 && attempt<20) { await wait(15000); continue; }
  if (!response.ok) throw new Error('Reminder dispatch HTTP '+response.status);
  const {sent,expired}=await response.json();
  if (!Number.isInteger(sent) || !Number.isInteger(expired)) throw new Error('Invalid response');
  console.log({sent,expired});
  if (sent+expired<10) break;
  if (attempt===59) throw new Error('Batch limit reached. Pending reminders kept for next run.');
}
