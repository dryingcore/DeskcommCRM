"""Hipótese de bancada: aplica só no checkout descartável do CI, nunca no runtime local."""
from pathlib import Path

p = Path('lib/reunioes/insights/processador.ts')
s = p.read_text()
antes = '''      const contextoCorrigido =
        (!!mencaoRecente && !novasReferencias.length) ||
        curto.contexto.some((c) =>
          /\\b(nao|sem|exceto|mas|corrigindo|alias|outro|trocar|mudou)\\b/.test(
            normalizarPergunta(c.texto),
          ),
        );'''
depois = '''      const faqAutonoma = !/\\b(esse|essa|isso|ele|ela|aquele|anterior|mesmo|outro)\\b/.test(normalizarPergunta(texto))
        && escolherRespostaLiteral(texto, literais, [], []);
      const contextoCorrigido = !faqAutonoma && (
        (!!mencaoRecente && !novasReferencias.length) ||
        curto.contexto.some((c) =>
          /\\b(nao|sem|exceto|mas|corrigindo|alias|outro|trocar|mudou)\\b/.test(
            normalizarPergunta(c.texto),
          ),
        ));'''
assert s.count(antes) == 1, 'O código-base mudou: não aplicar hipótese silenciosamente.'
p.write_text(s.replace(antes, depois))
