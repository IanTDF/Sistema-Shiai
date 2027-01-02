// ============================================================
// judo-store.js  —  MOTOR DE CHAVEAMENTO (camada invisível)
//
// Esta é a ÚNICA camada que conhece as regras de cada tipo de
// chaveamento (melhor de 3 / rodízio / mata-mata) e a ÚNICA que
// pode alterar o resultado de uma luta. Nem a tela de
// visualização (chaveamento.html) nem a de áreas (area.html)
// implementam essas regras — elas só leem dados ou chamam
// atualizarResultado().
//
// Armazenamento: localStorage (compartilhado entre abas).
// ============================================================

const STORE_KEYS = {
  CATEGORIAS: "categorias_db",
  LUTAS: "lutas_db",
  AREAS: "areas_db",
  NUM_AREAS: "numAreas",
  CATEGORIA_ATUAL: "categoriaAtual",
  AREA_ATUAL: "areaAtual"
};

// ============================================================
// CAMADA FIREBASE — substitui o localStorage para categorias,
// lutas e áreas. O resto do motor continua igual.
// ============================================================
const COLECOES = {
  [STORE_KEYS.CATEGORIAS]: "categorias",
  [STORE_KEYS.LUTAS]:      "lutas",
  [STORE_KEYS.AREAS]:      "areas"
};

// cache em memória, mantido em tempo real pelos listeners
const _cache = {
  [STORE_KEYS.CATEGORIAS]: [],
  [STORE_KEYS.LUTAS]: [],
  [STORE_KEYS.AREAS]: []
};

const _ouvintes = [];

function _clonar(x) { return JSON.parse(JSON.stringify(x)); }

function _notificar(key) {
  _ouvintes.forEach(fn => { try { fn(key); } catch (e) { console.error(e); } });
  if (key === STORE_KEYS.LUTAS && _usuarioPodeReconciliar()) {
    reconciliarMataMata();
  }
}

// Gravação recusada pelo Firestore (permissão, rede...): avisa na tela.
// O Firestore desfaz a escrita local e os listeners devolvem o estado real
// do servidor, então a tela volta ao que de fato está salvo.
let _avisoAberto = false;
function _falhaGravacao(err) {
  console.error("Erro ao salvar no Firebase:", err);
  if (_avisoAberto) return;
  _avisoAberto = true;
  let negada = err && (err.code === "permission-denied" || err.code === "unauthenticated");
  setTimeout(() => {
    alert(negada
      ? "⚠️ GRAVAÇÃO RECUSADA\n\nVocê não tem permissão para esta operação, ou sua sessão expirou. O resultado NÃO foi salvo. Entre novamente e confira os dados na tela."
      : "⚠️ ERRO AO SALVAR\n\nA gravação não foi confirmada pelo servidor (" + ((err && err.code) || "erro") + "). Confira os dados na tela antes de continuar.");
    _avisoAberto = false;
  }, 50);
}

// Leitura: devolve uma CÓPIA do cache (o motor altera o array e depois
// chama save*, então precisa ser uma cópia para o diff funcionar).
function _get(key, def) {
  if (COLECOES[key]) return _clonar(_cache[key]);

  // chaves locais do dispositivo (numAreas, categoriaAtual, areaAtual)
  let raw = localStorage.getItem(key);
  if (!raw) return def;
  try { return JSON.parse(raw); } catch (e) { return def; }
}

// Escrita: atualiza o cache na hora e grava no Firestore SOMENTE os
// documentos que mudaram (assim dois celulares finalizando lutas
// diferentes não sobrescrevem um ao outro).
let _lote = null;

function _set(key, value) {
  if (!COLECOES[key]) {
    localStorage.setItem(key, JSON.stringify(value));
    return;
  }

  let antiga = _cache[key];
  let antigaPorId = new Map(antiga.map(x => [x.id, x]));
  let novaIds = new Set(value.map(x => x.id));
  let col = db.collection(COLECOES[key]);
  let batch = _lote || db.batch();
  let mudou = false;

  value.forEach(item => {
    let velho = antigaPorId.get(item.id);
    if (!velho || JSON.stringify(velho) !== JSON.stringify(item)) {
      batch.set(col.doc(String(item.id)), item);
      mudou = true;
    }
  });

  antiga.forEach(velho => {
    if (!novaIds.has(velho.id)) {
      batch.delete(col.doc(String(velho.id)));
      mudou = true;
    }
  });

  _cache[key] = _clonar(value).sort((a, b) => a.id - b.id);

  if (mudou && !_lote) {
    batch.commit().catch(_falhaGravacao);
  }
}

// Inicia os listeners em tempo real. Retorna uma Promise que resolve
// quando as 3 coleções foram carregadas pela primeira vez.
// Toda página deve chamar (e aguardar) isto antes de renderizar.
let _storePronto = null;
function iniciarStore() {
  if (_storePronto) return _storePronto;

  _storePronto = new Promise(resolve => {
    let carregadas = 0;

    Object.keys(COLECOES).forEach(key => {
      let primeira = true;

      db.collection(COLECOES[key]).onSnapshot(snap => {
        _cache[key] = snap.docs.map(d => d.data()).sort((a, b) => a.id - b.id);

        if (primeira) {
          primeira = false;
          carregadas++;
          if (carregadas === Object.keys(COLECOES).length) resolve();
        } else {
          _notificar(key); // mudança vinda de qualquer dispositivo
        }
      }, err => console.error("Erro no listener:", err));
    });
  });

  return _storePronto;
}

// Registra um callback chamado a cada atualização em tempo real.
// Recebe a chave alterada (STORE_KEYS.LUTAS, .AREAS ou .CATEGORIAS).
// Retorna uma função para cancelar a escuta.
function onStoreUpdate(callback) {
  _ouvintes.push(callback);
  return () => {
    let i = _ouvintes.indexOf(callback);
    if (i >= 0) _ouvintes.splice(i, 1);
  };
}

// Substitui os localStorage.removeItem do resetarSistema()
async function resetarCampeonato() {
  console.log("[reset] iniciando...");
  for (const nome of Object.values(COLECOES)) {
    // source: "server" força ler do servidor (e dá erro claro se estiver
    // sem conexão), em vez de apagar só o que estava no cache local
    let snap = await db.collection(nome).get({ source: "server" });
    console.log(`[reset] ${nome}: ${snap.size} documento(s) no servidor`);

    let docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      let batch = db.batch();
      docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
      await batch.commit();
    }
    console.log(`[reset] ${nome}: apagada`);
  }
  console.log("[reset] concluído");
}

function proximoId(lista) {
  let ids = lista.map(x => x.id).filter(id =>
    Number.isSafeInteger(id) && id < 1000000000
  );
  return ids.length ? Math.max(...ids) + 1 : 1;
}

// ================= CATEGORIAS =================
// { id, nome, atletas, tipo, tabela? , finalizada, resultadoFinal }

function getCategorias() { return _get(STORE_KEYS.CATEGORIAS, []); }
function saveCategorias(cs) { _set(STORE_KEYS.CATEGORIAS, cs); }
function getCategoriaPorId(id) {
  return getCategorias().find(c => c.id === id) || null;
}

function tipoChaveamento(n) {
  if (n === 2) return "melhorDe3";
  if (n >= 3 && n <= 5) return "rodizio";
  return "mataMata";
}

// Cria a categoria (com id, tipo e tabela quando aplicável) e já gera
// as lutas iniciais dela. Ponto único de entrada usado pela tela de
// categorias — o motor decide tudo mais.
function criarCategoriaCompleta(nome, atletas, idFixo) {
  let categoriasSalvas = getCategorias();
  let id = idFixo || proximoId(categoriasSalvas);
  let tipo = tipoChaveamento(atletas.length);

  let categoria = {
    id: id,
    nome: nome,
    atletas: atletas,
    tipo: tipo,
    finalizada: false,
    resultadoFinal: null // { campeao, vice, terceiro } quando finalizada
  };

  if (tipo === "rodizio") {
    let tabela = {};
    atletas.forEach(a => tabela[a] = { pontos: 0, vitorias: 0 });
    categoria.tabela = tabela;
  }

  categoriasSalvas.push(categoria);
  saveCategorias(categoriasSalvas);

  let lutasGeradas = gerarLutasCategoria(categoria);

  return { categoria, lutasGeradas };
}

// ================= LUTAS (objeto único compartilhado) =================
// { id, categoriaId, tipo, fase, posicao, atletaA, atletaB,
//   vencedor, tipoVitoria, status, proximaLutaId }
//
// status: "pendente" | "finalizada" | "cancelada"
// proximaLutaId: preenchido automaticamente quando o chaveamento avança

function getLutas() { return _get(STORE_KEYS.LUTAS, []); }
function saveLutas(ls) { _set(STORE_KEYS.LUTAS, ls); }
function getLutaPorId(id) {
  return getLutas().find(l => l.id === id) || null;
}
function getLutasPorCategoria(categoriaId) {
  return getLutas().filter(l => l.categoriaId === categoriaId);
}

function criarLuta(categoriaId, atletaA, atletaB, extra = {}) {
  let lutas = getLutas();
  let luta = Object.assign({
    id: proximoId(lutas),
    categoriaId: categoriaId,
    atletaA: atletaA,
    atletaB: atletaB,
    vencedor: null,
    tipoVitoria: null,
    status: "pendente",
    tipo: null,
    fase: null,
    posicao: null,
    proximaLutaId: null
  }, extra);
  lutas.push(luta);
  saveLutas(lutas);
  return luta;
}

// ================= GERAÇÃO INICIAL DE LUTAS POR TIPO =================
// Só o PAREAMENTO inicial. Para mata-mata, gera apenas a 1ª fase — as
// fases seguintes são geradas automaticamente por atualizarResultado().
function gerarLutasCategoria(categoria) {
  let atletas = categoria.atletas;
  let tipo = categoria.tipo;
  let lutasGeradas = [];

  if (tipo === "melhorDe3") {
    let [a, b] = atletas;
    for (let i = 0; i < 3; i++) {
      lutasGeradas.push(criarLuta(categoria.id, a, b, {
        tipo: "melhorDe3", fase: i + 1, posicao: 0
      }));
    }
  }

  else if (tipo === "rodizio") {
    let lista = [...atletas];
    if (lista.length % 2 !== 0) lista.push("BYE");
    let n2 = lista.length;

    for (let r = 0; r < n2 - 1; r++) {
      let posicao = 0;
      for (let i = 0; i < n2 / 2; i++) {
        let a = lista[i];
        let b = lista[n2 - 1 - i];
        if (a !== "BYE" && b !== "BYE") {
          lutasGeradas.push(criarLuta(categoria.id, a, b, {
            tipo: "rodizio", fase: r + 1, posicao: posicao
          }));
          posicao++;
        }
      }
      lista.splice(1, 0, lista.pop());
    }
  }

  else {
    let posicao = 0;
    for (let i = 0; i < atletas.length; i += 2) {
      let a = atletas[i];
      let b = atletas[i + 1] || "BYE";
      lutasGeradas.push(criarLuta(categoria.id, a, b, {
        tipo: "mataMata", fase: 1, posicao: posicao
      }));
      posicao++;
    }
  }

  return lutasGeradas;
}

function pontosPorTipo(tipoVitoria) {
  if (tipoVitoria === "ippon") return 10;
  if (tipoVitoria === "waza") return 5;
  if (tipoVitoria === "yuko") return 1;
  return 0;
}

// ================= CLASSIFICAÇÃO DO RODÍZIO =================
// Calculada SEMPRE a partir das lutas finalizadas da categoria (cada luta
// vale exatamente uma vitória e os pontos do seu tipoVitoria). Não é gravada
// em lugar nenhum, então não há valor antigo que possa sobrescrever um mais
// novo, e a ordem em que os aparelhos recebem as atualizações não importa.
// Retorna [[atleta, { pontos, vitorias }], ...] já ordenado: mais vitórias,
// depois mais pontos; empate total mantém a ordem do cadastro (como antes).
// "lutas" é opcional (as telas já têm as lutas da categoria em mãos).
function classificacaoRodizio(categoria, lutas) {
  lutas = lutas || getLutasPorCategoria(categoria.id);

  let linhas = new Map();
  (categoria.atletas || []).forEach(a => linhas.set(a, { pontos: 0, vitorias: 0 }));

  lutas.forEach(l => {
    if (l.categoriaId !== categoria.id || l.tipo !== "rodizio" || l.status !== "finalizada") return;
    let linha = linhas.get(l.vencedor);
    if (!linha) return;
    linha.vitorias += 1;
    linha.pontos += pontosPorTipo(l.tipoVitoria);
  });

  return Array.from(linhas.entries()).sort((a, b) => {
    if (b[1].vitorias !== a[1].vitorias) return b[1].vitorias - a[1].vitorias;
    return b[1].pontos - a[1].pontos;
  });
}

// ================= ÁREAS (TATAMES) =================
// { id, lutas: [idsDeLuta] } — áreas só REFERENCIAM lutas, nunca copiam.

function getAreas() { return _get(STORE_KEYS.AREAS, []); }
function saveAreas(as) { _set(STORE_KEYS.AREAS, as); }

function configurarAreas(qtd) {
  let areas = [];
  for (let i = 1; i <= qtd; i++) areas.push({ id: i, lutas: [] });
  saveAreas(areas);
  _set(STORE_KEYS.NUM_AREAS, qtd);
  return areas;
}

// Distribui uma lista de lutas (objetos ou ids) entre as áreas,
// alternando. Usada apenas na distribuição INICIAL das lutas de
// uma categoria recém-criada.


function distribuirLutas(lutas) {
  let areas = getAreas();
  if (!areas.length) return;

  let todasLutas = getLutas();

  // 🔹 transforma tudo em objeto completo (aceita IDs ou objetos) e
  // garante que cada luta resolvida realmente tem os dois atletas
  let lutasCompletas = lutas
    .map(l => (typeof l === "object" ? l : todasLutas.find(x => x.id === l)))
    .filter(l => l && l.atletaA && l.atletaB);

  if (!lutasCompletas.length) return;

  // 🔹 ordena para minimizar repetição sequencial de atletas
  let lutasOrdenadas = ordenarFilaInteligente(lutasCompletas);

  // 🔹 agrupa em RODADAS GLOBAIS: dentro de uma mesma rodada, nenhum
  // atleta se repete (ver agruparRodadasGlobais)
  let rodadas = agruparRodadasGlobais(lutasOrdenadas);

  // 🔹 CORREÇÃO PRINCIPAL DO BUG:
  // o índice de área é reiniciado a cada rodada (em vez de um contador
  // global contínuo). Isso é o que garante que lutas que precisam ficar
  // em rodadas SEPARADAS por compartilharem atleta — como as 3 lutas de
  // um "melhor de 3", que sempre envolvem o mesmo par e por isso nunca
  // cabem na mesma rodada — caiam sempre na MESMA sequência de áreas
  // (tipicamente a área 1), em vez de serem espalhadas por áreas
  // diferentes e correrem o risco de "acontecer" ao mesmo tempo.
  // Dentro de uma única rodada, como não há atleta repetido, distribuir
  // por índice (`% areas.length`) entre áreas diferentes é seguro.
    // 🔹 BALANCEAMENTO DE CARGA:
  // a escolha da área não usa mais índice/módulo. Para cada luta, a
  // luta vai para a área que tem MENOS lutas naquele momento.
  // Como cada luta é inserida na hora, a contagem é atualizada a cada
  // iteração e o balanceamento vale também entre rodadas e entre
  // categorias (o total já existente em cada área é considerado).

    rodadas.forEach(rodada => {
    rodada.forEach(luta => {
      if (areas.some(a => a.lutas.includes(luta.id))) return;

      let areaDestino = null;

      // melhor de 3: mantém a série na mesma área da 1ª luta já distribuída
      if (luta.tipo === "melhorDe3") {
        let idsDaSerie = getLutas()
          .filter(l => l.categoriaId === luta.categoriaId && l.tipo === "melhorDe3")
          .map(l => l.id);
        areaDestino = areas.find(a => a.lutas.some(id => idsDaSerie.includes(id))) || null;
      }

      // demais casos: área com MENOS lutas
      if (!areaDestino) {
        areaDestino = areas.reduce((menor, atual) =>
          atual.lutas.length < menor.lutas.length ? atual : menor
        );
      }

      areaDestino.lutas.push(luta.id);
    });
  });

  saveAreas(areas);
}

// Distribui TODAS as lutas pendentes que ainda não estão em nenhuma área.
// Só deve ser chamada pelo botão "Distribuir Campeonato".
// É idempotente: se clicar de novo, só distribui o que ainda não foi
// distribuído (ex.: categorias criadas depois).
// Retorna a quantidade de lutas distribuídas (ou -1 se não há áreas).
function distribuirCampeonato() {
  let areas = getAreas();
  if (!areas.length) return -1;

  let jaDistribuidas = new Set();
  areas.forEach(a => a.lutas.forEach(id => jaDistribuidas.add(id)));

  let pendentes = getLutas().filter(
    l => l.status === "pendente" && !jaDistribuidas.has(l.id)
  );

  if (!pendentes.length) return 0;

  distribuirLutas(pendentes);
  return pendentes.length;
}

function getAreaPorId(id) {
  return getAreas().find(a => a.id === id) || null;
}

function getAreaDaLuta(lutaId) {
  return getAreas().find(a => a.lutas.includes(lutaId)) || null;
}

function _usuarioPodeReconciliar() {
  let papel = typeof window !== "undefined" && window.usuarioAtual && window.usuarioAtual.papel;
  return papel === "admin" || papel === "mesario";
}

function _quantidadeLutasNaFase(categoria, fase) {
  let quantidade = Math.ceil((categoria.atletas || []).length / 2);
  for (let atual = 1; atual < fase; atual++) {
    quantidade = Math.ceil(quantidade / 2);
  }
  return quantidade;
}

function _idDeterministicoLuta(categoriaId, fase, posicao) {
  let id = 1000000000 + categoriaId * 10000 + fase * 100 + posicao;
  if (!Number.isSafeInteger(id)) {
    throw new Error("ID determinístico de luta fora do intervalo seguro.");
  }
  return id;
}

async function _reconciliarFaseMataMata(categoria, fase) {
  let lutasOrigem = getLutas()
    .filter(l => l.categoriaId === categoria.id && l.tipo === "mataMata" && l.fase === fase)
    .sort((a, b) => a.posicao - b.posicao);
  let quantidadeOrigem = _quantidadeLutasNaFase(categoria, fase);

  if (quantidadeOrigem <= 1 || lutasOrigem.length !== quantidadeOrigem ||
      lutasOrigem.some((l, i) => l.posicao !== i || l.status !== "finalizada")) {
    return false;
  }

  let lutasDestino = [];
  for (let i = 0; i < lutasOrigem.length; i += 2) {
    let posicao = i / 2;
    lutasDestino.push({
      id: _idDeterministicoLuta(categoria.id, fase + 1, posicao),
      categoriaId: categoria.id,
      tipo: "mataMata",
      fase: fase + 1,
      posicao: posicao
    });
  }

  let colecaoLutas = db.collection("lutas");
  let refsOrigem = lutasOrigem.map(l => colecaoLutas.doc(String(l.id)));
  let refsDestino = lutasDestino.map(l => colecaoLutas.doc(String(l.id)));
  let refsAreas = getAreas().map(a => ({
    id: a.id,
    ref: db.collection("areas").doc(String(a.id))
  }));

  await db.waitForPendingWrites();
  return db.runTransaction(async tx => {
    let [snapsOrigem, snapsDestino, snapsAreas] = await Promise.all([
      Promise.all(refsOrigem.map(ref => tx.get(ref))),
      Promise.all(refsDestino.map(ref => tx.get(ref))),
      Promise.all(refsAreas.map(area => tx.get(area.ref)))
    ]);

    let idsLutasNasFilas = new Set();
    snapsAreas.forEach(snap => {
      if (snap.exists) (snap.data().lutas || []).forEach(id => idsLutasNasFilas.add(String(id)));
    });
    let idsJaLidos = new Set([
      ...refsOrigem.map(ref => ref.id),
      ...refsDestino.map(ref => ref.id)
    ]);
    let refsLutasNasFilas = Array.from(idsLutasNasFilas)
      .filter(id => !idsJaLidos.has(id))
      .map(id => colecaoLutas.doc(id));
    let snapsLutasNasFilas = await Promise.all(refsLutasNasFilas.map(ref => tx.get(ref)));

    let dadosOrigem = snapsOrigem.map(s => s.exists ? s.data() : null);
    if (dadosOrigem.some((l, i) =>
      !l || l.id !== lutasOrigem[i].id || l.categoriaId !== categoria.id ||
      l.tipo !== "mataMata" || l.fase !== fase || l.posicao !== i ||
      l.status !== "finalizada" || ![l.atletaA, l.atletaB].includes(l.vencedor)
    )) {
      return false;
    }

    let destinosAtualizados = lutasDestino.map((destino, i) => {
      let lutaA = dadosOrigem[i * 2];
      let lutaB = dadosOrigem[i * 2 + 1];
      return Object.assign({}, destino, {
        atletaA: lutaA.vencedor,
        atletaB: lutaB ? lutaB.vencedor : "BYE",
        vencedor: null,
        tipoVitoria: null,
        status: "pendente",
        proximaLutaId: null
      });
    });

    snapsDestino.forEach((snap, i) => {
      if (!snap.exists) return;
      let existente = snap.data();
      let esperado = destinosAtualizados[i];
      if (existente.id !== esperado.id || existente.categoriaId !== esperado.categoriaId ||
          existente.tipo !== esperado.tipo || existente.fase !== esperado.fase ||
          existente.posicao !== esperado.posicao ||
          existente.atletaA !== esperado.atletaA || existente.atletaB !== esperado.atletaB) {
        throw new Error("Conflito no ID determinístico da luta " + esperado.id + ".");
      }
    });

    let lutasPorId = new Map();
    snapsOrigem.forEach(snap => {
      if (snap.exists) lutasPorId.set(String(snap.data().id), snap.data());
    });
    snapsDestino.forEach(snap => {
      if (snap.exists) lutasPorId.set(String(snap.data().id), snap.data());
    });
    snapsLutasNasFilas.forEach(snap => {
      if (snap.exists) lutasPorId.set(String(snap.data().id), snap.data());
    });

    let areasNaTransacao = snapsAreas.map((snap, i) => snap.exists ? {
      id: refsAreas[i].id,
      ref: refsAreas[i].ref,
      lutas: snap.data().lutas || [],
      pendentes: 0
    } : null).filter(Boolean);
    areasNaTransacao.forEach(area => {
      area.lutas.forEach(id => {
        let lutaNaFila = lutasPorId.get(String(id));
        if (lutaNaFila && lutaNaFila.status === "pendente") area.pendentes++;
      });
    });

    let idsPorArea = new Map();
    destinosAtualizados.forEach((destino, i) => {
      let idDestino = String(destino.id);
      if (areasNaTransacao.some(area => area.lutas.some(id => String(id) === idDestino))) return;

      let origemA = dadosOrigem[i * 2];
      let origemB = dadosOrigem[i * 2 + 1];
      let idsOrigem = new Set([String(origemA.id)]);
      if (origemB) idsOrigem.add(String(origemB.id));
      let origemNaFila = areasNaTransacao.some(area =>
        area.lutas.some(id => idsOrigem.has(String(id)))
      );
      if (!origemNaFila) return;

      let menorCarga = Math.min(...areasNaTransacao.map(area => area.pendentes));
      let empatadas = areasNaTransacao
        .filter(area => area.pendentes === menorCarga)
        .sort((a, b) => a.id - b.id);
      let areaOrigemA = areasNaTransacao
        .filter(area => area.lutas.some(id => String(id) === String(origemA.id)))
        .sort((a, b) => a.id - b.id)[0];
      let areaDestino = empatadas.includes(areaOrigemA)
        ? areaOrigemA
        : empatadas[0];

      if (!areaDestino) return;
      let ids = idsPorArea.get(areaDestino.id) || [];
      ids.push(destino.id);
      idsPorArea.set(areaDestino.id, ids);
      areaDestino.lutas.push(destino.id);
      areaDestino.pendentes++;
    });

    destinosAtualizados.forEach((destino, i) => {
      if (!snapsDestino[i].exists) tx.set(refsDestino[i], destino);
    });

    dadosOrigem.forEach((origem, i) => {
      let idDestino = destinosAtualizados[Math.floor(i / 2)].id;
      if (origem.proximaLutaId !== idDestino) {
        tx.update(refsOrigem[i], { proximaLutaId: idDestino });
      }
    });

    idsPorArea.forEach((ids, areaId) => {
      let area = areasNaTransacao.find(atual => atual.id === areaId);
      tx.update(area.ref, {
        lutas: firebase.firestore.FieldValue.arrayUnion(...ids)
      });
    });

    return true;
  });
}

const _reconciliacoesMataMata = new Map();

function _reconciliarCategoriaMataMata(categoriaId) {
  let atual = _reconciliacoesMataMata.get(categoriaId);
  if (atual) {
    atual.solicitada = true;
    return atual.promessa;
  }

  let estado = { solicitada: true, promessa: null };
  _reconciliacoesMataMata.set(categoriaId, estado);
  estado.promessa = (async () => {
    try {
      do {
        estado.solicitada = false;
        if (!_usuarioPodeReconciliar()) return;

        let categoria = getCategoriaPorId(categoriaId);
        if (!categoria || categoria.tipo !== "mataMata") return;
        let fases = Array.from(new Set(getLutas()
          .filter(l => l.categoriaId === categoriaId && l.tipo === "mataMata")
          .map(l => l.fase)))
          .filter(fase => Number.isInteger(fase) && fase > 0)
          .sort((a, b) => a - b);

        for (const fase of fases) {
          await _reconciliarFaseMataMata(categoria, fase);
        }
      } while (estado.solicitada);
    } finally {
      if (_reconciliacoesMataMata.get(categoriaId) === estado) {
        _reconciliacoesMataMata.delete(categoriaId);
      }
    }
  })();
  return estado.promessa;
}

async function reconciliarMataMata(categoriaId) {
  if (!_usuarioPodeReconciliar()) return;
  await iniciarStore();

  let categorias = categoriaId == null
    ? getCategorias().filter(c => c.tipo === "mataMata")
    : getCategorias().filter(c => c.id === categoriaId && c.tipo === "mataMata");

  await Promise.all(categorias.map(categoria =>
    _reconciliarCategoriaMataMata(categoria.id).catch(err => {
      console.error("Erro ao reconciliar o mata-mata da categoria " + categoria.id + ":", err);
      _falhaGravacao(err);
    })
  ));
}

if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("online", () => {
    if (_usuarioPodeReconciliar()) reconciliarMataMata();
  });
}

function ordenarFilaInteligente(lutas) {
  let fila = [];
  let pendentes = [...lutas];

  let ultimoAtletaA = null;
  let ultimoAtletaB = null;

  while (pendentes.length > 0) {

    // tenta achar luta sem repetir atleta
    let index = pendentes.findIndex(luta => {
      return (
        luta.atletaA !== ultimoAtletaA &&
        luta.atletaA !== ultimoAtletaB &&
        luta.atletaB !== ultimoAtletaA &&
        luta.atletaB !== ultimoAtletaB
      );
    });

    // se não achar, pega a primeira mesmo
    if (index === -1) index = 0;

    let luta = pendentes.splice(index, 1)[0];

    fila.push(luta);

    ultimoAtletaA = luta.atletaA;
    ultimoAtletaB = luta.atletaB;
  }

  return fila;
}

function agruparRodadasGlobais(lutas) {
  let pendentes = [...lutas];
  let rodadas = [];

  while (pendentes.length > 0) {
    let rodada = [];
    let usados = new Set();

    for (let i = 0; i < pendentes.length; i++) {
      let luta = pendentes[i];

      if (
        !usados.has(luta.atletaA) &&
        !usados.has(luta.atletaB)
      ) {
        rodada.push(luta);
        usados.add(luta.atletaA);
        usados.add(luta.atletaB);

        pendentes.splice(i, 1);
        i--;
      }
    }

    rodadas.push(rodada);
  }

  return rodadas;
}

function adicionarLutaNaArea(areaId, lutaId) {
  let areas = getAreas();
  let area = areas.find(a => a.id === areaId);
  if (!area) return;
  if (!area.lutas.includes(lutaId)) area.lutas.push(lutaId);
  saveAreas(areas);
}

// Retorna os objetos de luta COMPLETOS e sempre atualizados de uma
// área, na ordem da fila (resolve ids -> dados reais em "lutas_db").
function getLutasDaArea(areaId) {
  let area = getAreaPorId(areaId);
  if (!area) return [];
  let lutas = getLutas();
  return area.lutas.map(id => lutas.find(l => l.id === id)).filter(l => l);
}

// ============================================================
// 🎯 FUNÇÃO CENTRAL — ÚNICO PONTO PARA REGISTRAR RESULTADOS
//
// Só a interface de ÁREA deve chamar esta função. Ela:
//  1. marca a luta como finalizada
//  2. atualiza a pontuação (quando for rodízio)
//  3. solicita a reconciliação do mata-mata depois de registrar o resultado
// ============================================================
function atualizarResultado(idLuta, vencedor, tipoVitoria) {
  let lutas = getLutas();
  let luta = lutas.find(l => l.id === idLuta);
  if (!luta || luta.status !== "pendente") return null; // idempotente

  luta.vencedor = vencedor;
  luta.tipoVitoria = tipoVitoria;
  luta.status = "finalizada";
  saveLutas(lutas);

  let categorias = getCategorias();
  let categoria = categorias.find(c => c.id === luta.categoriaId);
  if (!categoria) return luta;

  // ---------- RODÍZIO: sem avanço de fase e SEM escrita na categoria ----------
  // A classificação é calculada das lutas finalizadas (classificacaoRodizio).
  // Antes, aqui se lia categoria.tabela do cache local, somava e gravava o
  // documento inteiro da categoria: com dois aparelhos registrando quase ao
  // mesmo tempo, um sobrescrevia a vitória do outro.
  if (luta.tipo === "rodizio") {
    // nada a gravar: o resultado já está na própria luta
  }

  // ---------- MELHOR DE 3: verifica se a série já foi decidida ----------
  else if (luta.tipo === "melhorDe3") {
    let lutasDaSerie = getLutas().filter(
      l => l.categoriaId === categoria.id && l.tipo === "melhorDe3"
    );

    let vitoriasPorAtleta = {};
    lutasDaSerie.forEach(l => {
      if (l.status === "finalizada" && l.vencedor) {
        vitoriasPorAtleta[l.vencedor] = (vitoriasPorAtleta[l.vencedor] || 0) + 1;
      }
    });

    let campeaoSerie = Object.keys(vitoriasPorAtleta).find(a => vitoriasPorAtleta[a] >= 2);

    if (campeaoSerie) {
      let vice = categoria.atletas.find(a => a !== campeaoSerie);
      categoria.finalizada = true;
      categoria.resultadoFinal = { campeao: campeaoSerie, vice: vice, terceiro: null };
      saveCategorias(categorias);

      // A série já foi decidida (2 vitórias) — cancela a luta restante, se houver
      let lutasAtualizadas = getLutas();
      lutasAtualizadas.forEach(l => {
        if (l.categoriaId === categoria.id && l.tipo === "melhorDe3" && l.status === "pendente") {
          l.status = "cancelada";
        }
      });
      saveLutas(lutasAtualizadas);
    }
  }

  // ---------- MATA-MATA: finaliza a categoria quando termina a final ----------
  else if (luta.tipo === "mataMata") {
    let lutasDaFase = getLutas()
      .filter(l => l.categoriaId === categoria.id && l.tipo === "mataMata" && l.fase === luta.fase)
      .sort((a, b) => a.posicao - b.posicao);

    if (lutasDaFase.length === 1 && lutasDaFase[0].status === "finalizada") {
      let final = lutasDaFase[0];
      let campeao = final.vencedor;
      let vice = (final.atletaA === campeao) ? final.atletaB : final.atletaA;

      let lutasFaseAnterior = getLutas()
        .filter(l => l.categoriaId === categoria.id && l.tipo === "mataMata" && l.fase === luta.fase - 1)
        .sort((a, b) => a.posicao - b.posicao);

      // Heurística simples de 3º lugar: perdedor da primeira semifinal
      // (não é uma disputa de 3º lugar real — pode ser refinado depois)
      let terceiros = [];
      lutasFaseAnterior.forEach(semi => {
        let perdedor = (semi.vencedor === semi.atletaA) ? semi.atletaB : semi.atletaA;
        terceiros.push(perdedor);
      });

      categoria.finalizada = true;
      categoria.resultadoFinal = { campeao, vice, terceiro: terceiros.join(" / ") };
      saveCategorias(categorias);
    }

    reconciliarMataMata(categoria.id);
  }

  return getLutaPorId(idLuta);
}
// ============================================================
// ✏️ CORREÇÃO DE RESULTADO
//
// Desfaz o efeito de uma luta finalizada e a devolve ao estado
// "pendente". O NOVO resultado deve ser registrado depois, pelo
// atualizarResultado() de sempre, que refaz pontuação e avanço.
//
// Retorna { ok: true } ou { ok: false, motivo: "..." }.
// ============================================================
async function corrigirResultado(idLuta) {
  let lutas = getLutas();
  let luta = lutas.find(l => l.id === idLuta);

  if (!luta) return { ok: false, motivo: "Luta não encontrada." };
  if (luta.status !== "finalizada") {
    return { ok: false, motivo: "Só é possível corrigir lutas finalizadas." };
  }

  let seguintes = [];
  let placaresServidor = null;
  let areasServidor = null;
  if (luta.tipo === "mataMata") {
    let categoriaAtual = getCategoriaPorId(luta.categoriaId);
    if (!categoriaAtual) {
      return { ok: false, motivo: "A categoria desta luta não foi encontrada." };
    }

    let quantidadeOrigem = _quantidadeLutasNaFase(categoriaAtual, luta.fase);
    let quantidadeSeguinte = quantidadeOrigem > 1 ? Math.ceil(quantidadeOrigem / 2) : 0;
    let idsEsperados = Array.from({ length: quantidadeSeguinte }, (_, posicao) =>
      _idDeterministicoLuta(categoriaAtual.id, luta.fase + 1, posicao)
    );

    try {
      let [snapsSeguintes, placares, areas] = await Promise.all([
        Promise.all(idsEsperados.map(id =>
          db.collection("lutas").doc(String(id)).get({ source: "server" })
        )),
        db.collection("placares").get({ source: "server" }),
        db.collection("areas").get({ source: "server" })
      ]);
      seguintes = snapsSeguintes.filter(s => s.exists).map(s => s.data());
      placaresServidor = placares;
      areasServidor = areas;
    } catch (err) {
      console.error("Erro ao verificar a próxima fase antes da correção:", err);
      return {
        ok: false,
        motivo: "Não foi possível verificar a próxima fase e os placares no servidor. " +
                "Nenhuma correção foi aplicada."
      };
    }

    if (seguintes.some(l => l.status === "finalizada")) {
      return {
        ok: false,
        motivo: "A fase seguinte já tem resultado registrado. " +
                "Corrija primeiro a luta da fase seguinte."
      };
    }

    let idsSeguintesTexto = new Set(seguintes.map(l => String(l.id)));
    let lutaAtiva = placaresServidor.docs.some(doc => {
      let placar = doc.data();
      return idsSeguintesTexto.has(String(placar.lutaId)) &&
        ["selecionada", "emAndamento", "finalizando"].includes(placar.estado);
    });
    if (lutaAtiva) {
      return {
        ok: false,
        motivo: "Uma luta da fase seguinte está ativa no placar. " +
                "Finalize ou cancele essa luta antes de corrigir."
      };
    }
  }

  let categorias = getCategorias();
  let categoria = categorias.find(c => c.id === luta.categoriaId);
  let mudouCategorias = false;

  // ---------- reset da luta ----------
  luta.vencedor = null;
  luta.tipoVitoria = null;
  luta.status = "pendente";

  // ---------- RODÍZIO: nada a desfazer na categoria ----------
  // A classificação é derivada das lutas finalizadas: ao voltar a luta para
  // "pendente", ela deixa de contar sozinha; o novo resultado passa a contar
  // quando for registrado.
  if (luta.tipo === "rodizio") {
    // sem escrita na categoria
  }

  // ---------- MELHOR DE 3: reabre a série se ela deixou de estar decidida ----------
  else if (luta.tipo === "melhorDe3" && categoria) {
    let serie = lutas.filter(l =>
      l.categoriaId === categoria.id && l.tipo === "melhorDe3"
    );

    let vitorias = {};
    serie.forEach(l => {
      if (l.status === "finalizada" && l.vencedor) {
        vitorias[l.vencedor] = (vitorias[l.vencedor] || 0) + 1;
      }
    });

    let aindaDecidida = Object.values(vitorias).some(v => v >= 2);

    if (!aindaDecidida) {
      // a luta que tinha sido cancelada volta a ser jogável
      serie.forEach(l => { if (l.status === "cancelada") l.status = "pendente"; });

      if (categoria.finalizada) {
        categoria.finalizada = false;
        categoria.resultadoFinal = null;
        mudouCategorias = true;
      }
    }
  }

  // ---------- MATA-MATA: remove a fase seguinte (será gerada de novo) ----------
  else if (luta.tipo === "mataMata") {
    let idsSeguintes = new Set(seguintes.map(l => l.id));

    if (idsSeguintes.size) {
      let idsEmCache = new Set(lutas.map(l => l.id));
      seguintes.forEach(seguinte => {
        if (!idsEmCache.has(seguinte.id)) lutas.push(seguinte);
      });

      // some das lutas...
      lutas = lutas.filter(l => !idsSeguintes.has(l.id));
      lutas.forEach(l => {
        if (idsSeguintes.has(l.proximaLutaId)) l.proximaLutaId = null;
      });

      // Remove as referências sem substituir a fila por uma cópia do cache.
      let idsSomenteServidor = seguintes
        .filter(seguinte => !idsEmCache.has(seguinte.id))
        .map(seguinte => seguinte.id);
      let batch = db.batch();
      let escreveu = false;
      areasServidor.docs.forEach(doc => {
        let fila = doc.data().lutas || [];
        if (fila.some(id => idsSeguintes.has(id))) {
          batch.update(doc.ref, {
            lutas: firebase.firestore.FieldValue.arrayRemove(...Array.from(idsSeguintes))
          });
          escreveu = true;
        }
      });
      idsSomenteServidor.forEach(id => {
        batch.delete(db.collection("lutas").doc(String(id)));
        escreveu = true;
      });
      if (escreveu) batch.commit().catch(_falhaGravacao);
    }

    // se era a final, a categoria deixa de estar finalizada
    if (categoria && categoria.finalizada) {
      categoria.finalizada = false;
      categoria.resultadoFinal = null;
      mudouCategorias = true;
    }
  }

  saveLutas(lutas);
  if (mudouCategorias) saveCategorias(categorias);

  return { ok: true };
}

// ============================================================
// ✏️🗑️ EDITAR / EXCLUIR CATEGORIA  (bloco novo, colar no FINAL do arquivo)
// Reaproveita criarCategoriaCompleta, distribuirLutas e os save*.
// Todas as escritas de cada operação vão em UM único lote do Firestore.
// ============================================================

// Iniciada = tem alguma luta com resultado (ou cancelada) ou a categoria já foi finalizada
function categoriaIniciada(categoriaId) {
  let c = getCategoriaPorId(categoriaId);
  return !!(c && c.finalizada) ||
    getLutasPorCategoria(categoriaId).some(l => l.status !== "pendente");
}

// Executa fn() acumulando todas as escritas em um único lote atômico.
// Se fn() lançar erro, nada é enviado e o cache local é restaurado.
function _emLote(fn) {
  if (_lote) return fn();
  let backup = _clonar(_cache);
  _lote = db.batch();
  let lote = _lote;
  try {
    let r = fn();
    _lote = null;
    lote.commit().catch(_falhaGravacao);
    return r;
  } catch (e) {
    _lote = null;
    Object.keys(backup).forEach(k => { _cache[k] = backup[k]; });
    throw e;
  }
}

// Remove as lutas da categoria e as referências delas nas filas das áreas.
// Só mexe em lutas dessa categoria. Usar dentro de _emLote.
function _removerLutasDaCategoria(categoriaId) {
  let ids = new Set(getLutasPorCategoria(categoriaId).map(l => l.id));
  let naFila = 0;
  let areas = getAreas();
  areas.forEach(a => {
    let antes = a.lutas.length;
    a.lutas = a.lutas.filter(id => !ids.has(id));
    naFila += antes - a.lutas.length;
  });
  saveLutas(getLutas().filter(l => l.categoriaId !== categoriaId));
  saveAreas(areas);
  return { total: ids.size, naFila };
}

// Retorna { ok, lutasRemovidas, naFila } ou { ok:false, motivo }
function excluirCategoria(categoriaId) {
  if (!getCategoriaPorId(categoriaId)) {
    return { ok: false, motivo: "Categoria não encontrada (pode já ter sido excluída)." };
  }
  let r;
  _emLote(() => {
    r = _removerLutasDaCategoria(categoriaId);
    saveCategorias(getCategorias().filter(c => c.id !== categoriaId));
  });
  return { ok: true, lutasRemovidas: r.total, naFila: r.naFila };
}

// Só o nome: sempre permitido. Mudança nos atletas: só se nenhuma luta foi iniciada;
// nesse caso gera de novo SÓ as lutas dessa categoria (mesmo id de categoria).
// Retorna { ok, regenerou, redistribuida, tinhaFila } ou { ok:false, motivo }
function editarCategoria(categoriaId, novoNome, novosAtletas) {
  let categoria = getCategoriaPorId(categoriaId);
  if (!categoria) {
    return { ok: false, motivo: "Categoria não encontrada (pode ter sido excluída em outro dispositivo)." };
  }

  novoNome = String(novoNome || "").trim();
  if (!novoNome || !novosAtletas || !novosAtletas.length) {
    return { ok: false, motivo: "Preencha o nome e ao menos um atleta." };
  }

  let mudouAtletas = JSON.stringify(novosAtletas) !== JSON.stringify(categoria.atletas);

  if (!mudouAtletas) {
    if (novoNome !== categoria.nome) {
      let cats = getCategorias();
      cats.find(c => c.id === categoriaId).nome = novoNome;
      saveCategorias(cats);
    }
    return { ok: true, regenerou: false };
  }

  if (categoriaIniciada(categoriaId)) {
    return {
      ok: false,
      motivo: "Esta categoria já tem lutas iniciadas ou finalizadas.\n\n" +
              "Alterar os atletas muda o chaveamento. Para isso é preciso reconfigurar a categoria " +
              "e reiniciar todos os resultados dela: exclua a categoria e cadastre-a novamente.\n\n" +
              "Apenas o nome pode ser alterado sem perder resultados."
    };
  }

  let tinhaFila = false, redistribuida = false;
  _emLote(() => {
    let removidas = _removerLutasDaCategoria(categoriaId);
    tinhaFila = removidas.naFila > 0;
    saveCategorias(getCategorias().filter(c => c.id !== categoriaId));
    let { lutasGeradas } = criarCategoriaCompleta(novoNome, novosAtletas, categoriaId);
    // só as lutas NOVAS entram nas filas (no final); nada das outras categorias é movido
    if (tinhaFila && getAreas().length) {
      distribuirLutas(lutasGeradas);
      redistribuida = true;
    }
  });
  return { ok: true, regenerou: true, redistribuida, tinhaFila };
}
