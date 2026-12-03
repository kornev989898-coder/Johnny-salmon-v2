import { getStore } from "@netlify/blobs";
import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";

const db = () => getStore("johnny-wheel");
const secret = () => process.env.JOHNNY_SESSION_SECRET || "";
const password = () => process.env.JOHNNY_ADMIN_PASSWORD || "";
const json = (status, data, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});
const cookie = (value, maxAge) => `johnny_admin=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

function token() {
  const payload = Buffer.from(JSON.stringify({
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    nonce: randomBytes(12).toString("hex")
  })).toString("base64url");
  const sig = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
function valid(request) {
  const rawCookie = request.headers.get("cookie") || "";
  const entry = rawCookie.split(";").map(x => x.trim()).find(x => x.startsWith("johnny_admin="));
  if (!entry || !secret()) return false;
  const parts = entry.slice("johnny_admin=".length).split(".");
  if (parts.length !== 2) return false;
  const expected = createHmac("sha256", secret()).update(parts[0]).digest();
  let actual;
  try { actual = Buffer.from(parts[1], "base64url"); } catch { return false; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  try { return JSON.parse(Buffer.from(parts[0], "base64url").toString()).exp > Date.now(); }
  catch { return false; }
}
async function body(request) {
  try { return await request.json(); } catch { return {}; }
}

export default async (request) => {
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  if (request.method === "POST" && action === "login") {
    if (!password() || !secret()) return json(500, { error: "На Netlify не заданы переменные JOHNNY_ADMIN_PASSWORD и JOHNNY_SESSION_SECRET" });
    const input = await body(request);
    const a = Buffer.from(String(input.password || ""));
    const p = Buffer.from(password());
    if (a.length !== p.length || !timingSafeEqual(a, p)) return json(401, { error: "Неверный пароль" });
    return json(200, { ok: true }, { "set-cookie": cookie(token(), 604800) });
  }
  if (request.method === "POST" && action === "logout") {
    return json(200, { ok: true }, { "set-cookie": cookie("", 0) });
  }
  if (!valid(request)) return json(401, { error: "Нужен вход администратора" });

  const store = db();
  if (request.method === "POST" && action === "create") {
    const input = await body(request);
    const order = String(input.order || "").trim().slice(0, 40);
    if (!order) return json(400, { error: "Введите номер заказа" });
    for (let i = 0; i < 5; i++) {
      const code = `JON-${randomBytes(3).toString("hex").toUpperCase()}`;
      const { modified } = await store.set(`codes/${code}`, JSON.stringify({
        code, order, createdAt: new Date().toISOString(), used: false
      }), { onlyIfNew: true });
      if (modified) return json(200, { ok: true, code, order });
    }
    return json(500, { error: "Не удалось создать уникальный код" });
  }
  if (request.method === "GET" && action === "list") {
    const codes = [], results = [];
    const codePage = await store.list({ prefix: "codes/" });
    for (const item of codePage.blobs || []) {
      const raw = await store.get(item.key);
      if (raw) codes.push(JSON.parse(raw));
    }
    const resultPage = await store.list({ prefix: "results/" });
    for (const item of resultPage.blobs || []) {
      const raw = await store.get(item.key);
      if (raw) results.push(JSON.parse(raw));
    }
    codes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    results.sort((a, b) => b.spunAt.localeCompare(a.spunAt));
    return json(200, { codes, results });
  }
  if (request.method === "POST" && action === "delivered") {
    const input = await body(request);
    const code = String(input.code || "").toUpperCase();
    const raw = await store.get(`codes/${code}`);
    if (!raw) return json(404, { error: "Код не найден" });
    const item = JSON.parse(raw);
    if (!item.result) return json(400, { error: "Клиент ещё не крутил колесо" });
    item.result.delivered = true;
    item.result.deliveredAt = new Date().toISOString();
    await store.set(`codes/${code}`, JSON.stringify(item));
    await store.set(`results/${code}`, JSON.stringify(item.result));
    return json(200, { ok: true });
  }
  return json(404, { error: "Неизвестное действие" });
};
