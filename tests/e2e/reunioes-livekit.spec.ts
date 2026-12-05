/** Roteiro completo contra LiveKit real local. Receita: pnpm reunioes:local,
 * app buildado na porta 3000, pnpm reunioes:qa. Não usa o ambiente da suíte geral. */
import fs from "node:fs";
import { test, expect, esperarARevelacaoNasCargas } from "./helpers/test";
test.skip(process.env.REUNIOES_QA !== "1", "Use pnpm reunioes:qa com o servidor LiveKit local.");
const qa = (
  process.env.REUNIOES_QA === "1"
    ? JSON.parse(fs.readFileSync(".runtime/reunioes/qa.json", "utf8"))
    : {}
) as {
  orgId: string;
  contatoId: string;
  users: Array<{ id: string; email: string; password: string }>;
};
const base = process.env.REUNIOES_QA_BASE_URL ?? "http://localhost:3000";
test("equipe e convidado: mídia, chat, sinais, celular, reconexão e histórico", async ({
  browser,
}, testInfo) => {
  const hostContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    permissions: ["camera", "microphone"],
  });
  hostContext.on("page", esperarARevelacaoNasCargas);
  const host = await hostContext.newPage();
  const failures: string[] = [];
  host.on("pageerror", (e) => failures.push(e.message));
  await host.goto(base + "/login");
  await host.getByLabel("Email", { exact: true }).fill(qa.users[0]!.email);
  await host.locator("#password").fill(qa.users[0]!.password);
  await host.getByRole("button", { name: "Entrar", exact: true }).click();
  await host.waitForURL(/\/app(?:\/|$)/, { timeout: 90000 });
  await host.goto(base + `/app/reunioes?contato_id=${qa.contatoId}`);
  await host.getByRole("button", { name: "Configurar", exact: true }).click();
  await host.getByRole("checkbox", { name: "Ativar reuniões nesta empresa", exact: true }).check();
  await host.getByRole("button", { name: "Salvar", exact: true }).click();
  await host.getByRole("dialog").waitFor({ state: "hidden" });
  await host.getByRole("button", { name: "Nova reunião", exact: true }).click();
  await host.getByLabel("Assunto da reunião").fill("Reunião de aceite com convidado");
  await host.getByRole("button", { name: "Criar reunião", exact: true }).click();
  await host
    .getByRole("heading", { name: "Reunião de aceite com convidado", exact: true })
    .waitFor({ timeout: 90000 });
  let tokens = 0;
  host.on("request", (r) => {
    if (r.url().endsWith("/entrar")) tokens++;
  });
  await host.getByRole("button", { name: "Câmera desligada", exact: true }).click();
  await expect(host.locator("video")).toHaveJSProperty("readyState", 4, { timeout: 15000 });
  await host.getByRole("button", { name: "Microfone desligado", exact: true }).click();
  expect(tokens).toBe(0);
  await host.getByRole("button", { name: "Entrar na reunião", exact: true }).click();
  await expect(host.getByText("1 · Na reunião", { exact: true })).toBeVisible({ timeout: 90000 });
  await host.getByRole("button", { name: "Mais ações", exact: true }).click();
  await host.getByRole("menuitem", { name: "Convidar", exact: true }).click();
  const link = await host.getByLabel("Link do convite").inputValue();
  await host.keyboard.press("Escape");
  const guestContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["camera", "microphone"],
  });
  guestContext.on("page", esperarARevelacaoNasCargas);
  const guest = await guestContext.newPage();
  guest.on("pageerror", (e) => failures.push(e.message));
  await guest.goto(link);
  await guest.getByLabel("Seu nome", { exact: true }).fill("Convidado QA");
  await guest.getByRole("button", { name: "Câmera desligada", exact: true }).click();
  await guest.getByRole("button", { name: "Entrar na reunião", exact: true }).click();
  await expect(guest.getByText("2 · Na reunião", { exact: true })).toBeVisible({ timeout: 90000 });
  await expect(host.getByText("2 · Na reunião", { exact: true })).toBeVisible({ timeout: 20000 });
  await expect
    .poll(
      () =>
        host
          .locator("video")
          .evaluateAll(
            (v) => v.filter((x) => x instanceof HTMLVideoElement && x.videoWidth > 0).length,
          ),
      { timeout: 20000 },
    )
    .toBeGreaterThanOrEqual(2);
  await host.getByRole("button", { name: "Chat da reunião", exact: true }).click();
  await host
    .getByLabel("Mensagem para todos", { exact: true })
    .fill("Olá, esta conversa fica no histórico.");
  await host.getByRole("button", { name: "Enviar mensagem", exact: true }).click();
  await guest.getByRole("button", { name: "Chat da reunião", exact: true }).click();
  await expect(
    guest.getByText("Olá, esta conversa fica no histórico.", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await guest
    .getByLabel("Mensagem para todos", { exact: true })
    .fill("Mensagem do convidado <script> não executa");
  await guest.getByRole("button", { name: "Enviar mensagem", exact: true }).click();
  await expect(
    host.getByText("Mensagem do convidado <script> não executa", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await guest.getByRole("button", { name: "Levantar a mão", exact: true }).click();
  await host.getByRole("button", { name: /Participantes/ }).click();
  await expect(host.getByText("Mão levantada", { exact: true })).toBeVisible({ timeout: 15000 });
  await guest.getByRole("button", { name: "Reações", exact: true }).click();
  await guest.getByRole("menuitem", { name: "Reagir 👏", exact: true }).click();
  await expect(host.getByText("Convidado QA · 👏", { exact: true })).toBeVisible({ timeout: 5000 });
  await guest.screenshot({ path: testInfo.outputPath("mobile-chat.png"), fullPage: true });
  const sair = guest.getByRole("button", { name: "Sair", exact: true });
  const rect = await sair.boundingBox();
  if (!rect) throw new Error("Botão Sair não foi renderizado");
  expect(rect.y + rect.height).toBeLessThanOrEqual(844);
  await sair.click();
  await expect(
    guest.getByRole("heading", { name: "Você saiu da reunião", exact: true }),
  ).toBeVisible();
  await guest.getByRole("button", { name: "Entrar novamente", exact: true }).click();
  await guest.getByLabel("Seu nome", { exact: true }).fill("Convidado QA");
  await guest.getByRole("button", { name: "Entrar na reunião", exact: true }).click();
  await expect(guest.getByText("2 · Na reunião", { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(guest.getByRole("button", { name: "Câmera desligada", exact: true })).toBeVisible();
  await guest.getByRole("button", { name: "Chat da reunião", exact: true }).click();
  await expect(
    guest.getByText("Mensagem do convidado <script> não executa", { exact: true }),
  ).toBeVisible();
  await host.getByRole("button", { name: "Câmera ligada", exact: true }).click();
  await host.getByRole("button", { name: "Microfone ligado", exact: true }).click();
  await hostContext.setOffline(true);
  await new Promise((r) => setTimeout(r, 1500));
  await hostContext.setOffline(false);
  await expect(host.getByText("2 · Na reunião", { exact: true })).toBeVisible({ timeout: 45000 });
  await expect(host.getByRole("button", { name: "Câmera desligada", exact: true })).toBeVisible();
  await expect(
    host.getByRole("button", { name: "Microfone desligado", exact: true }),
  ).toBeVisible();
  await host.screenshot({ path: testInfo.outputPath("desktop-participantes.png"), fullPage: true });
  await host.getByRole("button", { name: "Mais ações", exact: true }).click();
  await host.getByRole("menuitem", { name: "Encerrar", exact: true }).click();
  await host.getByRole("button", { name: "Encerrar reunião", exact: true }).click();
  await expect(guest.getByText("Esta reunião foi encerrada.", { exact: true })).toBeVisible({
    timeout: 20000,
  });
  await host.goto(base + "/app/reunioes");
  const card = host
    .getByRole("article")
    .filter({
      has: host.getByRole("heading", { name: "Reunião de aceite com convidado", exact: true }),
    })
    .first();
  await card.getByRole("button", { name: "Histórico", exact: true }).click();
  await expect(
    host
      .getByRole("dialog")
      .getByText("Mensagem do convidado <script> não executa", { exact: true }),
  ).toBeVisible({ timeout: 20000 });
  expect(failures).toEqual([]);

  await hostContext.close();
  await guestContext.close();
});
