// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  chaveDaBusca,
  guardarCacheBusca,
  lerCacheBusca,
  LIMITE_CACHE_BUSCA,
  TTL_BUSCA_MS,
} from "./cache-busca";

describe("reutilização limitada da busca", () => {
  it("não conserva texto, resposta, vetor nem URL e expira no prazo", () => {
    const chave = chaveDaBusca({ org: "a", pergunta: "Qual o preço?" });
    guardarCacheBusca(
      chave,
      [
        {
          id: "c",
          origem: "acervo",
          nome: "Privado",
          texto: "Texto reservado",
          similaridade: 0.95,
        },
      ],
      1,
    );
    expect(lerCacheBusca(chave, 2)).toEqual([{ id: "c", origem: "acervo", similaridade: 0.95 }]);
    expect(lerCacheBusca(chave, 1 + TTL_BUSCA_MS)).toBeNull();
  });
  it("descarta a entrada mais antiga ao chegar ao limite", () => {
    for (let i = 0; i <= LIMITE_CACHE_BUSCA; i++) guardarCacheBusca(`limite-${i}`, [], 50000);
    expect(lerCacheBusca("limite-0", 50001)).toBeNull();
    expect(lerCacheBusca(`limite-${LIMITE_CACHE_BUSCA}`, 50001)).toEqual([]);
  });
  it.each([
    "org",
    "reuniao",
    "participante",
    "revisao",
    "configuracao",
    "acervo",
    "contexto",
    "pergunta",
    "modelo",
  ])("não mistura mudança de %s", (campo) => {
    const escopo = {
      org: "a",
      reuniao: "r",
      participante: "p",
      revisao: 1,
      configuracao: "c",
      acervo: "v",
      contexto: "plano Pro",
      pergunta: "Quanto?",
      modelo: "m",
    };
    expect(chaveDaBusca(escopo)).not.toBe(chaveDaBusca({ ...escopo, [campo]: "diferente" }));
  });
});
