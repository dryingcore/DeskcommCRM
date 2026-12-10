/** Roteiro completo contra LiveKit real local. Receita: pnpm reunioes:local,
 * app buildado na porta 3000, pnpm reunioes:qa. Não usa o ambiente da suíte geral. */
import fs from "node:fs";
import type { Browser, Page } from "@playwright/test";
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
  browserName,
}, testInfo) => {
  test.skip(
    browserName !== "chromium",
    "Roteiro de câmera/microfone fake específico de Chromium; controles e WebRTC são cobertos abaixo por motor.",
  );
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
  await expect(
    host
      .getByRole("complementary", { name: "Participantes" })
      .getByText("Mão levantada", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await guest.getByRole("button", { name: "Reações", exact: true }).click();
  await guest.getByRole("menuitem", { name: "Reagir 👏", exact: true }).click();
  await expect(host.getByLabel("Reação de Convidado QA: 👏", { exact: true })).toBeVisible({
    timeout: 5000,
  });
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

async function abrirSalaQa(browser: Browser, nome: string) {
  const contexto = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  contexto.on("page", esperarARevelacaoNasCargas);
  const pagina = await contexto.newPage();
  await pagina.bringToFront();
  await pagina.goto(base + "/login");
  await pagina.getByLabel("Email", { exact: true }).fill(qa.users[0]!.email);
  await pagina.locator("#password").fill(qa.users[0]!.password);
  await pagina.getByRole("button", { name: "Entrar", exact: true }).click();
  await pagina.waitForURL(/\/app\/[^/]+/, { timeout: 60000 });
  await pagina.goto(base + "/app/reunioes");
  await pagina.getByRole("button", { name: "Nova reunião", exact: true }).click();
  await pagina.getByLabel("Assunto da reunião").fill(nome);
  await pagina.getByRole("button", { name: "Criar reunião", exact: true }).click();
  await pagina.getByRole("button", { name: "Entrar na reunião", exact: true }).click();
  await expect(pagina.getByText("1 · Na reunião", { exact: true })).toBeVisible();
  const id = new URL(pagina.url()).pathname.split("/").at(-1)!;
  const encerrar = async () => {
    try {
      await contexto.request.post(base + `/api/v1/reunioes/${id}/encerrar`, {
        data: {},
        headers: { Origin: base },
      });
    } finally {
      await contexto.close();
    }
  };
  return { contexto, pagina, encerrar };
}

async function menuPintado(pagina: Page, nome: string) {
  const botao = pagina.getByRole("button", { name: nome, exact: true });
  await botao.focus();
  await botao.press("Enter");
  const menu = pagina.getByRole("menu");
  await expect(menu).toBeVisible();
  // Visibilidade DOM não detecta um portal no body escondido pela top layer.
  await expect
    .poll(() =>
      menu.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return document
          .elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          .some((n) => n === el || el.contains(n));
      }),
    )
    .toBe(true);
  await expect(menu.locator('[role="menuitem"]').first()).toBeInViewport();
  return menu;
}

async function fecharMenu(pagina: Page) {
  // Firefox/WebKit podem consumir o primeiro Escape ao sair de fullscreen.
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    if (!(await pagina.locator('[role="menu"][data-state="open"]').count())) break;
    await pagina.keyboard.press("Escape");
  }
  await expect(pagina.getByRole("menu")).toHaveCount(0);
}

test("lista de reuniões: largura disponível, filtros e ações responsivas", async ({
  browser,
}, info) => {
  const sala = await abrirSalaQa(browser, "QA lista ativa");
  const { pagina, contexto } = sala;
  let outraId: string | undefined;
  try {
    const assunto = `QA planejamento ${crypto.randomUUID().slice(0, 8)}`;
    const tituloLongo = assunto + " " + "AssuntoExtensoSemEspacos".repeat(5);
    const resposta = await contexto.request.post(base + "/api/v1/reunioes", {
      data: { titulo: tituloLongo, chave: crypto.randomUUID() },
      headers: { Origin: base },
    });
    expect(resposta.ok()).toBe(true);
    outraId = (await resposta.json()).data.id;
    await pagina.goto(base + "/app/reunioes");
    const lista = pagina
      .getByRole("heading", { name: "Reuniões", exact: true })
      .locator("..")
      .locator("..")
      .locator("..");
    await expect(lista.getByRole("heading", { name: tituloLongo, exact: true })).toBeVisible();
    await expect(lista.getByRole("button", { name: "Nova reunião", exact: true })).toBeVisible();
    for (const largura of [1920, 1280, 390, 320]) {
      await pagina.setViewportSize({ width: largura, height: 900 });
      await pagina.emulateMedia({ colorScheme: largura === 1280 ? "light" : "dark" });
      const medidas = await lista.evaluate((el) => {
        const main = el.closest("main")!;
        const estilo = getComputedStyle(main);
        return {
          largura: el.getBoundingClientRect().width,
          disponivel:
            main.clientWidth - parseFloat(estilo.paddingLeft) - parseFloat(estilo.paddingRight),
          excesso: el.scrollWidth - el.clientWidth,
        };
      });
      expect(Math.abs(medidas.largura - medidas.disponivel)).toBeLessThanOrEqual(2);
      expect(medidas.excesso).toBeLessThanOrEqual(1);
      const linha = lista
        .getByRole("article")
        .filter({ has: pagina.getByRole("heading", { name: tituloLongo, exact: true }) });
      await linha.scrollIntoViewIfNeeded();
      await expect(
        linha.getByRole("link", { name: "Abrir reunião", exact: true }),
      ).toBeInViewport();
      await expect(linha.getByRole("button", { name: "Histórico", exact: true })).toBeInViewport();
      await pagina.screenshot({
        path: info.outputPath(`lista-${largura}.png`),
        animations: "disabled",
      });
    }
    const busca = lista.getByRole("searchbox", { name: "Buscar por assunto", exact: true });
    await busca.fill(assunto);
    await expect(lista.getByRole("article")).toHaveCount(1);
    await lista.getByRole("combobox", { name: "Estado da reunião", exact: true }).click();
    await pagina.getByRole("option", { name: "Encerradas", exact: true }).click();
    await expect(lista.getByText("Nenhuma reunião encontrada", { exact: true })).toBeVisible();
    await lista
      .getByRole("search")
      .getByRole("button", { name: "Limpar filtros", exact: true })
      .click();
    await expect(lista.getByRole("heading", { name: tituloLongo, exact: true })).toBeVisible();
  } finally {
    if (outraId)
      await contexto.request.post(base + `/api/v1/reunioes/${outraId}/encerrar`, {
        data: {},
        headers: { Origin: base },
      });
    await sala.encerrar();
  }
});

test("controles visíveis: mão, emojis e menus por teclado em tela cheia e no celular", async ({
  browser,
}, info) => {
  const sala = await abrirSalaQa(browser, "QA controles visíveis");
  const { pagina } = sala;
  try {
    const fullscreen = await pagina.evaluate(
      () =>
        document.fullscreenEnabled &&
        typeof document.documentElement.requestFullscreen === "function",
    );
    if (fullscreen) {
      await pagina.getByRole("button", { name: "Tela cheia", exact: true }).click();
      await expect.poll(() => pagina.evaluate(() => !!document.fullscreenElement)).toBe(true);
    }
    info.annotations.push({
      type: "fullscreen",
      description: fullscreen
        ? "API nativa ativa"
        : "API não oferecida neste motor/ambiente; menus verificados na janela",
    });
    const abrirMenuEmTelaCheia = async (nome: string) => {
      if (fullscreen && !(await pagina.evaluate(() => !!document.fullscreenElement)))
        await pagina.getByRole("button", { name: "Tela cheia", exact: true }).click();
      return menuPintado(pagina, nome);
    };
    await pagina.getByRole("button", { name: "Levantar a mão", exact: true }).click();
    await expect(pagina.getByText("Mãos levantadas · 1", { exact: true })).toBeVisible();
    await expect(
      pagina.getByRole("article").getByText("Mão levantada", { exact: true }),
    ).toBeVisible();
    await pagina.getByRole("button", { name: "Ver participantes", exact: true }).click();
    await expect(
      pagina
        .getByRole("complementary", { name: "Participantes" })
        .getByText("Mão levantada", { exact: true }),
    ).toBeVisible();
    await pagina.getByRole("button", { name: "Fechar painel", exact: true }).click();
    let menu = await abrirMenuEmTelaCheia("Reações");
    await expect
      .poll(() =>
        menu
          .locator("img")
          .evaluateAll(
            (imgs) =>
              imgs.length === 6 &&
              imgs.every((i) => i instanceof HTMLImageElement && i.complete && i.naturalWidth > 0),
          ),
      )
      .toBe(true);
    const emoji = menu.getByRole("menuitem", { name: "Reagir 👏", exact: true });
    await expect(emoji).toHaveText(/👏/);
    await expect(emoji.locator("svg")).toHaveCount(0);
    await emoji.click();
    await expect(pagina.getByLabel("Reação de Você: 👏", { exact: true })).toBeVisible();
    menu = await abrirMenuEmTelaCheia("Dispositivos");
    await expect(menu).not.toHaveText("Carregando dispositivos…");
    await pagina.screenshot({
      path: info.outputPath("desktop-dispositivos.png"),
      animations: "disabled",
    });
    await fecharMenu(pagina);
    menu = await abrirMenuEmTelaCheia("Mais ações");
    await menu.getByRole("menuitem", { name: "Encerrar", exact: true }).click();
    const dialogo = pagina.getByRole("dialog");
    await expect(dialogo.getByRole("button", { name: "Cancelar", exact: true })).toBeInViewport();
    await expect
      .poll(() =>
        dialogo.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return document
            .elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2)
            .some((n) => n === el || el.contains(n));
        }),
      )
      .toBe(true);
    await dialogo.getByRole("button", { name: "Cancelar", exact: true }).click();
    if (await pagina.evaluate(() => !!document.fullscreenElement))
      await pagina.getByRole("button", { name: "Sair da tela cheia", exact: true }).click();
    await pagina.setViewportSize({ width: 390, height: 844 });
    await pagina.emulateMedia({ colorScheme: "dark" });
    await menuPintado(pagina, "Reações");
    await pagina.screenshot({
      path: info.outputPath("mobile-reacoes.png"),
      animations: "disabled",
    });
    await fecharMenu(pagina);
    await menuPintado(pagina, "Dispositivos");
    await fecharMenu(pagina);
    await menuPintado(pagina, "Mais ações");
    await fecharMenu(pagina);
    await expect(pagina.getByRole("button", { name: "Sair", exact: true })).toBeInViewport();
    await pagina.getByRole("button", { name: "Abaixar a mão", exact: true }).click();
    await expect(pagina.getByText("Mãos levantadas · 1", { exact: true })).toHaveCount(0);
  } finally {
    await sala.encerrar();
  }
});

for (const fonte of ["controlada", "nativa"] as const) {
  test(`compartilhamento WebRTC: captura ${fonte} chega ao convidado e encerra pelo navegador`, async ({
    browser,
    browserName,
  }, info) => {
    test.skip(
      fonte === "nativa" && browserName === "webkit",
      "O seletor nativo do WebKit headless não concede captura; exige validação de Safari/macOS real.",
    );
    const sala = await abrirSalaQa(browser, "QA compartilhamento WebRTC");
    const { pagina } = sala;
    const convidado = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    convidado.on("page", esperarARevelacaoNasCargas);
    try {
      const capacidades = await pagina.evaluate(() => ({
        captura: typeof navigator.mediaDevices?.getDisplayMedia === "function",
        canvas: typeof HTMLCanvasElement.prototype.captureStream === "function",
      }));
      info.annotations.push({
        type: "captura",
        description: JSON.stringify({
          ...capacidades,
          origem:
            fonte === "controlada"
              ? "canvas de teste; transporte, decodificação e encerramento reais"
              : "API nativa com fonte sintética do navegador de teste",
        }),
      });
      if (!capacidades.captura) {
        await expect(
          pagina.getByRole("button", { name: "Compartilhar tela", exact: true }),
        ).toBeDisabled();
        test.skip(
          true,
          "Motor sem API de captura neste ambiente; não há promessa de captura nativa.",
        );
      }
      test.skip(
        fonte === "controlada" && !capacidades.canvas,
        "Motor sem captureStream de canvas para a fonte controlada de teste.",
      );
      await pagina.getByRole("button", { name: "Mais ações", exact: true }).click();
      await pagina.getByRole("menuitem", { name: "Convidar", exact: true }).click();
      const link = await pagina.getByLabel("Link do convite").inputValue();
      await pagina.keyboard.press("Escape");
      const guest = await convidado.newPage();
      await guest.bringToFront();
      await guest.goto(link);
      await guest.getByLabel("Seu nome", { exact: true }).fill("Convidado de mídia");
      await guest.getByRole("button", { name: "Entrar na reunião", exact: true }).click();
      await expect(guest.getByText("2 · Na reunião", { exact: true })).toBeVisible();
      // Fonte controlada exercita os três motores; a API nativa é chamada
      // em Chromium/Firefox com as fontes sintéticas dos próprios navegadores.
      await pagina.evaluate((origem) => {
        const qaWindow = window as Window & {
          capturaQa?: { ativacao: boolean; parar: () => void };
        };
        const capturar = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
        const observar = (stream: MediaStream, ativacao: boolean, limpar = () => {}) => {
          const registros = new Map<MediaStreamTrack, Set<EventListenerOrEventListenerObject>>();
          for (const track of stream.getTracks()) {
            const callbacks = new Set<EventListenerOrEventListenerObject>();
            registros.set(track, callbacks);
            const adicionar = track.addEventListener.bind(track);
            const remover = track.removeEventListener.bind(track);
            Object.defineProperty(track, "addEventListener", {
              configurable: true,
              value: (
                tipo: string,
                callback: EventListenerOrEventListenerObject | null,
                opcoes?: AddEventListenerOptions | boolean,
              ) => {
                if (!callback) return;
                if (tipo === "ended" && callback) callbacks.add(callback);
                adicionar(tipo, callback, opcoes);
              },
            });
            Object.defineProperty(track, "removeEventListener", {
              configurable: true,
              value: (
                tipo: string,
                callback: EventListenerOrEventListenerObject | null,
                opcoes?: EventListenerOptions | boolean,
              ) => {
                if (!callback) return;
                if (tipo === "ended" && callback) callbacks.delete(callback);
                remover(tipo, callback, opcoes);
              },
            });
          }
          qaWindow.capturaQa = {
            ativacao,
            parar: () => {
              limpar();
              for (const [track, callbacks] of registros) {
                const ouvintes = [...callbacks];
                track.stop();
                // Firefox ignora ended sintético no MediaStreamTrack. Entrega
                // os callbacks registrados sem fingir um evento nativo do SO.
                const evento = new Event("ended");
                for (const callback of ouvintes) {
                  if (typeof callback === "function") callback.call(track, evento);
                  else callback.handleEvent(evento);
                }
              }
            },
          };
          return stream;
        };
        Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
          configurable: true,
          value: (opcoes: DisplayMediaStreamOptions) => {
            const ativacao = navigator.userActivation?.isActive ?? true;
            if (origem === "nativa")
              return capturar(opcoes).then((stream) => observar(stream, ativacao));
            const canvas = document.createElement("canvas");
            canvas.width = 640;
            canvas.height = 360;
            const ctx = canvas.getContext("2d")!;
            let n = 0;
            const pintar = () => {
              ctx.fillStyle = n++ % 2 ? "#4b7447" : "#99b68b";
              ctx.fillRect(0, 0, 640, 360);
              ctx.fillStyle = "white";
              ctx.font = "30px sans-serif";
              ctx.fillText("Compartilhamento QA", 30, 100);
            };
            pintar();
            const timer = setInterval(pintar, 100);
            return Promise.resolve(
              observar(canvas.captureStream(10), ativacao, () => clearInterval(timer)),
            );
          },
        });
      }, fonte);
      await pagina.bringToFront();
      await pagina.getByRole("button", { name: "Compartilhar tela", exact: true }).click();
      await expect(
        pagina.getByRole("button", { name: "Parar compartilhamento", exact: true }),
      ).toBeVisible();
      const remoto = guest
        .getByRole("article")
        .filter({ has: guest.getByText(/ · Tela$/, { exact: false }) });
      await guest.bringToFront();
      await expect(remoto).toBeVisible();
      await expect
        .poll(() =>
          remoto
            .locator("video")
            .evaluate((v: HTMLVideoElement) => v.videoWidth > 0 && v.readyState >= 2),
        )
        .toBe(true);
      expect(
        await pagina.evaluate(
          () => (window as Window & { capturaQa?: { ativacao: boolean } }).capturaQa?.ativacao,
        ),
      ).toBe(true);
      await guest.screenshot({
        path: info.outputPath("tela-recebida.png"),
        animations: "disabled",
      });
      await pagina.bringToFront();
      await pagina.evaluate(() =>
        (window as Window & { capturaQa?: { parar: () => void } }).capturaQa?.parar(),
      );
      await expect(
        pagina.getByRole("button", { name: "Compartilhar tela", exact: true }),
      ).toBeEnabled();
      await guest.bringToFront();
      await expect(remoto).toHaveCount(0);
      await expect(guest.getByText("2 · Na reunião", { exact: true })).toBeVisible();
    } finally {
      await convidado.close();
      await sala.encerrar();
    }
  });
}
