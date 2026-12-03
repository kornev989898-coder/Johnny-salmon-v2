import { getStore } from "@netlify/blobs";
import { randomInt } from "node:crypto";

const store = () => getStore("johnny-wheel");
const prizes = [
  { id: "roll-a", title: "Бесплатный ролл 🍣" },
  { id: "discount-5", title: "Скидка 5% 💙" },
  { id: "fries", title: "Картошка фри 🍟" },
  { id: "discount-10", title: "Скидка 10% 🎉" },
  { id: "drink", title: "Напиток в подарок 🥤" },
  { id: "surprise", title: "Сюрприз от Джонни 🎁" },
  { id: "roll-b", title: "Бесплатный ролл 🍱" },
  { id: "discount-500", title: "Скидка 500 ₸ 💙" }
];
const json = (status, data) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export default async (request) => {
  if (request.method !== "POST") return json(405, { error: "Метод не поддерживается" });
  let body;
  try { body = await request.json(); } catch { return json(400, { error: "Некорректный запрос" }); }
  const code = String(body.code || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (!code) return json(400, { error: "Введите код заказа" });

  const db = store();
  const lockKey = `locks/${code}`;
  const { modified: locked } = await db.set(lockKey, JSON.stringify({ at: Date.now() }), { onlyIfNew: true });
  if (!locked) return json(409, { error: "Этот код уже использован или проверяется. Обратитесь к оператору." });

  let completed = false;
  try {
    const raw = await db.get(`codes/${code}`);
    if (!raw) return json(404, { error: "Код не найден. Проверьте его у оператора." });
    const item = JSON.parse(raw);
    if (item.used) return json(409, { error: "Этот код уже использован." });

    const prize = prizes[randomInt(prizes.length)];
    const result = {
      code, order: item.order || "", prizeId: prize.id, prize: prize.title,
      spunAt: new Date().toISOString(), delivered: false
    };
    item.used = true;
    item.result = result;
    await db.set(`codes/${code}`, JSON.stringify(item));
    await db.set(`results/${code}`, JSON.stringify(result));
    completed = true;
    return json(200, { ok: true, result: { prize: prize.title, code } });
  } catch (error) {
    console.error(error);
    return json(500, { error: "Не удалось сохранить результат. Попробуйте ещё раз." });
  } finally {
    if (!completed) await db.delete(lockKey);
  }
};
