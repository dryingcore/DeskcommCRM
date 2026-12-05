import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import fs from "node:fs";
import { randomUUID, randomBytes } from "node:crypto";
const { Client } = pg;
if (process.env.DESKCOMM_ENV_MODE !== "local")
  throw new Error("QA de reuniões só pode usar o ambiente local.");
(async () => {
  const url = "http://127.0.0.1:54321";
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw Error("Somente Supabase local");
  const db = new Client({
    connectionString: process.env.SUPABASE_DB_URL.replace("host.docker.internal", "127.0.0.1"),
  });
  await db.connect();
  const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  const path = ".runtime/reunioes/qa.json";
  let dados = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path)) : null;
  if (!dados) {
    dados = { orgId: randomUUID(), contatoId: randomUUID(), users: [] };
    for (const [i, nome] of ["Organizador QA", "Equipe QA"].entries()) {
      const email = `reunioes-${randomBytes(5).toString("hex")}-${i}@example.test`,
        password = randomBytes(24).toString("base64url");
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: nome, locale: "pt-BR" },
      });
      if (error) throw error;
      dados.users.push({ id: data.user.id, email, password, nome });
    }
    fs.writeFileSync(path, JSON.stringify(dados), { mode: 0o600 });
  }
  await db.query(
    "insert into public.organizations(id,slug,legal_name,display_name,onboarded_at,created_by) values($1,'reunioes-qa','QA Reuniões','QA Reuniões',now(),$2) on conflict(id) do nothing",
    [dados.orgId, dados.users[0].id],
  );
  for (const u of dados.users)
    await db.query(
      "insert into public.user_organizations(user_id,organization_id,role,accepted_at) values($1,$2,'admin',now()) on conflict do nothing",
      [u.id, dados.orgId],
    );
  await db.query(
    "insert into public.platform_admins(user_id,granted_by,scope,mfa_required,reason) values($1,$1,'full',false,'QA local de reuniões') on conflict(user_id) do nothing",
    [dados.users[0].id],
  );
  await db.query("select public.fn_modulo_instalar($1,$2,'reunioes')", [
    dados.users[0].id,
    randomUUID(),
  ]);
  await db.query(
    "insert into public.contacts(id,organization_id,name) values($1,$2,'Contato de teste de reuniões') on conflict do nothing",
    [dados.contatoId, dados.orgId],
  );
  await db.end();
  console.info("Contas e organização sintéticas prontas; módulo instalado pela função oficial.");
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
