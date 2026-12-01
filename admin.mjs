import { getStore } from "@netlify/blobs";
import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
const db=()=>getStore("johnny-wheel");
const secret=()=>process.env.JOHNNY_SESSION_SECRET||"";
const password=()=>process.env.JOHNNY_ADMIN_PASSWORD||"";
const json=(statusCode,body,headers={})=>({statusCode,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers},body:JSON.stringify(body)});
function token(){const payload=Buffer.from(JSON.stringify({exp:Date.now()+7*24*60*60*1000,nonce:randomBytes(12).toString("hex")})).toString("base64url");const sig=createHmac("sha256",secret()).update(payload).digest("base64url");return `${payload}.${sig}`;}
function valid(req){const cookie=(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("johnny_admin="));if(!cookie||!secret())return false;const t=cookie.slice("johnny_admin=".length).split(".");if(t.length!==2)return false;const expected=createHmac("sha256",secret()).update(t[0]).digest();let actual;try{actual=Buffer.from(t[1],"base64url")}catch{return false}if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return false;try{return JSON.parse(Buffer.from(t[0],"base64url").toString()).exp>Date.now()}catch{return false}}
const cookie=(v,maxAge)=>`johnny_admin=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export default async(req)=>{
 const url=new URL(req.url), path=url.searchParams.get("action");
 if(req.method==="POST"&&path==="login"){
  if(!password()||!secret())return json(500,{error:"На Netlify не заданы переменные JOHNNY_ADMIN_PASSWORD и JOHNNY_SESSION_SECRET"});
  let b={};try{b=JSON.parse(req.body||"{}")}catch{}
  const a=Buffer.from(String(b.password||"")),p=Buffer.from(password());
  if(a.length!==p.length||!timingSafeEqual(a,p))return json(401,{error:"Неверный пароль"});
  return json(200,{ok:true},{ "set-cookie":cookie(token(),604800)});
 }
 if(req.method==="POST"&&path==="logout")return json(200,{ok:true},{"set-cookie":cookie("",0)});
 if(!valid(req))return json(401,{error:"Нужен вход администратора"});
 const store=db();
 if(req.method==="POST"&&path==="create"){
  let b={};try{b=JSON.parse(req.body||"{}")}catch{}
  const order=String(b.order||"").trim().slice(0,40);
  if(!order)return json(400,{error:"Введите номер заказа"});
  let code;
  for(let i=0;i<5;i++){
   code=`JON-${randomBytes(3).toString("hex").toUpperCase()}`;
   const ok=await store.set(`codes/${code}`,JSON.stringify({code,order,createdAt:new Date().toISOString(),used:false}),{onlyIfNew:true});
   if(ok)return json(200,{ok:true,code,order});
  }
  return json(500,{error:"Не удалось создать уникальный код"});
 }
 if(req.method==="GET"&&path==="list"){
  const codes=[],results=[];
  const codePage=await store().list({prefix:"codes/"});
  for(const item of codePage.blobs||[]){const raw=await store().get(item.key);if(raw)codes.push(JSON.parse(raw));}
  const resultPage=await store().list({prefix:"results/"});
  for(const item of resultPage.blobs||[]){const raw=await store().get(item.key);if(raw)results.push(JSON.parse(raw));}
  codes.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  results.sort((a,b)=>b.spunAt.localeCompare(a.spunAt));
  return json(200,{codes,results});
 }
 if(req.method==="POST"&&path==="delivered"){
  let b={};try{b=JSON.parse(req.body||"{}")}catch{}
  const code=String(b.code||"").toUpperCase();
  const raw=await store().get(`codes/${code}`);
  if(!raw)return json(404,{error:"Код не найден"});
  const item=JSON.parse(raw);
  if(!item.result)return json(400,{error:"Клиент ещё не крутил колесо"});
  item.result.delivered=true;item.result.deliveredAt=new Date().toISOString();
  await store().set(`codes/${code}`,JSON.stringify(item));
  await store().set(`results/${code}`,JSON.stringify(item.result));
  return json(200,{ok:true});
 }
 return json(404,{error:"Неизвестное действие"});
};
