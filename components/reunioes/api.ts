import { ApiError } from "@/lib/api/types";
import { apiClient } from "@/lib/api/client";

export async function chamar<T>(
  base: string,
  acao: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const url = base + acao;
  if (base.startsWith("/api/v1/")) {
    const resposta =
      body === undefined
        ? await apiClient.get<{ data: T }>(url, { signal })
        : await apiClient.post<{ data: T }>(url, body, { signal });
    return resposta.data;
  }
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(16000),
    cache: "no-store",
  });
  const dados = await response.json();
  if (!response.ok)
    throw new ApiError(
      response.status,
      dados.error?.code ?? "unknown",
      undefined,
      "",
      dados.error?.message ?? "Não foi possível concluir. Tente novamente.",
    );
  return dados.data as T;
}
