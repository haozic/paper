import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {onRequestPost} from '../functions/issue-reminders.js';

test('只给订阅人发送已经上线的新一期，不重复下发', async t => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('issue-reminders.sql',import.meta.url),'utf8'));
  const versions={qs:{latest:[2026,1]},hqwg:{latest:[2026,2]},djyj:{latest:[2026,3]}};
  const env = {
    ISSUE_ENABLED:'true',ISSUE_DISPATCH_KEY:'test',ISSUE_TEMPLATE:'sample',
    ISSUE_FIELDS:'{"thing1":"magazine","thing2":"issue"}',WX_APP_ID:'test',WX_APP_SECRET:'mock',
    ASSETS:{fetch:()=>Response.json(versions)},
    REMINDERS:{prepare(sql){return {bind(...args){const stmt=db.prepare(sql);return {
      run:()=>({meta:stmt.run(...args)}),all:()=>({results:stmt.all(...args)})
    };}};}}
  };
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;db.close();});
  const out=[];
  globalThis.fetch=async (url,opts)=>{
    if(url.includes('jscode2session')) return Response.json({openid:'user'});
    if(url.includes('stable_token')) return Response.json({access_token:'token'});
    out.push(JSON.parse(opts.body));
    return Response.json({errcode:0});
  };
  const latest={qs:202601,hqwg:202602,djyj:202603};
  const call=(action,auth='test')=>onRequestPost({env,request:new Request('https://example.org/issue-reminders',{
    method:'POST',headers:{Authorization:'Bearer '+auth},
    body:JSON.stringify({action,template:'sample',code:'login',mag:'qs',latest})
  })});
  env.ISSUE_ENABLED='false';
  assert.equal((await call('subscribe')).status,503);
  env.ISSUE_ENABLED='true';
  assert.equal((await call('dispatch','bad')).status,403);
  assert.deepEqual(await (await call('subscribe')).json(),{pending:['qs']});
  assert.deepEqual(await (await call('cancel')).json(),{pending:[]});
  await call('subscribe');await call('subscribe');
  await call('dispatch');
  assert.equal(out.length,0);
  latest.qs++;
  assert.equal((await call('dispatch')).status,409);
  versions.qs.latest[1]++;
  await Promise.all([call('dispatch'),call('dispatch')]);
  assert.equal(out.length,1);
  assert.equal(out[0].page,'pages/catalog/catalog?mag=qs&edition=202602');
  assert.equal(out[0].data.thing2.value,'2026年第2期');
  assert.deepEqual(await (await call('status')).json(),{pending:[]});
});
