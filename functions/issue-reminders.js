// 仅在生产环境绑定 D1、配置已审核的期刊模板后启用。禁止从客户端传入收件人或消息正文。
const names = {qs:'求是',hqwg:'红旗文稿',djyj:'党建研究',studytimes:'学习时报'};
const api = 'https://api.weixin.qq.com/';
const reply = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});

async function wechat(path,body) {
  const res = await fetch(api+path,body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {});
  if (!res.ok) throw new Error('WeChat unavailable');
  return res.json();
}

// 旧表有三刊 CHECK 约束，报纸独立存储，避免重建已有订阅表。
const table=mag=>mag==='studytimes' ? 'paper_reminders' : 'issue_reminders';
function issue(versions,mag) {
  if (mag==='studytimes') {
    const date=versions[mag].date;
    if (!/^20\d\d-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0,10)!==date) throw new Error('Invalid date');
    return {serial:Number(date.replace(/-/g,'')),title:date.replace('-','年').replace('-','月')+'日'};
  }
  const [year,no] = versions[mag].latest;
  if (!Number.isInteger(year) || !Number.isInteger(no) || year < 2000 || no < 1 || no > 99) throw new Error('Invalid edition');
  return {serial:year*100+no,title:year+'年第'+no+'期'};
}

function messageData(versions,mag,fields) {
  const current=issue(versions,mag);
  const values={magazine:'《'+names[mag]+'》',issue:current.title+'已更新'};
  if (Object.values(fields).includes('time')) {
    const date=Date.parse(versions[mag].updatedAt);
    if (!Number.isFinite(date)) throw new Error('Missing issue timestamp');
    values.time=new Date(date+8*3600000).toISOString().slice(0,16).replace('T',' ');
  }
  return Object.fromEntries(Object.entries(fields).map(([key,field])=>[key,{value:values[field]}]));
}

async function dispatch(env,versions,fields) {
  const db=env.REMINDERS, template=env.ISSUE_TEMPLATE;
  let token, sent=0, expired=0;
  for (const mag of Object.keys(names)) {
    if (sent+expired>=10) break;
    const current=issue(versions,mag);
    const {results}=await db.prepare('SELECT openid FROM ' + table(mag) + ' WHERE template=? AND mag=? AND baseline<? AND claim IS NULL LIMIT 10')
      .bind(template,mag,current.serial).all();
    if (!results.length) continue;
    const data=messageData(versions,mag,fields);
    for (const {openid} of results) {
      if (sent+expired>=10) break;
      if (!token) {
        const res=await wechat('cgi-bin/stable_token',{grant_type:'client_credential',appid:env.WX_APP_ID,secret:env.WX_APP_SECRET});
        if (!res.access_token) throw new Error('Token unavailable');
        token=res.access_token;
      }
      const claim=crypto.randomUUID();
      const locked=await db.prepare('UPDATE ' + table(mag) + ' SET claim=? WHERE openid=? AND mag=? AND template=? AND baseline<? AND claim IS NULL')
        .bind(claim,openid,mag,template,current.serial).run();
      if (!locked.meta.changes) continue;
      // 网络结果未知时保留 claim 供人工核对，避免重试误消耗另一刊的一次性授权。
      const res=await wechat('cgi-bin/message/subscribe/send?access_token='+encodeURIComponent(token),{
        touser:openid,template_id:template,page:'pages/catalog/catalog?mag='+mag+'&edition='+current.serial,data
      });
      if (res.errcode===0 || res.errcode===43101) {
        await db.prepare('DELETE FROM ' + table(mag) + ' WHERE openid=? AND mag=? AND template=? AND claim=?')
          .bind(openid,mag,template,claim).run();
        if (res.errcode===0) sent++; else expired++;
      } else {
        if (Number.isInteger(res.errcode)) await db.prepare('UPDATE ' + table(mag) + ' SET claim=NULL WHERE claim=?').bind(claim).run();
        return reply({error:'send failed',code:res.errcode},502);
      }
    }
  }
  return reply({sent,expired});
}

export async function onRequestPost({request,env}) {
  if (!env.REMINDERS || !env.WX_APP_ID || !env.WX_APP_SECRET || !env.ISSUE_TEMPLATE ||
      !env.ISSUE_FIELDS || !env.ISSUE_DISPATCH_KEY) return reply({disabled:true},503);
  try {
    const body=await request.json();
    const {action,mag,code}=body;
    if (action==='selftest' ? env.ISSUE_SELFTEST!=='true' : env.ISSUE_ENABLED!=='true') return reply({disabled:true},503);
    const fields=JSON.parse(env.ISSUE_FIELDS);
    if (!Object.values(fields).includes('issue') || !Object.values(fields).includes('magazine') ||
      new Set(Object.values(fields)).size !== Object.keys(fields).length ||
      Object.entries(fields).some(([key,v])=>v==='time' ? !/^date[1-9]\d*$/.test(key) :
        !(/^thing[1-9]\d*$/.test(key) && ['magazine','issue'].includes(v)))) return reply({disabled:true},503);
    if (action==='capabilities') {
      await env.REMINDERS.prepare('SELECT mag FROM issue_reminders UNION ALL SELECT mag FROM paper_reminders LIMIT 0').all();
      return reply({template:env.ISSUE_TEMPLATE});
    }
    if (action==='dispatch') {
      if (request.headers.get('Authorization')!=='Bearer '+env.ISSUE_DISPATCH_KEY) return reply({},403);
    } else if (!['selftest','subscribe','cancel','status'].includes(action) || body.template!==env.ISSUE_TEMPLATE ||
      (action!=='status' && !Object.hasOwn(names,mag)) || typeof code!=='string' || !code || code.length>256) return reply({},400);
    const url=new URL('/data/reader/versions.json',request.url);
    const versions=['dispatch','subscribe','selftest'].includes(action) ? await (await env.ASSETS.fetch(url)).json() : null;
    if (action==='dispatch' || (versions && mag==='studytimes')) {
      const paper=await (await env.ASSETS.fetch(new URL('/data/studytimes/catalog.json',request.url))).json();
      const month=Object.keys(paper.months).sort().pop();
      versions.studytimes={date:paper.months[month][0].date,updatedAt:paper.updatedAt};
    }
    if (action==='dispatch') {
      if (!Object.keys(names).every(k=>issue(versions,k).serial===body.latest[k])) return reply({waiting:true},409);
      return await dispatch(env,versions,fields);
    }
    const params=new URLSearchParams({appid:env.WX_APP_ID,secret:env.WX_APP_SECRET,js_code:code,grant_type:'authorization_code'});
    const login=await wechat('sns/jscode2session?'+params);
    const openid=login.openid;
    if (!openid) return reply({step:'登录',code:login.errcode},401);
    if (action==='selftest') {
      const token=await wechat('cgi-bin/stable_token',{grant_type:'client_credential',appid:env.WX_APP_ID,secret:env.WX_APP_SECRET});
      if (!token.access_token) return reply({step:'接口凭证',code:token.errcode},502);
      const data=messageData(versions,mag,fields);
      const key=Object.keys(fields).find(k=>fields[k]==='issue');
      data[key].value='测试 · '+issue(versions,mag).title;
      const result=await wechat('cgi-bin/message/subscribe/send?access_token='+encodeURIComponent(token.access_token),{
        touser:openid,template_id:env.ISSUE_TEMPLATE,data,page:'pages/catalog/catalog?mag='+mag+'&edition='+issue(versions,mag).serial,
        miniprogram_state:body.version==='trial'?'trial':'developer'
      });
      return result.errcode===0 ? reply({sent:true}) : reply({step:'发送',code:result.errcode},502);
    }
    const db=env.REMINDERS, template=env.ISSUE_TEMPLATE;
    if (action==='subscribe') {
      await db.prepare('INSERT OR IGNORE INTO ' + table(mag) + '(openid,mag,template,baseline) VALUES(?,?,?,?)')
        .bind(openid,mag,template,issue(versions,mag).serial).run();
    } else if (action==='cancel') {
      await db.prepare('DELETE FROM ' + table(mag) + ' WHERE openid=? AND mag=? AND template=? AND claim IS NULL')
        .bind(openid,mag,template).run();
    }
    const {results}=await db.prepare('SELECT mag,claim FROM issue_reminders WHERE openid=? AND template=? UNION ALL SELECT mag,claim FROM paper_reminders WHERE openid=? AND template=?').bind(openid,template,openid,template).all();
    return reply({pending:results.map(row=>row.mag),processing:results.filter(row=>row.claim).map(row=>row.mag)});
  } catch (_) { return reply({error:'unavailable'},502); }
}
