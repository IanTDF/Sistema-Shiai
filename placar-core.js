// ============================================================
// placar-core.js — PLACAR ELETRÔNICO (estado + comandos)
//
// Coleção "placares" (um documento por área, id = número da área).
// É independente dos dados oficiais (lutas/categorias/áreas): o
// resultado oficial só é gravado pelo motor (atualizarResultado).
//
// Tempo: nunca é contado no navegador. O documento guarda duração,
// base, instante de início/pausa (carimbos do SERVIDOR) e o relógio
// de cada tela é DERIVADO desses dados (função derivar).
// Pontuação do osaekomi também é derivada do histórico dos
// osaekomis (nunca somada duas vezes).
// Convenção SHIAI: atletaA = AZUL, atletaB = BRANCO.
// ============================================================
const REGRAS = {
  shidoMax: 3,                                  // 3º shido = hansoku-make (adversário recebe ippon, como no placar da CBJ)
  osae: { yuko: 5000, waza: 10000, ippon: 20000 },
  duracaoPadraoMs: 240000,
  duracoesRapidas: [120, 180, 240]              // segundos (botões rápidos; a duração é livre)
};
const AGORA = "__AGORA__";                      // vira serverTimestamp() ao gravar
const LADOS = ["azul", "branco"];
const outro = l => (l === "azul" ? "branco" : "azul");
const _erro = (codigo, msg) => Object.assign(new Error(msg), { codigo });

// ---------- conversão Timestamp <-> ms (campos terminados em "Em") ----------
function _lerDoc(v) {
  if (v && typeof v.toMillis === "function") return v.toMillis();
  if (Array.isArray(v)) return v.map(_lerDoc);
  if (v && typeof v === "object") { const o = {}; for (const k in v) o[k] = _lerDoc(v[k]); return o; }
  return v;
}
function _paraDoc(v, chave) {
  if (v === AGORA) return firebase.firestore.FieldValue.serverTimestamp();
  if (typeof v === "number" && /Em$/.test(chave || "")) return firebase.firestore.Timestamp.fromMillis(v);
  if (Array.isArray(v)) return v.map(x => _paraDoc(x, chave));
  if (v && typeof v === "object") { const o = {}; for (const k in v) o[k] = _paraDoc(v[k], k); return o; }
  return v;
}
const _clone = x => JSON.parse(JSON.stringify(x));

// ---------- cálculo derivado (usado por mesário e placar público) ----------
function osaeAtiva(p) { return Object.values(p.osae || {}).find(h => h.fimEm == null) || null; }

function derivar(p, agora) {
  const c = p.cron, o = osaeAtiva(p), R = REGRAS.osae;
  let limite = agora, osaeMs = 0;
  if (o) {
    const dec = Math.max(0, agora - o.inicioEm);
    osaeMs = Math.max(0, Math.min(dec, R.ippon));
    if (dec >= R.ippon) limite = Math.min(agora, o.inicioEm + R.ippon);   // ippon por osaekomi congela o relógio
  }
  // tempo decorrido nunca é negativo (relógio local atrasado não pode mostrar mais que o tempo gravado)
  let rest = c.inicioEm == null ? c.baseMs : c.baseMs - Math.max(0, (c.rodando ? limite : c.pausadoEm) - c.inicioEm);
  rest = Math.max(0, rest);

  const pts = { azul: { ...p.pontos.azul }, branco: { ...p.pontos.branco } };
  Object.values(p.osae || {}).forEach(h => {
    if (h.anulado) return;
    const d = (h.fimEm == null ? agora : h.fimEm) - h.inicioEm;
    const k = d >= R.ippon ? "i" : d >= R.waza ? "w" : d >= R.yuko ? "y" : null;
    if (k) pts[h.lado][k] += 1;
  });
  const hansoku = {};
  LADOS.forEach(l => { hansoku[l] = (p.shidos[l] || 0) >= REGRAS.shidoMax; });
  LADOS.forEach(l => { if (hansoku[outro(l)]) pts[l].i = Math.max(pts[l].i, 1); });

  const ippon = pts.azul.i ? "azul" : pts.branco.i ? "branco" : null;
  return { restMs: rest, esgotado: rest === 0 && p.iniciada, osaeMs, osaeLado: o ? o.lado : null,
           pts, hansoku, ippon, sugestao: sugerirVencedor(p, pts, hansoku) };
}

function sugerirVencedor(p, pts, hansoku) {
  for (const l of LADOS) if (hansoku[outro(l)]) return { lado: l, tipo: "hansoku" };
  for (const l of LADOS) if (pts[l].i) return { lado: l, tipo: "ippon" };
  for (const k of ["w", "y"]) {
    if (pts.azul[k] !== pts.branco[k]) return { lado: pts.azul[k] > pts.branco[k] ? "azul" : "branco", tipo: k === "w" ? "waza" : "yuko" };
  }
  if (p.shidos.azul !== p.shidos.branco) return { lado: p.shidos.azul < p.shidos.branco ? "azul" : "branco", tipo: "shido" };
  return null;
}

// tipo de vitória aceito pelo motor (ippon | waza | yuko). Sem pontuação -> null.
function tipoVitoriaMotor(pts, lado) {
  const x = pts[lado];
  return x.i ? "ippon" : x.w ? "waza" : x.y ? "yuko" : null;
}

function fmtTempo(ms) { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }

// ---------- comandos (puros: alteram p; gravação é feita em _tx) ----------
function _pick(p, cs) { const o = {}; cs.forEach(c => { o[c] = _clone(p[c] === undefined ? null : p[c]); }); return o; }
function _mut(p, tipo, campos, fn) { fn(); }   // sem histórico: cada comando altera só o que é seu
function _marcoHold(h) {
  const d = h.fimEm - h.inicioEm, R = REGRAS.osae;
  return d >= R.ippon ? "i" : d >= R.waza ? "w" : d >= R.yuko ? "y" : null;
}
function _holdRemovivel(p, lado, tipo) {
  const hs = Object.keys(p.osae || {}).map(Number).sort((a, b) => b - a).map(k => p.osae[k]);
  return hs.find(h => h.lado === lado && h.fimEm != null && !h.anulado && _marcoHold(h) === tipo) || null;
}
// o botão "−" só fica ativo se existe algo a remover
function podeRemover(p, lado, tipo) {
  if (tipo === "shido") return (p.shidos[lado] || 0) > 0;
  return p.pontos[lado][tipo] > 0 || !!_holdRemovivel(p, lado, tipo);
}
function _fecharOsae(p) { const o = osaeAtiva(p); if (o) o.fimEm = AGORA; }
function _parar(p) { if (p.cron.rodando) { p.cron.rodando = false; p.cron.pausadoEm = AGORA; } _fecharOsae(p); }
function _exigeIniciada(p) { if (!p.iniciada) throw _erro("NAO_INICIADA", "Inicie o cronômetro primeiro."); }

const CMD = {
  ponto(p, { lado, tipo }) {
    _exigeIniciada(p);
    const alvo = p.pontos[lado];
    if (tipo === "i" && alvo.i >= 1) return;
    _mut(p, "ponto", ["pontos", "cron", "osae"], () => { alvo[tipo] = Math.min(9, alvo[tipo] + 1); if (tipo === "i") _parar(p); });
  },
  shido(p, { lado }) {
    _exigeIniciada(p);
    if (p.shidos[lado] >= REGRAS.shidoMax) return;
    _mut(p, "shido", ["shidos", "cron", "osae"], () => { p.shidos[lado]++; if (p.shidos[lado] >= REGRAS.shidoMax) _parar(p); });
  },
  iniciar(p) {                                   // iniciar / continuar
    const c = p.cron;
    if (c.rodando) return;
    _mut(p, "iniciar", ["cron", "iniciada", "estado"], () => {
      if (c.inicioEm != null) c.baseMs = Math.max(0, c.baseMs - (c.pausadoEm - c.inicioEm));
      c.inicioEm = AGORA; c.pausadoEm = null; c.rodando = true;
      p.iniciada = true; p.estado = "emAndamento";
    });
  },
  pausar(p) {
    if (!p.cron.rodando) return;
    _mut(p, "pausar", ["cron", "osae"], () => { p.cron.rodando = false; p.cron.pausadoEm = AGORA; _fecharOsae(p); });
  },
  reiniciar(p) { CMD.definirTempo(p, { ms: p.cron.duracaoMs }, "reiniciar"); },
  definirTempo(p, { ms }, rotulo) {
    if (!(ms >= 0 && ms <= 3600000)) throw _erro("TEMPO_INVALIDO", "Tempo inválido.");
    _mut(p, rotulo || "definirTempo", ["cron", "osae"], () => {
      _fecharOsae(p);
      Object.assign(p.cron, { baseMs: ms, inicioEm: null, pausadoEm: null, rodando: false });
    });
  },
  duracao(p, { ms }) {                           
    if (!(ms >= 10000 && ms <= 3600000)) throw _erro("TEMPO_INVALIDO", "Duração inválida.");
    p.cron.duracaoMs = ms;
    if (!p.iniciada) p.cron.baseMs = ms;
  },
  osaeIniciar(p, { lado }) {
    _exigeIniciada(p);
    if (osaeAtiva(p)) return;
    _mut(p, "osaeIniciar", ["osae", "osaeN"], () => { p.osaeN = (p.osaeN || 0) + 1; p.osae[p.osaeN] = { lado, inicioEm: AGORA, fimEm: null }; });
  },
  osaeFim(p, { auto }) {
    const h = osaeAtiva(p);
    if (!h) return;
    _mut(p, "osaeFim", ["osae", "cron"], () => {
      if (auto) {                                // marco de 20 s: fecha e congela o relógio exatamente no marco
        h.fimEm = h.inicioEm + REGRAS.osae.ippon;
        if (p.cron.rodando) { p.cron.rodando = false; p.cron.pausadoEm = h.fimEm; }
      } else h.fimEm = AGORA;
    });
  },
  // Remoção individual: tira UMA ocorrência. Não mexe em cronômetro nem em outros comandos.
  remover(p, { lado, tipo }) {
    if (tipo === "shido") { if (p.shidos[lado] > 0) p.shidos[lado]--; return; }
    if (p.pontos[lado][tipo] > 0) { p.pontos[lado][tipo]--; return; }
    const h = _holdRemovivel(p, lado, tipo);       // ponto vindo de osaekomi já encerrado
    if (h) h.anulado = true;
  }
};

function resolverAgora(v, t) {
  if (v === AGORA) return t;
  if (Array.isArray(v)) return v.map(x => resolverAgora(x, t));
  if (v && typeof v === "object") { const o = {}; for (const k in v) o[k] = resolverAgora(v[k], t); return o; }
  return v;
}
// Aplica o comando localmente (mesma regra do servidor) para o painel responder na hora.
// O estado oficial continua sendo o que o servidor grava e devolve.
function simular(p, tipo, args, agoraMs) {
  if (!CMD[tipo]) throw _erro("CMD", "Comando desconhecido.");
  const q = _clone(p);
  CMD[tipo](q, args || {});
  const r = resolverAgora(q, agoraMs);
  r.versao = (p.versao || 0) + 1;
  return r;
}

// ---------- acesso ao Firestore ----------
function _ref(areaId) { return db.collection("placares").doc(String(areaId)); }
function novoId() { return (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2); }
const ATIVOS = ["selecionada", "emAndamento"];

function rotuloLuta(l) {
  const t = l.tipo === "rodizio" ? "Rodízio · Rodada " : l.tipo === "mataMata" ? "Mata-mata · Fase " : "Melhor de 3 · Luta ";
  return t + l.fase;
}

async function _tx(areaId, sessaoId, fn, { cmdId, estados = ATIVOS, exigeControle = true } = {}) {
  return db.runTransaction(async tx => {
    const s = await tx.get(_ref(areaId));
    const p = s.exists ? _lerDoc(s.data({ serverTimestamps: "estimate" })) : null;
    if (!p || !estados.includes(p.estado)) throw _erro("SEM_LUTA", "Não há luta ativa nesta área.");
    if (exigeControle && p.controleSessaoId !== sessaoId) throw _erro("SEM_CONTROLE", "Outro dispositivo está controlando este placar.");
    if (cmdId && (p.cmds || []).includes(cmdId)) return { duplicado: true };   // comando repetido
    fn(p);
    if (cmdId) p.cmds = [...(p.cmds || []), cmdId].slice(-30);
    p.versao = (p.versao || 0) + 1; p.atualizadoEm = AGORA;
    tx.set(_ref(areaId), _paraDoc(p));
    return { ok: true };
  });
}

const PlacarStore = {
  escutar(areaId, cb, erro) {
    return _ref(areaId).onSnapshot({ includeMetadataChanges: true }, snap => {
      cb(snap.exists ? _lerDoc(snap.data({ serverTimestamps: "estimate" })) : null, snap);
    }, erro || (e => console.error("placar:", e)));
  },

  // Seleciona a luta (1 ativa por área: o próprio documento da área garante isso, em transação)
  async selecionar(areaId, lutaId, sessaoId, duracaoMs) {
    return db.runTransaction(async tx => {
      const [ps, ls, as] = await Promise.all([tx.get(_ref(areaId)), tx.get(db.collection("lutas").doc(String(lutaId))), tx.get(db.collection("areas").doc(String(areaId)))]);
      const atual = ps.exists ? ps.data() : null;
      if (atual && ATIVOS.includes(atual.estado)) {
        throw atual.lutaId === lutaId ? _erro("JA_ATIVA", "Esta luta já está ativa.") : _erro("AREA_OCUPADA", "Já existe uma luta ativa nesta área.");
      }
      const luta = ls.exists ? ls.data() : null;
      if (!luta || luta.status !== "pendente") throw _erro("LUTA_INVALIDA", "Esta luta não está pendente.");
      if (!as.exists || !(as.data().lutas || []).includes(lutaId)) throw _erro("LUTA_INVALIDA", "Esta luta não pertence a esta área.");
      if (!luta.atletaA || !luta.atletaB || luta.atletaA === "BYE" || luta.atletaB === "BYE") throw _erro("LUTA_INVALIDA", "Aguardando atletas.");
      const cat = await tx.get(db.collection("categorias").doc(String(luta.categoriaId)));
      const d = duracaoMs || REGRAS.duracaoPadraoMs;
      const p = {
        areaId: Number(areaId), lutaId, estado: "selecionada", iniciada: false,
        azul: luta.atletaA, branco: luta.atletaB, categoria: cat.exists ? cat.data().nome : "", rotulo: rotuloLuta(luta),
        pontos: { azul: { i: 0, w: 0, y: 0 }, branco: { i: 0, w: 0, y: 0 } }, shidos: { azul: 0, branco: 0 },
        cron: { duracaoMs: d, baseMs: d, inicioEm: null, pausadoEm: null, rodando: false },
        osae: {}, osaeN: 0, cmds: [], versao: ((atual && atual.versao) || 0) + 1,
        resultado: null, finalizadoEm: null, controleSessaoId: sessaoId, controleEm: AGORA, atualizadoEm: AGORA, relogioEm: AGORA
      };
      tx.set(_ref(areaId), _paraDoc(p));
      return resolverAgora(p, Date.now());     // o painel abre já com o estado criado (sem esperar o listener)
    });
  },

  comando(areaId, sessaoId, tipo, args, cmdId) {
    if (!CMD[tipo]) throw _erro("CMD", "Comando desconhecido.");
    return _tx(areaId, sessaoId, p => CMD[tipo](p, args || {}), { cmdId: cmdId || novoId() });
  },

  // Leitura direta do servidor (ressincronização / retomada com estado garantidamente atual)
  async lerServidor(areaId) {
    const s = await _ref(areaId).get({ source: "server" });
    return s.exists ? _lerDoc(s.data({ serverTimestamps: "estimate" })) : null;
  },

  // Assume o controle (ex.: celular do mesário morreu). Sempre com confirmação na tela.
  assumir(areaId, sessaoId) {
    return _tx(areaId, sessaoId, p => { p.controleSessaoId = sessaoId; p.controleEm = AGORA; }, { exigeControle: false });
  },

  // Cancela a seleção (voltar antes de iniciar) ou reseta a luta em andamento (descarta o placar; a luta continua pendente)
  cancelar(areaId, sessaoId, { forcar = false, soSeNaoIniciada = false } = {}) {
    return _tx(areaId, sessaoId, p => {
      if (soSeNaoIniciada && p.iniciada) throw _erro("JA_INICIADA", "A luta já foi iniciada.");
      Object.keys(p).forEach(k => { if (!["areaId", "versao"].includes(k)) delete p[k]; });
      p.estado = "espera";
    }, { exigeControle: !forcar });
  },

  // Finalização em 2 passos (o motor grava o resultado oficial entre eles)
  marcarFinalizando(areaId, sessaoId, resultado) {
    return _tx(areaId, sessaoId, p => { p.estado = "finalizando"; p.resultado = resultado; }, { estados: [...ATIVOS, "finalizando"] });
  },
  concluirFinalizacao(areaId, sessaoId) {
    return _tx(areaId, sessaoId, p => { p.estado = "finalizada"; p.finalizadoEm = AGORA; }, { estados: ["finalizando"] });
  },

  // Batimento: serve de referência de relógio do servidor para as telas (sem custo de Cloud Functions)
  batimento(areaId) { return _ref(areaId).update({ relogioEm: firebase.firestore.FieldValue.serverTimestamp() }).catch(() => {}); }
};

// Relógio sincronizado com o servidor: usa as mudanças AO VIVO de relogioEm/atualizadoEm
// (servidor - relógio local no instante em que chegam); guarda a melhor amostra (menor latência).
function criarRelogio() {
  let off = 0, amostras = [];
  const ult = {};
  return {
    agora: () => Date.now() + off,
    observar(snap) {
      if (!snap || snap.metadata.fromCache || snap.metadata.hasPendingWrites || !snap.exists) return;
      const d = _lerDoc(snap.data());
      ["relogioEm", "atualizadoEm"].forEach(k => {
        if (typeof d[k] === "number" && ult[k] !== undefined && ult[k] !== d[k]) {
          amostras.push(d[k] - Date.now()); if (amostras.length > 8) amostras.shift();
          off = Math.max(...amostras);
        }
        ult[k] = d[k];
      });
    }
  };
}

if (typeof module !== "undefined") module.exports = { REGRAS, AGORA, derivar, CMD, osaeAtiva, tipoVitoriaMotor, sugerirVencedor, fmtTempo, simular, podeRemover };
