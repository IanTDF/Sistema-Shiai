const C=require('./placar-core.js');const {CMD,derivar,AGORA,REGRAS}=C;
let falhas=0;const ok=(c,m)=>{console.log((c?'OK  ':'FALHA ')+m);if(!c)falhas++;};
// "servidor" fake: resolve AGORA com t
function resolver(p,t){const w=o=>{for(const k in o){if(o[k]===AGORA)o[k]=t;else if(o[k]&&typeof o[k]==='object')w(o[k]);}};w(p);return p;}
const novo=()=>({areaId:1,lutaId:7,estado:'selecionada',iniciada:false,azul:'A',branco:'B',pontos:{azul:{i:0,w:0,y:0},branco:{i:0,w:0,y:0}},shidos:{azul:0,branco:0},
 cron:{duracaoMs:240000,baseMs:240000,inicioEm:null,pausadoEm:null,rodando:false},osae:{},osaeN:0,hist:{},seq:0,cmds:[]});
const run=(p,t,tipo,a)=>{CMD[tipo](p,a||{});resolver(p,t);return p;};
let p=novo(); const T0=1e12;
try{CMD.ponto(p,{lado:'azul',tipo:'y'});ok(false,'ponto antes de iniciar deveria falhar')}catch(e){ok(e.codigo==='NAO_INICIADA','bloqueia pontuação antes de iniciar')}
run(p,T0,'iniciar'); ok(p.estado==='emAndamento'&&p.iniciada,'1/4 iniciar: estado emAndamento');
ok(derivar(p,T0+10000).restMs===230000,'4 relógio derivado após 10s = 3:50');
run(p,T0+10000,'pausar'); ok(derivar(p,T0+99000).restMs===230000,'4 pausado congela o tempo');
run(p,T0+60000,'iniciar'); ok(derivar(p,T0+70000).restMs===220000,'4 continuar: pausa de 50s não conta');
ok(derivar(p,T0+70000).restMs===derivar(JSON.parse(JSON.stringify(p)),T0+70000).restMs,'5 recuperação após refresh (derivado do estado gravado)');
run(p,T0+71000,'ponto',{lado:'azul',tipo:'w'});run(p,T0+71000,'ponto',{lado:'branco',tipo:'y'});
let d=derivar(p,T0+71000);ok(d.pts.azul.w===1&&d.pts.branco.y===1,'2 waza-ari/yuko registrados');
run(p,T0+72000,'shido',{lado:'azul'});run(p,T0+72000,'shido',{lado:'branco'});ok(p.shidos.azul===1&&p.shidos.branco===1,'3 shido para cada atleta');
// osaekomi
run(p,T0+79000,'remover',{lado:'branco',tipo:'y'});run(p,T0+80000,'osaeIniciar',{lado:'branco'});
ok(derivar(p,T0+84000).pts.branco.y===0,'6 osae 4s: sem ponto');
ok(derivar(p,T0+85500).pts.branco.y===1,'6 osae 5s: yuko provisório');
ok(derivar(p,T0+91000).pts.branco.w===1&&derivar(p,T0+91000).pts.branco.y===0,'6 osae 10s: waza-ari (substitui yuko, sem somar)');
run(p,T0+91500,'osaeFim',{});
const a=derivar(p,T0+200000).pts.branco,b=derivar(p,T0+500000).pts.branco;ok(a.w===1&&b.w===1,'osae encerrado: pontos fixos, não contam duas vezes (reconexão/refresh)');
// 20s automático congela o relógio
let p2=novo();run(p2,T0,'iniciar');run(p2,T0+80000,'osaeIniciar',{lado:'branco'});
d=derivar(p2,T0+130000);ok(d.ippon==='branco'&&d.osaeMs===20000,'osae 20s: ippon automático (display limitado a 20)');
ok(d.restMs===derivar(p2,T0+100000).restMs,'ippon por osae congela o cronômetro no marco');
run(p2,T0+130000,'osaeFim',{auto:true});
ok(derivar(p2,T0+999999).pts.branco.i===1&&derivar(p2,T0+999999).restMs===derivar(p2,T0+100000).restMs,'fechamento automático idempotente, tempo congelado');
// hansoku
let q=novo();run(q,T0,'iniciar');['azul','azul','azul'].forEach((l,i)=>run(q,T0+1000*(i+1),'shido',{lado:l}));
d=derivar(q,T0+9000);ok(d.hansoku.azul&&d.pts.branco.i===1&&d.sugestao.lado==='branco'&&!q.cron.rodando,'3º shido: hansoku-make, ippon ao adversário, relógio parado');
ok(C.tipoVitoriaMotor(d.pts,'branco')==='ippon','tipo para o motor = ippon');
// ippon manual para tempo e fecha osae
let r=novo();run(r,T0,'iniciar');run(r,T0+1000,'osaeIniciar',{lado:'azul'});run(r,T0+3000,'ponto',{lado:'azul',tipo:'i'});
ok(!r.cron.rodando&&Object.values(r.osae)[0].fimEm===T0+3000,'ippon manual para relógio e osae');
// empate e sugestões
let e=novo();run(e,T0,'iniciar');ok(derivar(e,T0+1).sugestao===null,'empate sem sugestão');
run(e,T0+2,'shido',{lado:'azul'});ok(derivar(e,T0+3).sugestao.lado==='branco'&&derivar(e,T0+3).sugestao.tipo==='shido','vitória por menos shido');
// duração livre
let du=novo();CMD.duracao(du,{ms:150000});ok(du.cron.baseMs===150000,'duração configurável (2:30)');
// uma luta ativa/área é garantido em transação (documento único por área) -> testado no Firestore

// ---- Etapa 1: remoção individual (−) ----
let m=novo();run(m,T0,'iniciar');
run(m,T0+1000,'ponto',{lado:'azul',tipo:'w'});run(m,T0+1100,'ponto',{lado:'azul',tipo:'w'});run(m,T0+1200,'ponto',{lado:'azul',tipo:'y'});
run(m,T0+1300,'shido',{lado:'azul'});run(m,T0+1400,'shido',{lado:'branco'});
run(m,T0+5000,'pausar');
const cronAntes=JSON.stringify(m.cron),shAntes=JSON.stringify(m.shidos.branco);
run(m,T0+6000,'remover',{lado:'azul',tipo:'w'});
ok(m.pontos.azul.w===1,'remover Waza-ari tira só UM (2 -> 1)');
ok(m.pontos.azul.y===1&&m.shidos.azul===1&&JSON.stringify(m.shidos.branco)===shAntes,'remover Waza-ari não mexe em yuko/shidos');
ok(JSON.stringify(m.cron)===cronAntes&&!m.cron.rodando,'remover não altera o cronômetro (parado continua parado)');
run(m,T0+6100,'remover',{lado:'azul',tipo:'y'});ok(m.pontos.azul.y===0,'remover Yuko');
run(m,T0+6200,'remover',{lado:'azul',tipo:'shido'});ok(m.shidos.azul===0&&m.shidos.branco===1,'remover Shido só do atleta certo');
run(m,T0+6300,'remover',{lado:'azul',tipo:'y'});ok(m.pontos.azul.y===0&&m.pontos.azul.w===1,'remover com zero não fica negativo');
ok(C.podeRemover(m,'azul','w')&&!C.podeRemover(m,'azul','y')&&!C.podeRemover(m,'azul','i'),'botão − só ativo quando há o que remover');
// ippon que parou o relógio: remover o ippon NÃO religa o tempo
let n=novo();run(n,T0,'iniciar');run(n,T0+3000,'ponto',{lado:'azul',tipo:'i'});const cr=JSON.stringify(n.cron);
run(n,T0+4000,'remover',{lado:'azul',tipo:'i'});ok(n.pontos.azul.i===0&&JSON.stringify(n.cron)===cr&&!n.cron.rodando,'remover Ippon não religa o cronômetro');
// 3º shido parou o relógio; remover shido tira hansoku mas não religa
let hk=novo();run(hk,T0,'iniciar');for(let i=0;i<3;i++)run(hk,T0+1000*(i+1),'shido',{lado:'azul'});
run(hk,T0+5000,'remover',{lado:'azul',tipo:'shido'});
ok(!derivar(hk,T0+6000).hansoku.azul&&derivar(hk,T0+6000).pts.branco.i===0&&!hk.cron.rodando,'remover 3º shido: some hansoku/ippon derivado e relógio segue parado');
// ponto vindo de osaekomi encerrado pode ser removido (só anula aquele osae)
let o2=novo();run(o2,T0,'iniciar');run(o2,T0+1000,'osaeIniciar',{lado:'branco'});run(o2,T0+12000,'osaeFim',{});
ok(derivar(o2,T0+20000).pts.branco.w===1,'osae 11s = waza-ari');
const cr2=JSON.stringify(o2.cron);run(o2,T0+21000,'remover',{lado:'branco',tipo:'w'});
ok(derivar(o2,T0+22000).pts.branco.w===0&&JSON.stringify(o2.cron)===cr2,'remover waza-ari do osae não mexe no relógio');
// ---- resposta imediata (simular) idêntica ao servidor ----
let s0=novo();run(s0,T0,'iniciar');
const s1=C.simular(s0,'ponto',{lado:'azul',tipo:'y'},T0+500);
ok(s1.pontos.azul.y===1&&s0.pontos.azul.y===0,'simular não altera o original');
ok(s1.versao===(s0.versao||0)+1,'simular incrementa a versão (guarda contra snapshot antigo)');
const sv=novo();run(sv,T0,'iniciar');run(sv,T0+500,'ponto',{lado:'azul',tipo:'y'});
ok(JSON.stringify(s1.pontos)===JSON.stringify(sv.pontos),'simular == regra do servidor');
let s2;try{C.simular(novo(),'ponto',{lado:'azul',tipo:'y'},T0);}catch(e){s2=e}ok(s2&&s2.codigo==='NAO_INICIADA','simular devolve o erro na hora (sem ir ao servidor)');
const si=C.simular(novo(),'iniciar',{},T0+1000);ok(si.cron.inicioEm===T0+1000&&si.cron.rodando,'simular iniciar já resolve o carimbo de tempo');
// ---- relógio local atrasado nunca mostra mais que a duração ----
let rc=novo();run(rc,T0,'iniciar');ok(derivar(rc,T0-5000).restMs===240000,'relógio local atrasado: não passa de 4:00');
console.log(falhas?('\n'+falhas+' FALHA(S)'):'\nTODOS OS TESTES DE LÓGICA PASSARAM');process.exit(falhas?1:0);
