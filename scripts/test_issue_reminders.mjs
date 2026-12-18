import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {onRequestPost} from '../functions/issue-reminders.js';

test('只给订阅人发送已经上线的新一期，不重复下发', async t => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('issue-reminders.sql',import.meta.url),'utf8'));
  const versions={qs:{latest:[2026,1]},hqwg:{latest:[2026,2]},djyj:{latest:[2026,3]}};
  for (const info of Object.values(versions)) info.updatedAt='2026-12-15T17:32:00.000Z';
  const paper={months:{'2026-12':[{date:'2026-12-18'}]},updatedAt:'2026-12-18T02:00:00Z'};
  const env = {
    ISSUE_ENABLED:'true',ISSUE_DISPATCH_KEY:'test',ISSUE_TEMPLATE:'sample',
    ISSUE_FIELDS:'{"thing4":"magazine","thing1":"issue","date2":"time"}',WX_APP_ID:'test',WX_APP_SECRET:'mock',
    ASSETS:{fetch:url=>Response.json(url.pathname.includes('studytimes') ? paper : versions)},
    REMINDERS:{prepare(sql){return {all:()=>({results:db.prepare(sql).all()}),bind(...args){const stmt=db.prepare(sql);return {
      run:()=>({meta:stmt.run(...args)}),all:()=>({results:stmt.all(...args)})
    };}};}}
  };
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;db.close();});
  const out=[];
  let errorCode=0;
  globalThis.fetch=async (url,opts)=>{
    if(url.includes('jscode2session')) return Response.json({openid:'user'});
    if(url.includes('stable_token')) return Response.json({access_token:'token'});
    out.push(JSON.parse(opts.body));
    if (errorCode===null) throw new Error('timeout');
    return Response.json({errcode:errorCode});
  };
  const latest={qs:202601,hqwg:202602,djyj:202603,studytimes:20261218};
  const call=(action,auth='test',mag='qs')=>onRequestPost({env,request:new Request('https://example.org/issue-reminders',{
    method:'POST',headers:{Authorization:'Bearer '+auth},
    body:JSON.stringify({action,template:'sample',code:'login',mag,latest})
  })});
  env.ISSUE_ENABLED='false';
  assert.equal((await call('subscribe')).status,503);
  env.ISSUE_ENABLED='true';
  assert.equal((await call('dispatch','bad')).status,403);
  assert.deepEqual(await (await call('subscribe')).json(),{pending:['qs'],processing:[]});
  assert.deepEqual(await (await call('cancel')).json(),{pending:[],processing:[]});
  await call('subscribe');await call('subscribe');
  await call('dispatch');
  assert.equal(out.length,0);
  latest.qs++;
  assert.equal((await call('dispatch')).status,409);
  versions.qs.latest[1]++;
  await Promise.all([call('dispatch'),call('dispatch')]);
  assert.equal(out.length,1);
  assert.equal(out[0].page,'pages/catalog/catalog?mag=qs&edition=202602');
  assert.deepEqual(out[0].data,{thing4:{value:'《求是》'},thing1:{value:'2026年第2期已更新'},date2:{value:'2026-12-16 01:32'}});
  assert.deepEqual(await (await call('status')).json(),{pending:[],processing:[]});
  await call('subscribe');
  versions.qs.latest[1]++;latest.qs++;
  errorCode=40037;
  assert.equal((await call('dispatch')).status,502);
  assert.deepEqual(await (await call('status')).json(),{pending:['qs'],processing:[]});
  errorCode=43101;
  assert.deepEqual(await (await call('dispatch')).json(),{sent:0,expired:1});
  await call('subscribe');
  versions.qs.latest[1]++;latest.qs++;
  errorCode=null;
  assert.equal((await call('dispatch')).status,502);
  assert.deepEqual(await (await call('cancel')).json(),{pending:['qs'],processing:['qs']});
  await call('dispatch');
  assert.equal(out.length,4);
  env.ISSUE_ENABLED='false';
  env.ISSUE_SELFTEST='true';
  const self=()=>onRequestPost({env,request:new Request('https://example.org/issue-reminders',{method:'POST',
    body:JSON.stringify({action:'selftest',mag:'qs',code:'test',template:'sample',version:'trial',touser:'someone-else'})})});
  errorCode=0;
  assert.deepEqual(await (await self()).json(),{sent:true});
  assert.equal(out.at(-1).touser,'user');
  assert.equal(out.at(-1).miniprogram_state,'trial');
  assert.match(out.at(-1).data.thing1.value,/测试/);
  errorCode=43101;
  assert.deepEqual(await (await self()).json(),{step:'发送',code:43101});
  env.ISSUE_ENABLED='true';
  assert.deepEqual(await (await call('capabilities')).json(),{template:'sample'});
  errorCode=0;
  await call('subscribe','test','studytimes');
  assert.deepEqual((await (await call('status')).json()).pending,['qs','studytimes']);
  assert.equal((await (await call('dispatch')).json()).sent,0);
  paper.months['2027-01']=[{date:'2027-01-01'}];
  assert.equal((await call('dispatch')).status,409);
  latest.studytimes=20270101;
  assert.equal((await (await call('dispatch')).json()).sent,1);
  assert.equal(out.at(-1).page,'pages/catalog/catalog?mag=studytimes&edition=20270101');
  assert.equal(out.at(-1).data.thing1.value,'2027年01月01日已更新');
  assert.equal((await (await call('dispatch')).json()).sent,0);
  env.ISSUE_FIELDS='{"thing1":"magazine","date2":"issue"}';
  assert.equal((await call('dispatch')).status,503);
});
