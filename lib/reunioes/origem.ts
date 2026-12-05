/** Host vem da requisição HTTP; não usamos x-forwarded-host enviado pelo cliente. */
export function origemDaReuniaoPermitida(req: Request, enderecoPublico: string): boolean {
  const origem = req.headers.get("origin");
  if (!origem || origem === "null") return false;
  try {
    const destino = new URL(req.url);
    const permitidas = [destino.origin, new URL(enderecoPublico).origin];
    const host = req.headers.get("host");
    if (host) {
      const externo = new URL(`${destino.protocol}//${host}`);
      if (externo.host === host && !externo.username && !externo.password)
        permitidas.push(externo.origin);
    }
    return permitidas.includes(origem);
  } catch {
    return false;
  }
}
