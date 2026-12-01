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
run(p,T0+73000,'desfazer');ok(p.shidos.branco===0&&p.shidos.azul===1,'7 desfazer shido');
run(p,T0+74000,'desfazer');run(p,T0+74500,'desfazer');ok(derivar(p,T0+74500).pts.branco.y===0&&p.shidos.azul===0,'7 desfazer pontuação (ordem inversa, 1 por vez)');run(p,T0+75000,'ponto',{lado:'azul',tipo:'y'});run(p,T0+75500,'desfazer');ok(derivar(p,T0+76000).pts.azul.y===0,'7 desfazer yuko');
// osaekomi
run(p,T0+80000,'osaeIniciar',{lado:'branco'});
ok(derivar(p,T0+84000).pts.branco.y===0,'6 osae 4s: sem ponto');
ok(derivar(p,T0+85500).pts.branco.y===1,'6 osae 5s: yuko provisório');
ok(derivar(p,T0+91000).pts.branco.w===1&&derivar(p,T0+91000).pts.branco.y===0,'6 osae 10s: waza-ari (substitui yuko, sem somar)');
run(p,T0+91500,'osaeFim',{});
const a=derivar(p,T0+200000).pts.branco,b=derivar(p,T0+500000).pts.branco;ok(a.w===1&&b.w===1,'osae encerrado: pontos fixos, não contam duas vezes (reconexão/refresh)');
run(p,T0+92000,'desfazer');ok(derivar(p,T0+92000).osaeLado==='branco','desfazer toketa reabre o osae');
// 20s automático congela o relógio
const rest0=derivar(p,T0+100000).restMs;
d=derivar(p,T0+100000+30000);ok(d.ippon==='branco'&&d.osaeMs===20000,'osae 20s: ippon automático (display limitado a 20)');
ok(d.restMs===derivar(p,T0+80000+20000).restMs,'ippon por osae congela o cronômetro no marco');
run(p,T0+130000,'osaeFim',{auto:true});
ok(derivar(p,T0+999999).pts.branco.i===1&&derivar(p,T0+999999).restMs===derivar(p,T0+100000).restMs,'fechamento automático idempotente, tempo congelado');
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
// histórico limitado
let h=novo();run(h,T0,'iniciar');for(let i=0;i<25;i++)run(h,T0+i,'ponto',{lado:'azul',tipo:'y'});ok(Object.keys(h.hist).length<=15,'histórico limitado a 15');
// duração livre
let du=novo();CMD.duracao(du,{ms:150000});ok(du.cron.baseMs===150000,'duração configurável (2:30)');
// uma luta ativa/área é garantido em transação (documento único por área) -> testado no Firestore
console.log(falhas?('\n'+falhas+' FALHA(S)'):'\nTODOS OS TESTES DE LÓGICA PASSARAM');process.exit(falhas?1:0);
