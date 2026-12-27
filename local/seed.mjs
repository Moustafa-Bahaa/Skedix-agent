import { randomUUID } from "node:crypto";
import { encryptSecret } from "../src/lib/crypto.ts";
import { ACCOUNTS } from "./meta.mjs";

/** What a new local database starts with. All of it is made up. */
export const LOGIN = { email: "test@skedix.local", password: "skedix-local" };

const BRAND = {
  description: "صفحة تجريبية بتشرح البرمجة وأدوات الذكاء الاصطناعي بالعربي.",
  audience: "مبتدئين ومطورين من مصر.",
  language: "Egyptian Arabic, with programming terms kept in English.",
  voice: ["ودود ومباشر.", "جمل قصيرة."],
  faqs: [{ id: "where-to-start", question: "أبدأ برمجة منين؟", examples: ["ابدأ منين", "أنا مبتدئ"], answer: "ابدأ بـHTML وCSS وبعدهم JavaScript، وطبّق على مشروع صغير بعد كل خطوة." }],
};

export const COMMENTS = [
  { platform: "instagram", kind: "comment", person: "sara_dev", text: "شغل عالي بجد، استمر" },
  { platform: "instagram", kind: "comment", person: "ahmed.k", text: "أنا مبتدئ ابدأ منين؟" },
  { platform: "facebook", kind: "comment", person: "محمود سامي", text: "إيه الفرق بين React و Next.js؟" },
  { platform: "facebook", kind: "comment", person: "منى علي", text: "اللينك مش شغال معايا وجربت كذا مرة" },
  { platform: "instagram", kind: "comment", person: "store_eg", text: "عايز اعمل موقع لشركتي، بكام؟" },
  { platform: "facebook", kind: "message", person: "كريم حسن", text: "ممكن تبعتلي مصادر أتعلم منها JavaScript؟" },
];

export async function seed(pg, tokenKey) {
  const { rows } = await pg.query("select id from auth.users limit 1");
  if (rows.length) return { userId: rows[0].id, fresh: false };
  const userId = randomUUID();
  await pg.transaction(async (tx) => {
    await tx.query("insert into auth.users (id) values ($1)", [userId]);
    const ws = (await tx.query("insert into workspaces (slug, name, brand) values ('local-test', 'مساحة التجربة', $1) returning id", [BRAND])).rows[0].id;
    await tx.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [ws, userId]);
    for (const [platform, a] of Object.entries(ACCOUNTS))
      await tx.query("insert into channels (workspace_id, platform, external_id, page_id, name, username, access_token) values ($1,$2,$3,$4,$5,$6,$7)", [
        ws, platform, a.id, ACCOUNTS.facebook.id, a.name, a.username, encryptSecret("local-token", tokenKey),
      ]);
  });
  return { userId, fresh: true };
}
