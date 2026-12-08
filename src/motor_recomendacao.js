/* ==========================================================================
   Motor de Recomendação Contextual e Híbrido do Rolê Agora (protótipo, roda no navegador)
   --------------------------------------------------------------------------
   Embutido no app pelo build_app.py (marcador MOTOR no app.template.html).
   Não depende do DOM: recebe o rolê já "descrito" (descreverRole) e devolve números.

   API:
     Motor.perfil                       userProfile (explicitPreferences, implicitBehaviorWeights, currentContext)
     Motor.contexto(base)               currentContext efetivo (simulado ou automático: relógio + INMET + sua posição)
     Motor.calculateRoleScore(r,p,c,s)  0–100 + pilares + motivos; s = 'home' | 'radar'
     Motor.trackUserInteraction(id,a)   'view_card' | 'open_details' | 'click_menu_or_promo' | 'convert_action'
     Motor.destaquesCardapio(r,p,c)     1–2 itens do cardápio que combinam com o momento
     Motor.vitrineAfiliados(r,c)        produtos "Prepare-se para esse rolê"
   ========================================================================== */
var Motor=(function(){
  var CHAVE='radar-motor';
  // ---------- 1. estado do usuário ----------
  var VIBES=['rock','boteco','pagode','samba','eletronica','sertanejo','gastronomia','mpb','pop','funk'];
  var GATILHOS=['double_drink','entrada_free','cupom_porcao','open_bar'];
  function perfilVazio(){return {
    explicitPreferences:{vibes:[],advantageTriggers:[],maxDistanceKm:10,budgetTier:'all',bebe:null}, // bebe: true/false (declarado) ou null (o motor deduz)
    implicitBehaviorWeights:{},
    // exibições sem clique desde a última interação, por rolê, artista e lugar ('evento:id', 'artista:x', 'local:k')
    exposicao:{},
    // null = automático (relógio, previsão do INMET e sua localização); um valor = simulado pelo painel
    currentContext:{weather:null,dayOfWeek:null,timeSlot:null,userLocation:null}
  };}
  var perfil=perfilVazio();
  try{var salvo=JSON.parse(localStorage.getItem(CHAVE)||'null');if(salvo){
    perfil.explicitPreferences=Object.assign(perfil.explicitPreferences,salvo.explicitPreferences||{});
    perfil.implicitBehaviorWeights=salvo.implicitBehaviorWeights||{};perfil.exposicao=salvo.exposicao||{};
    perfil.currentContext=Object.assign(perfil.currentContext,salvo.currentContext||{});}}catch(e){}
  function salvar(){try{localStorage.setItem(CHAVE,JSON.stringify(perfil));}catch(e){}}
  // pesos implícitos começam herdando um peso leve das vibes escolhidas
  function semearImplicito(){perfil.explicitPreferences.vibes.forEach(function(v){var k='vibe:'+v;if(perfil.implicitBehaviorWeights[k]==null) perfil.implicitBehaviorWeights[k]=1;});}

  // ---------- vocabulário: gênero do site → vibe ----------
  var VIBE_DO_GENERO={'Rock':'rock','Pop Rock':'rock','Metal':'rock','Metal Alternativo':'rock','Rock Alternativo':'rock','Punk':'rock','Indie':'rock','Blues':'rock',
    'Pagode':'pagode','Samba':'samba','Choro':'samba','Samba Rock':'samba','Bloco de rua':'samba',
    'Eletrônica':'eletronica','Discotecagem':'eletronica','Flashback':'eletronica','Dança':'eletronica',
    'Funk':'funk','Hip Hop':'funk','Rap':'funk','Trap':'funk',
    'Sertanejo':'sertanejo','Forró':'sertanejo','Arrocha':'sertanejo','Country':'sertanejo','Arraiá':'sertanejo',
    'MPB':'mpb','Brasilidades':'mpb','Jazz':'mpb','Bossa Nova':'mpb','Voz e Violão':'mpb','Pop':'pop','Karaokê':'pop'};
  function chave(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
  function hashStr(s){var h=0;s=String(s||'');for(var i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))>>>0;return h;}
  var clamp01=function(x){return Math.max(0,Math.min(1,x));};

  // ---------- mocks do protótipo (no app de verdade viriam do backend) ----------
  // promoção ativa de cada lugar (clube de vantagens), estável por lugar e por dia da semana
  var PROMOS=[
    {gatilho:'double_drink',bebida:'cerveja',txt:'Chope em dobro'},
    {gatilho:'double_drink',bebida:'gin',txt:'Gin tônica em dobro'},
    {gatilho:'entrada_free',bebida:null,txt:'Entrada grátis até 22h'},
    {gatilho:'cupom_porcao',bebida:null,txt:'Cupom de porção'},
    {gatilho:'open_bar',bebida:'drinks',txt:'Open bar até 0h'}];
  function promoDoLugar(chave,tipo,dia){
    var h=hashStr(chave+'|'+dia);if(h%5===0) return null; // 1 em 5 lugares sem promoção nesse dia
    var t=String(tipo||'').toLowerCase(),lista=PROMOS;
    if(/restaurante|padaria|sorvet|cafe/.test(t)) lista=[PROMOS[3],PROMOS[0]];
    else if(/noturna|clube/.test(t)) lista=[PROMOS[2],PROMOS[4],PROMOS[1]];
    return lista[(h>>>3)%lista.length];
  }
  // cardápio de cada tipo de lugar; tags casam com clima, horário e gosto
  var CARDAPIO={
    bar:[{n:'Balde 5 long necks',p:45,t:['cerveja','gelado','calor','happy_hour','grupo']},{n:'Chope 500 ml',p:14,t:['cerveja','gelado','calor','happy_hour']},
      {n:'Caldo de feijão',p:18,t:['comida','quente','frio','chuva','noite']},{n:'Fritas com cheddar',p:32,t:['comida','grupo','madrugada','petisco']},
      {n:'Caipirinha',p:20,t:['drinks','calor','happy_hour']},{n:'Combo drinks + porção',p:59,t:['combo','madrugada','grupo','drinks']},
      {n:'Gin tônica',p:28,t:['gin','drinks','calor','noite']}],
    restaurante:[{n:'Taça de vinho',p:26,t:['vinho','frio','chuva','noite']},{n:'Caldo verde',p:22,t:['comida','quente','frio','chuva']},
      {n:'Chope 300 ml',p:11,t:['cerveja','gelado','calor','happy_hour']},{n:'Prato executivo',p:39,t:['comida','tarde','gastronomia']},
      {n:'Picanha pra dois',p:119,t:['comida','grupo','noite','gastronomia']}],
    balada:[{n:'Combo vodka',p:180,t:['combo','madrugada','grupo','drinks']},{n:'Gin tônica',p:32,t:['gin','drinks','noite']},
      {n:'Água + energético',p:18,t:['madrugada','gelado']},{n:'Balde de cerveja',p:60,t:['cerveja','grupo','gelado','calor']}],
    cafe:[{n:'Café e pão de queijo',p:16,t:['comida','cafe','tarde','quente','frio']},{n:'Chá gelado',p:12,t:['gelado','cafe','calor','tarde']},
      {n:'Fatia de bolo',p:14,t:['comida','cafe','tarde']}]};
  function tipoCardapio(tipo,genero){var t=String(tipo||'').toLowerCase();
    if(/noturna|clube/.test(t)||VIBE_DO_GENERO[genero]==='eletronica') return 'balada';
    if(/caf|padaria|sorvet/.test(t)) return 'cafe';
    if(/restaurante|italian|grill/.test(t)) return 'restaurante';
    return 'bar';}
  // ticket médio estimado pelo tipo do lugar
  function ticketDo(tipo,chave){var t=String(tipo||'').toLowerCase();
    if(/noturna|clube/.test(t)) return '$$$';if(/restaurante|italian|grill/.test(t)) return hashStr(chave)%3===0?'$$$':'$$';
    if(/bar|bares|padaria|sorvet|caf/.test(t)) return hashStr(chave)%4===0?'$$':'$';return '$$';}

  // ---------- descrição normalizada de um rolê (o que o motor enxerga) ----------
  // e: rolê do app; v: lugar (VENUES); extra: {agora, abertoAgora, lota}
  function descreverRole(e,v,dia){v=v||{};
    var genero=e.genre||'',vibe=VIBE_DO_GENERO[genero]||null,tipo=v.tipo||'',t=tipo.toLowerCase(),nome=String(e.venue||v.name||'');
    var artKey=e.artKey||chave(e.name);
    var tags=[];if(genero) tags.push('genero:'+genero);if(vibe) tags.push('vibe:'+vibe);if(e.venueKey) tags.push('local:'+e.venueKey);if(artKey) tags.push('artista:'+artKey);
    // boteco: nome de boteco/choperia, ou bar com samba, pagode, sertanejo ou MPB
    var boteco=/boteco|buteco|choper|petisc/i.test(nome)||(/^bar|bares/i.test(t)&&/samba|pagode|sertanejo|mpb/.test(vibe||''));
    if(boteco) tags.push('vibe:boteco');
    var gastro=/restaurante|caf|padaria|grill|gourmet|costelaria|espetaria|italian/i.test(t+' '+nome);if(gastro) tags.push('vibe:gastronomia');
    var balada=/noturna|clube|lounge|club/i.test(t+' '+nome)||vibe==='eletronica';if(balada) tags.push('tipo:balada');
    var rooftop=/rooftop|terraço|varanda|parque|deck/i.test(nome),arLivre=!!(v.arLivre||rooftop);
    var h=e.date&&!e.date.noTime?e.date.getHours():21;
    var cardapio=tipoCardapio(tipo,genero);tags.push('cardapio:'+cardapio);
    var promo=promoDoLugar(e.venueKey||nome,tipo,dia==null?(e.date?e.date.getDay():0):dia);if(promo) tags.push('promo:'+promo.gatilho);
    return {id:e.id,venueKey:e.venueKey||null,artKey:artKey,nome:e.name,genero:genero,vibe:vibe,tags:tags,tipo:tipo,lugar:nome,dist:e.dist==null?3:e.dist,data:e.date,hora:h,
      diurno:h>=10&&h<17,arLivre:arLivre,coberto:!arLivre,rooftop:rooftop,balada:balada,boteco:boteco,gastro:gastro,
      grande:(e.fans||0)>=100000||/festival/i.test(e.name||''),fans:e.fans||0,trending:!!e.quente||(e.lota||0)>=.62,
      ticket:ticketDo(tipo,e.venueKey||nome),promo:promo,cardapio:cardapio,aff:e.aff==null?null:e.aff};
  }

  // ---------- currentContext: simulado (painel) ou automático ----------
  var DIAS=['sun','mon','tue','wed','thu','fri','sat'];
  function faixa(h){return h>=17&&h<20?'happy_hour':h>=20?'night':h<5?'late_night':'afternoon';}
  // base: {agora:Date, clima:{max,min,chuva}|null, local:{lat,lng}}
  function contexto(base){var c=perfil.currentContext,ag=base.agora||new Date(),cl=base.clima;
    var auto=!cl?'sunny':cl.chuva?'rainy':cl.max>=31?'hot':cl.max<=20?'cold':'sunny';
    return {weather:c.weather||auto,dayOfWeek:c.dayOfWeek||DIAS[ag.getDay()],timeSlot:c.timeSlot||faixa(ag.getHours()),
      userLocation:c.userLocation||base.local||null,simulado:!!(c.weather||c.dayOfWeek||c.timeSlot)};}

  // ---------- 2. motor de pontuação ----------
  var PESOS={home:{afinidade:.35,contexto:.25,espacial:.25,vantagem:.15},radar:{afinidade:.20,contexto:.30,espacial:.35,vantagem:.15}};
  var NIVEL={'$':1,'$$':2,'$$$':3};
  function sig(x){return 1/(1+Math.exp(-x));}
  // 1) afinidade: tags x pesos implícitos (peso maior) + vibes explícitas (peso menor) + compatibilidade musical já calculada no app
  function pilarAfinidade(r,p,mot){var w=p.implicitBehaviorWeights,soma=0,n=0,maior=null;
    r.tags.forEach(function(t){var x=w[t];if(x){soma+=x;n++;if(!maior||x>w[maior]) maior=t;}});
    var imp=n?sig(soma/3-.5):.35; // sem histórico: neutro-baixo
    var vib=p.explicitPreferences.vibes,exp=vib.length?(r.tags.some(function(t){return t.indexOf('vibe:')===0&&vib.indexOf(t.slice(5))>=0;})?1:.15):.4;
    var partes=[[imp,.5],[exp,.3]];if(r.aff!=null) partes.push([r.aff/100,.2]);
    // cold start (sem gosto nem histórico): a popularidade do rolê entra no lugar da afinidade
    var frio=!Object.keys(w).length&&!vib.length&&r.aff==null;if(frio) partes=[[clamp01(Math.log10(r.fans+1)/5),.6],[.4,.4]];
    var tot=0,pt=0;partes.forEach(function(q){tot+=q[0]*q[1];pt+=q[1];});var s=tot/pt;
    // orçamento: penaliza lugar mais caro que o escolhido ou que o padrão clicado
    var bt=p.explicitPreferences.budgetTier,clicado=null,mx=0;['$','$$','$$$'].forEach(function(k){var x=w['ticket:'+k]||0;if(x>mx){mx=x;clicado=k;}});
    var ref=bt&&bt!=='all'?bt:clicado;if(ref&&NIVEL[r.ticket]>NIVEL[ref]){s*=Math.pow(.6,NIVEL[r.ticket]-NIVEL[ref]);mot.push([-.2,'Um pouco acima do seu orçamento']);}
    if(maior&&w[maior]>=3) mot.push([w[maior]/10,maior.indexOf('local:')===0?'Você curte esse lugar':maior.indexOf('vibe:')===0?'Bate com o que você mais abre ('+maior.slice(5)+')':'Bate com o que você mais abre ('+maior.split(':')[1]+')']);
    else if(exp===1) mot.push([.3,'Da vibe que você escolheu']);
    return clamp01(s);}
  // 2) contexto: clima e horário/dia
  function pilarContexto(r,c,mot){var m=1;
    if(c.weather==='rainy'||c.weather==='cold'){if(r.coberto) m*=1.4;else m*=.3;
      if(r.coberto) mot.push([.4,c.weather==='rainy'?'Lugar coberto, bom pra dia de chuva':'Lugar fechado, bom pra noite fria']);else mot.push([-.5,'Ao ar livre com '+(c.weather==='rainy'?'chuva':'frio')]);}
    else{if(r.arLivre){m*=1.3;mot.push([.3,c.weather==='hot'?'Área externa pra dia quente':'Área externa com tempo bom']);}if(r.diurno) m*=1.15;if(r.cardapio==='bar'&&c.weather==='hot') m*=1.1;}
    var fds=c.dayOfWeek==='fri'||c.dayOfWeek==='sat';
    if(c.timeSlot==='happy_hour'){if(r.cardapio==='bar'||r.boteco){m*=1.35;mot.push([.35,'Clima de happy hour']);}if(r.promo&&/double_drink|cupom_porcao/.test(r.promo.gatilho)) m*=1.15;if(r.balada) m*=.7;}
    else if(c.timeSlot==='night'||c.timeSlot==='late_night'){if(r.balada||r.fans>=20000){m*=fds?1.45:1.15;mot.push([.35,fds?'Noite de '+(c.dayOfWeek==='fri'?'sexta':'sábado')+' pede balada ou show':'Bom pra noite']);}
      if(c.timeSlot==='late_night'&&!r.balada) m*=.75;if(r.gastro&&!r.balada) m*=.85;}
    else if(c.timeSlot==='afternoon'){if(r.diurno||r.gastro) m*=1.3;if(r.balada) m*=.6;}
    return clamp01(.55*m);}
  // 3) fricção espacial (decaimento exponencial) + urgência
  function pilarEspacial(r,p,agora,sup,mot){var lam=r.grande?.06:(r.cardapio==='bar'||r.boteco?.5:.3),d=r.dist;
    var dec=Math.exp(-lam*d),max=p.explicitPreferences.maxDistanceKm||10;if(d>max&&!r.grande) dec*=.3;
    var urg=0;if(r.data){var min=(r.data-agora)/6e4;urg=min<=0&&min>-180?1:min<=120?.9:min<=720?.45:min<=4320?.2:.05;}
    if(urg>=.9) mot.push([sup==='radar'?.6:.4,urg===1?'Rolando agora':'Começa em menos de 2h']);
    if(d<=1.2) mot.push([.25,'Dá pra ir a pé']);else if(r.grande&&d>4) mot.push([.1,'Vale o deslocamento: evento grande']);
    var wu=sup==='radar'?.45:.3;return clamp01((1-wu)*dec+wu*urg);}
  // 4) vantagem do clube + prova social
  function pilarVantagem(r,p,mot){var w=p.implicitBehaviorWeights,s=.25,pr=r.promo;
    if(pr){var quer=p.explicitPreferences.advantageTriggers.indexOf(pr.gatilho)>=0||(w['promo:'+pr.gatilho]||0)>=3;
      // não destaca promo de bebida que a pessoa não consome (ex.: gin pra quem só clica em cerveja/gastronomia)
      var outra=pr.bebida&&['cerveja','gin','drinks'].some(function(b){return b!==pr.bebida&&(w['bebida:'+b]||0)>=3;})&&!(w['bebida:'+pr.bebida]>0);
      s=quer?1:outra?.15:.55;if(quer) mot.push([.45,pr.txt+' (vantagem que você curte)']);}
    if(r.trending){s=Math.min(1,s+.35);mot.push([.2,'Bombando: muita gente de olho']);}
    return clamp01(s);}
  function calculateRoleScore(r,p,c,sup,agora){sup=sup==='radar'?'radar':'home';p=p||perfil;var mot=[],W=PESOS[sup];
    var pil={afinidade:pilarAfinidade(r,p,mot),contexto:pilarContexto(r,c,mot),espacial:pilarEspacial(r,p,agora||new Date(),sup,mot),vantagem:pilarVantagem(r,p,mot)};
    var forte=forteDe(r);if(forte){pil.afinidade=1;mot.push([2,MOTIVO_FORTE[forte]]);}
    var s=0;for(var k in W) s+=W[k]*pil[k]; // média ponderada normalizada (os pesos somam 1)
    // relevância máxima: rolê da agenda, lugar/artista seguido ou de um rolê da agenda ficam sempre no topo (90 a 100)
    // senão, fadiga: cada vez que o rolê, o artista ou o lugar aparece e você não clica, ele perde um pouco
    var fad=forte?1:fadiga(r,p);s=forte?.9+.1*clamp01(s):clamp01(s)*fad;if(fad<.9) mot.push([-.1,'Você já viu algumas vezes e não abriu']);
    return {score:Math.round(100*clamp01(s)),forte:forte,fadiga:Math.round(fad*100)/100,pilares:pil,motivos:mot.filter(function(m){return m[0]>0;}).sort(function(a,b){return b[0]-a[0];}).slice(0,3).map(function(m){return m[1];}),alertas:mot.filter(function(m){return m[0]<0;}).map(function(m){return m[1];})};}

  // ---------- relevância máxima (agenda e quem você segue) ----------
  // o app informa: rolês da agenda; lugares e artistas seguidos ('segue') ou de rolês da agenda ('agenda')
  var fortes={eventos:{},locais:{},artistas:{}};
  function setFortes(f){fortes={eventos:f.eventos||{},locais:f.locais||{},artistas:f.artistas||{}};}
  var MOTIVO_FORTE={agenda:'Tá na sua agenda','artista:segue':'Você segue esse artista','local:segue':'Você segue esse lugar',
    'artista:agenda':'Artista de um rolê da sua agenda','local:agenda':'Mesmo lugar de um rolê da sua agenda'};
  function forteDe(r){if(fortes.eventos[r.id]) return 'agenda';var a=r.artKey&&fortes.artistas[r.artKey],l=r.venueKey&&fortes.locais[r.venueKey];
    if(a==='segue') return 'artista:segue';if(l==='segue') return 'local:segue';if(a) return 'artista:agenda';if(l) return 'local:agenda';return null;}
  // ---------- fadiga: exibido e ignorado perde relevância ----------
  // cada exibição sem clique tira ~3% do rolê e ~1% do artista e do lugar (em qualquer rolê deles): ~5% por vez; piso de 55%
  function fadiga(r,p){var x=(p||perfil).exposicao||{};
    var n=.03*(x['evento:'+r.id]||0)+.01*(r.artKey?x['artista:'+r.artKey]||0:0)+.01*(r.venueKey?x['local:'+r.venueKey]||0:0);
    return Math.max(.55,Math.exp(-n));}
  // fadiga só do lugar (para carrosséis de locais e promoções): ~1% por exibição de um rolê de lá, piso de 55%
  function fadigaLocal(k){var x=perfil.exposicao||{};return Math.max(.55,Math.exp(-.01*(x['local:'+k]||0)));}
  function chavesExpo(r){var k=['evento:'+r.id];if(r.artKey) k.push('artista:'+r.artKey);if(r.venueKey) k.push('local:'+r.venueKey);return k;}
  function registrarExibicao(r){if(!r) return;var x=perfil.exposicao;chavesExpo(r).forEach(function(k){x[k]=(x[k]||0)+1;});salvar();}

  // ---------- 3. aprendizado implícito ----------
  var DELTA={view_card:.5,open_details:3,click_menu_or_promo:5,convert_action:10};
  var aoMudar=null,timer=null;
  function trackUserInteraction(r,acao,extra){var d=DELTA[acao];if(!d||!r) return 0;var w=perfil.implicitBehaviorWeights;
    var tags=r.tags.filter(function(t){return t.indexOf('promo:')!==0&&t.indexOf('cardapio:')!==0;}).concat(['ticket:'+r.ticket]);
    if(acao==='click_menu_or_promo'&&extra) tags=tags.concat(extra); // ex.: ['promo:double_drink','bebida:cerveja']
    // clique rápido vale mais: abrir na 1ª vez que o rolê aparece dobra o peso; na 2ª, 1,5x; na 3ª, 1,33x…
    var mult=1;if(d>=3){var vezes=Math.max(1,perfil.exposicao['evento:'+r.id]||0);mult=1+1/vezes;
      chavesExpo(r).forEach(function(k){delete perfil.exposicao[k];});} // interagiu: zera a fadiga do rolê, do artista e do lugar
    tags.forEach(function(t){var peso=t.indexOf('local:')===0||t.indexOf('artista:')===0?.6:t.indexOf('ticket:')===0?.4:1;w[t]=Math.round(((w[t]||0)+d*mult*peso)*10)/10;});
    salvar();
    if(d>=3&&aoMudar){clearTimeout(timer);timer=setTimeout(aoMudar,350);} // reordena com calma as próximas recomendações
    return d;}
  function topPesos(n){var w=perfil.implicitBehaviorWeights;return Object.keys(w).filter(function(k){return w[k]>0&&k.indexOf('ticket:')!==0;}).sort(function(a,b){return w[b]-w[a];}).slice(0,n||8).map(function(k){return [k,w[k]];});}

  // ---------- 4a. destaque de cardápio ----------
  function destaquesCardapio(r,p,c){p=p||perfil;var w=p.implicitBehaviorWeights,itens=CARDAPIO[r.cardapio]||CARDAPIO.bar;
    var quer={};
    if(c.weather==='hot'||c.weather==='sunny'){quer.gelado=2;quer.calor=c.weather==='hot'?2.5:1.5;}
    if(c.weather==='cold'||c.weather==='rainy'){quer.quente=2.5;quer.frio=2;quer.chuva=c.weather==='rainy'?2:0;quer.vinho=1.5;}
    var gosto={}; // bebidas que vieram do seu histórico (o resto vem do momento)
    if(c.timeSlot==='happy_hour'){quer.happy_hour=2.5;quer.cerveja=1;}
    if(c.timeSlot==='late_night'){quer.madrugada=2.5;quer.combo=2;}
    if(c.timeSlot==='night') quer.noite=1.5;if(c.timeSlot==='afternoon') quer.tarde=2;
    if(p.explicitPreferences.vibes.indexOf('gastronomia')>=0||(w['vibe:gastronomia']||0)>=3){quer.comida=(quer.comida||0)+1.5;quer.gastronomia=1.5;}
    ['cerveja','gin','drinks','vinho'].forEach(function(b){if((w['bebida:'+b]||0)>=3){quer[b]=(quer[b]||0)+1.5;gosto[b]=1;}});
    var pb=perfilBebida(p);if(pb==='nao') itens=itens.filter(function(it){return !alcoolico(it.t);});else if(pb==='cafe'){quer.cafe=2;quer.comida=(quer.comida||0)+1;}
    var lista=itens.map(function(it){var s=0;it.t.forEach(function(t){s+=quer[t]||0;});if(pb==='bebe'&&alcoolico(it.t)) s+=1.5;return {item:it,s:s};}).sort(function(a,b){return b.s-a.s;});
    return lista.filter(function(x,i){return i===0||x.s>=lista[0].s*.6;}).slice(0,2).map(function(x){var it=x.item,por=it.t.filter(function(t){return quer[t];}).sort(function(a,b){return quer[b]-quer[a];})[0];
      if(/^(cerveja|gin|drinks)$/.test(por)&&!gosto[por]) por=c.timeSlot==='happy_hour'?'happy_hour':'noite';
      return {nome:it.n,preco:it.p,tags:it.t,porque:{calor:'pra dia quente',gelado:'bem gelado',happy_hour:'perfeito pro happy hour',quente:'pra esquentar',frio:'pra noite fria',chuva:'pra dia de chuva',vinho:'pra noite fria',madrugada:'pra madrugada',combo:'pra dividir',noite:'pra noite',tarde:'pra tarde',comida:'do jeito que você curte',gastronomia:'do jeito que você curte',cerveja:'que você curte',gin:'que você curte',drinks:'que você curte'}[por]||'destaque da casa'};});}

  // cardápio inteiro do lugar (a página do estabelecimento mostra os destaques primeiro)
  function cardapioCompleto(r){return (CARDAPIO[r.cardapio]||CARDAPIO.bar).map(function(it){return {nome:it.n,preco:it.p,tags:it.t};});}


  // ---------- 4c. perfil de consumo: bebe, prefere café/comida ou ainda não sabemos ----------
  function alcoolico(t){return t.some(function(x){return /^(cerveja|drinks|gin|vinho)$/.test(x);});}
  // declarado no perfil vale mais; senão, o motor deduz pelo que a pessoa abre e toca
  function perfilBebida(p){p=p||perfil;var e=p.explicitPreferences,w=p.implicitBehaviorWeights;
    if(e.bebe===true) return 'bebe';if(e.bebe===false) return 'nao';
    var d=0,c=0;Object.keys(w).forEach(function(k){if(k.indexOf('bebida:')===0) d+=w[k];});
    d+=.5*((w['vibe:boteco']||0)+(w['tipo:balada']||0))+(w['promo:double_drink']||0)+(w['promo:open_bar']||0);
    c=(w['consumo:cafe']||0)+(w['consumo:comida']||0)+.5*(w['vibe:gastronomia']||0)+(e.vibes.indexOf('gastronomia')>=0?3:0);
    if(d>=3&&d>=c) return 'bebe';if(c>=3&&c>d) return 'cafe';return 'neutro';}
  // ---------- 4d. sugestões de cardápio pro momento (Home): o que pedir agora, e onde ----------
  // lugares: [{k, r (descreverRole do lugar), dist}]; devolve até n itens, no máximo 1 por lugar
  function sugerirCardapio(lugares,p,c,n){p=p||perfil;var pb=perfilBebida(p),quente=c.weather==='hot'||c.weather==='sunny',frio=c.weather==='cold'||c.weather==='rainy';
    var fds=c.dayOfWeek==='sat'||c.dayOfWeek==='sun',tarde=c.timeSlot==='afternoon'||c.timeSlot==='happy_hour';
    var quer={};if(quente){quer.gelado=2;quer.calor=c.weather==='hot'?2.5:1.5;}if(frio){quer.quente=2.5;quer.frio=2;quer.chuva=c.weather==='rainy'?1.5:0;}
    if(c.timeSlot==='afternoon') quer.tarde=2;if(c.timeSlot==='happy_hour'){quer.happy_hour=2.5;}if(c.timeSlot==='night') quer.noite=1.5;if(c.timeSlot==='late_night'){quer.madrugada=2.5;quer.combo=1.5;}
    var out=[];
    lugares.forEach(function(L){var r=L.r,itens=CARDAPIO[r.cardapio]||CARDAPIO.bar,pr=r.promo,melhor=null;
      itens.forEach(function(it){var t=it.t,alc=alcoolico(t),s=0,mot=null;
        if(alc&&(pb==='nao'||pb==='cafe')) return; // não empurra bebida pra quem não bebe
        t.forEach(function(x){s+=quer[x]||0;});
        if(quente&&t.indexOf('quente')>=0) s-=2.5;if(frio&&t.indexOf('gelado')>=0) s-=2; // caldo no calor ou gelado no frio: não
        if(pb==='bebe'&&alc){s+=2.5;if(quente&&tarde&&t.indexOf('cerveja')>=0){s+=fds?2:1;mot=fds?'Fim de semana quente pede uma gelada':'Uma gelada pra tarde quente';}
          if(t.indexOf('combo')>=0||t.indexOf('grupo')>=0) s+=1;
          if(pr&&/double_drink|open_bar/.test(pr.gatilho)&&(!pr.bebida||t.indexOf(pr.bebida)>=0)){s+=2;mot=pr.txt;}}
        if(pb==='cafe'||pb==='nao'){if(t.indexOf('cafe')>=0){s+=tarde?3:1.5;mot=quente?'Pra refrescar a tarde':tarde?'Pro seu café da tarde':'Um café quentinho';}else if(t.indexOf('comida')>=0) s+=1;}
        if(pb==='neutro'&&alc) s-=.5; // sem saber se bebe: não começa pela bebida
        if(!mot) mot=quer.calor&&t.indexOf('gelado')>=0?'Bem gelado pro calor':frio&&t.indexOf('quente')>=0?'Pra esquentar':c.timeSlot==='happy_hour'&&t.indexOf('happy_hour')>=0?'Clima de happy hour':c.timeSlot==='late_night'&&t.indexOf('madrugada')>=0?'Pra madrugada':'Combina com agora';
        s*=Math.exp(-.22*Math.max(0,L.dist-.5)); // perto pesa mais
        if(!melhor||s>melhor.s) melhor={k:L.k,nome:it.n,preco:it.p,tags:t,s:s,motivo:mot,alcool:alc};});
      if(melhor&&melhor.s>0) out.push(melhor);});
    var vistos={};return out.sort(function(a,b){return b.s-a.s;}).filter(function(x){if(vistos[x.nome]) return false;vistos[x.nome]=1;return true;}).slice(0,n||6);}
  // título da seção na Home, no tom do momento
  function tituloSugestoes(p,c){var pb=perfilBebida(p),quente=c.weather==='hot'||c.weather==='sunny',frio=c.weather==='cold'||c.weather==='rainy',fds=c.dayOfWeek==='sat'||c.dayOfWeek==='sun';
    if(pb==='bebe'){if(c.timeSlot==='late_night') return 'Pra fechar a noite';if(frio) return 'Pra esquentar o rolê';if(c.timeSlot==='night') return 'Pra brindar hoje';return quente?(fds?'Uma gelada pro fim de semana':'Uma gelada pra tarde quente'):'Pro happy hour';}
    if(pb==='cafe'||pb==='nao'){if(c.timeSlot==='afternoon'||c.timeSlot==='happy_hour') return quente?'Pra refrescar a tarde':'Pro seu café da tarde';return frio?'Pra esquentar o dia':'Pra comer bem hoje';}
    return frio?'Pra esquentar agora':quente?'Pra refrescar agora':'Pra pedir agora';}

  // ---------- 4b. vitrine de afiliados "Prepare-se para esse rolê" ----------
  var AFILIADOS={
    festival:[{n:'Capa de chuva',p:39,t:['chuva']},{n:'Pochete antifurto',p:59,t:[]},{n:'Power bank',p:99,t:[]},{n:'Protetor solar',p:45,t:['sol','dia']}],
    balada:[{n:'Protetor auricular',p:89,t:[]},{n:'Shoulder bag',p:79,t:[]},{n:'Power bank',p:79,t:[]}],
    bar:[{n:'Copo térmico',p:69,t:['calor']},{n:'Cooler 12 latas',p:129,t:['calor']},{n:'Guarda-chuva',p:49,t:['chuva']}],
    sertanejo:[{n:'Chapéu country',p:89,t:[]},{n:'Bota texana',p:249,t:[]},{n:'Cinto country',p:69,t:[]}]};
  // festival só quando é festival ou evento grande ao ar livre; show grande em lugar fechado vai pra balada/show
  function categoriaPreRole(r){if(/festival/i.test(r.nome||'')||(r.arLivre&&(r.grande||r.fans>=20000))) return 'festival';if(r.vibe==='sertanejo') return 'sertanejo';
    if(r.balada||r.grande||(r.hora>=21&&r.fans>=20000)) return 'balada';return 'bar';}
  var TITULO_CAT={festival:'Festival / ao ar livre',balada:'Balada / show noturno',bar:'Esquenta / bar',sertanejo:'Sertanejo / rodeio'};
  function vitrineAfiliados(r,c){var cat=categoriaPreRole(r),it=AFILIADOS[cat].slice();
    var temChuva=c.weather==='rainy',sol=(c.weather==='sunny'||c.weather==='hot')&&r.diurno;
    it.sort(function(a,b){var sa=(temChuva&&a.t.indexOf('chuva')>=0?2:0)+(sol&&a.t.indexOf('sol')>=0?2:0)+(c.weather==='hot'&&a.t.indexOf('calor')>=0?1:0)-(!temChuva&&a.t.indexOf('chuva')>=0?3:0)-(!sol&&a.t.indexOf('sol')>=0?3:0),
      sb=(temChuva&&b.t.indexOf('chuva')>=0?2:0)+(sol&&b.t.indexOf('sol')>=0?2:0)+(c.weather==='hot'&&b.t.indexOf('calor')>=0?1:0)-(!temChuva&&b.t.indexOf('chuva')>=0?3:0)-(!sol&&b.t.indexOf('sol')>=0?3:0);return sb-sa;});
    return {categoria:cat,titulo:TITULO_CAT[cat],itens:it.slice(0,3)};}

  // ---------- preferências explícitas ----------
  function setVibes(v){perfil.explicitPreferences.vibes=v.filter(function(x){return VIBES.indexOf(x)>=0;});semearImplicito();salvar();}
  function setPref(k,v){perfil.explicitPreferences[k]=v;salvar();}
  function setContexto(k,v){perfil.currentContext[k]=v||null;salvar();}
  function zerar(){perfil.implicitBehaviorWeights={};perfil.exposicao={};salvar();}
  return {perfil:perfil,VIBES:VIBES,GATILHOS:GATILHOS,descreverRole:descreverRole,contexto:contexto,calculateRoleScore:calculateRoleScore,
    trackUserInteraction:trackUserInteraction,destaquesCardapio:destaquesCardapio,sugerirCardapio:sugerirCardapio,tituloSugestoes:tituloSugestoes,perfilBebida:perfilBebida,alcoolico:alcoolico,cardapioCompleto:cardapioCompleto,vitrineAfiliados:vitrineAfiliados,
    setVibes:setVibes,registrarExibicao:registrarExibicao,setFortes:setFortes,fadiga:fadiga,fadigaLocal:fadigaLocal,setPref:setPref,setContexto:setContexto,zerar:zerar,topPesos:topPesos,aoMudar:function(fn){aoMudar=fn;},PESOS:PESOS};
})();
