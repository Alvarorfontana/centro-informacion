// Línea del día: el director le da órdenes al jefe de redacción y los gestores sacan las notas.
// POST {accion:'orden', orden, prioridades, menu}  → el jefe reordena las prioridades y responde.
// POST {accion:'nota', tema, enfoque}               → busca material fresco, escribe la nota y trae foto.
// Usa IA gratuita (Groq, Gemini, OpenRouter o Pollinations). No usa el plan de Claude.

const BLOQUEADOS = ['lapoliticaonline.com', 'lapoliticaonline.com.ar']; // LPO nunca es fuente

function firmaPara(texto) {
  const t = texto.toLowerCase();
  if (/(econom|inflaci|d[oó]lar|fmi|salari|precio|tarifa|bolsillo|industria|energ|combustib|campo|agro|bonos|reservas)/.test(t)) return 'Ramiro De la Puente';
  if (/(mercosur|brasil|lula|eeuu|estados unidos|trump|guerra|internacional|pro tempore|cumbre|latinoam|migra|pj|peron|kicillof|milei|gobern|senado|diputad|elecci|massa|ministr)/.test(t)) return 'Emilio Lahitte';
  return 'Redacción Federal';
}

function seccionPara(texto) {
  const t = texto.toLowerCase();
  if (/(econom|inflaci|d[oó]lar|fmi|salari|precio|tarifa|bolsillo|industria|energ|combustib|bonos|reservas)/.test(t)) return 'Economía';
  if (/(mercosur|brasil|lula|eeuu|estados unidos|trump|guerra|internacional|pro tempore|cumbre|latinoam|china|europa)/.test(t)) return 'Internacional';
  if (/(cine|cultura|libro|teatro|m[uú]sica)/.test(t)) return 'Cultura';
  return 'Argentina';
}

async function ia(prompt, temperatura) {
  const json = { type: 'json_object' };
  const compatible = async (url, clave, modelos, nombre) => {
    for (const modelo of modelos) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + clave }, body: JSON.stringify({ model: modelo, temperature: temperatura, response_format: json, messages: [{ role: 'user', content: prompt }] }) });
        if (!r.ok) continue;
        const d = await r.json();
        const t = (((d.choices || [])[0] || {}).message || {}).content || '';
        if (t) return { texto: t, ia: nombre };
      } catch {}
    }
    return null;
  };
  let out = null;
  if (process.env.GROQ_API_KEY) out = await compatible('https://api.groq.com/openai/v1/chat/completions', process.env.GROQ_API_KEY, ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'], 'Groq');
  if (!out && process.env.GEMINI_API_KEY) {
    for (const modelo of ['gemini-flash-latest', 'gemini-flash-lite-latest']) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: temperatura, responseMimeType: 'application/json' } }) });
        if (!r.ok) continue;
        const d = await r.json();
        const t = ((((d.candidates || [])[0] || {}).content || {}).parts || []).map(p => p.text || '').join('');
        if (t) { out = { texto: t, ia: 'Gemini' }; break; }
      } catch {}
    }
  }
  if (!out && process.env.OPENROUTER_API_KEY) out = await compatible('https://openrouter.ai/api/v1/chat/completions', process.env.OPENROUTER_API_KEY, ['openrouter/free'], 'OpenRouter');
  if (!out) out = await compatible('https://text.pollinations.ai/openai', 'x', ['openai'], 'IA de respaldo');
  if (!out) throw new Error('La IA no respondió. Probá de nuevo en un minuto.');
  const m = String(out.texto).match(/\{[\s\S]*\}/);
  return { j: JSON.parse(m ? m[0] : out.texto), ia: out.ia };
}

function limpiar(t) {
  const ent = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return String(t || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&([a-z]+);/gi, (m, n) => ent[n.toLowerCase()] || m)
    .replace(/\s+/g, ' ').trim();
}

async function traer(url, ms) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms || 8000);
  try {
    const r = await fetch(url, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CentralDeNoticias-DiarioFederal/1.0)' } });
    if (!r.ok) return null;
    return { html: (await r.text()).slice(0, 1500000), url: r.url };
  } catch { return null; } finally { clearTimeout(t); }
}

// Material fresco: Bing Noticias (enlaces directos al medio) y, de respaldo, Google Noticias. Últimos días, Argentina.
function deBing(x) {
  const link = limpiar((x.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
  let url = link; try { const u = new URL(link); url = u.searchParams.get('url') || link; } catch {}
  let web = ''; try { web = new URL(url).hostname.replace(/^www\./, ''); } catch {}
  return { titulo: limpiar((x.match(/<title>([\s\S]*?)<\/title>/) || [])[1]), url, web,
    fecha: limpiar((x.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]),
    medio: limpiar((x.match(/<News:Source>([\s\S]*?)<\/News:Source>/i) || [])[1]) || web };
}
function deGoogle(x) {
  return { titulo: limpiar((x.match(/<title>([\s\S]*?)<\/title>/) || [])[1]),
    url: limpiar((x.match(/<link>([\s\S]*?)<\/link>/) || [])[1]),
    fecha: limpiar((x.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]),
    medio: limpiar((x.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1]),
    web: ((x.match(/<source url="([^"]+)"/) || [])[1] || '') };
}
async function buscar(tema) {
  const q = encodeURIComponent(tema);
  const [bing, google] = await Promise.all([
    traer(`https://www.bing.com/news/search?q=${q}&format=rss&setlang=es-AR&cc=AR&qft=interval%3d%227%22`, 8000),
    traer(`https://news.google.com/rss/search?q=${encodeURIComponent(tema + ' when:3d')}&hl=es-419&gl=AR&ceid=AR:es-419`, 8000)
  ]);
  const items = [
    ...(bing ? bing.html.split('<item>').slice(1).map(deBing) : []),
    ...(google ? google.html.split('<item>').slice(1).map(deGoogle) : [])
  ];
  const vistos = new Set();
  return items.filter(i => {
    if (!i.titulo || !i.url) return false;
    if (BLOQUEADOS.some(b => (i.web + i.url).includes(b)) || /la pol[ií]tica online/i.test(i.medio)) return false;
    const k = i.titulo.toLowerCase().slice(0, 50); if (vistos.has(k)) return false; vistos.add(k); return true;
  }).slice(0, 8);
}

// Lee la nota original (si el enlace se deja abrir) y saca texto y foto.
async function leer(item) {
  const r = await traer(item.url, 7000);
  if (!r) return item;
  let html = r.html;
  const meta = n => { const m = html.match(new RegExp('<meta[^>]+(?:property|name)=["\']' + n + '["\'][^>]*>', 'i')); const c = m && m[0].match(/content=["']([^"']*)["']/i); return c ? limpiar(c[1]) : ''; };
  let foto = meta('og:image');
  // Muchos medios ponen su logo como og:image (Infobae, por ejemplo): eso no es una foto.
  if (foto && (!/^https:\/\//i.test(foto) || /logo|default|placeholder|fallback|favicon|sprite|brand|share[-_]?image|og[-_]?image|\.svg(\?|$)/i.test(foto))) foto = '';
  html = html.replace(/<(script|style|noscript|svg|nav|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ');
  const zona = (html.match(/<article[\s\S]*?<\/article>/i) || [html])[0];
  const texto = (zona.match(/<p[\s>][\s\S]*?<\/p>/gi) || []).map(limpiar).filter(p => p.length > 40).join('\n').slice(0, 3500);
  return { ...item, url: r.url || item.url, texto, foto };
}

function promptJefe(b) {
  return `Sos el jefe de redacción de Diario Federal, un medio argentino federal. El director te da la línea del día y vos ordenás la agenda.

Línea editorial fija: la economía es el eje, mirada desde el bolsillo de la gente; el peronismo (PJ) está todos los días; lo que pasa en las provincias va antes que lo porteño; lo internacional lejano va después; nada de espectáculos ni estilo de vida.

Prioridades actuales (en orden): ${JSON.stringify(b.prioridades || [])}
Temas que propusieron hoy los agentes: ${JSON.stringify((b.menu || []).slice(0, 15))}

Orden del director: "${String(b.orden || '').slice(0, 800)}"

Aplicá la orden: sumá, sacá o reordená temas. Lo que el director pide manda. Máximo 8 prioridades.
Para cada una escribí "tema" (corto, buscable en noticias, p. ej. "Cumbre Mercosur presidencia pro tempore Argentina") y "enfoque" (qué tiene que responder la nota: datos, antecedentes, contradicciones, qué queda pendiente).
"sacar" = lista de temas que el director pidió escribir ya (si dice "sacá", "escribí", "haceme la nota" o similar; si no, vacía).
"respuesta" = una o dos oraciones, en castellano rioplatense, confirmando lo que hiciste.
Respondé SOLO JSON: {"respuesta":"...","prioridades":[{"tema":"...","enfoque":"..."}],"sacar":["..."]}`;
}

function promptNota(tema, enfoque, material, hoy) {
  const fuentes = material.map((m, i) => `[${i + 1}] ${m.medio || ''} · ${m.fecha || ''} · ${m.titulo}\nURL: ${m.url}\n${m.texto || '(solo título)'}`).join('\n\n');
  return `Sos periodista de Diario Federal. Escribí una nota periodística de análisis sobre: "${tema}".
Enfoque pedido: ${enfoque || 'explicar qué pasó, por qué importa y qué queda abierto'}.
Fecha de hoy: ${hoy}.

No es una nota neutral de agencia: es periodismo con mirada crítica, pero NO de opinión. La mirada crítica sale de los datos:
- Contrastá lo que dicen los protagonistas con los hechos y las cifras de las fuentes.
- Marcá contradicciones, promesas anteriores, antecedentes y lo que nadie explicó.
- Explicá qué significa para la gente y para las provincias.
- Indicá siempre el período de los datos (desde cuándo, hasta cuándo).
- Sin adjetivos de opinión ni frases del tipo "es lamentable" o "sin dudas". Nada inventado: solo lo que está en las fuentes.

Formato:
- Prosa, sin listas ni tablas. Entre 550 y 760 palabras.
- Estructura: introducción con el hecho, desarrollo, explicación con datos y antecedentes, cierre periodístico (qué viene, qué queda pendiente).
- Cada dato atribuido, con la fuente como hipervínculo dentro del texto: <a href="URL">nombre del medio</a>. Usá las URL tal cual.
- Citas textuales solo si están en las fuentes.
- Volanta de 1 a 3 palabras. Título informativo de hasta 90 caracteres, en mayúscula y minúscula. Bajada de una o dos oraciones.
- HTML simple: solo <p>, <strong>, <a>, <blockquote>. Sin comentarios tuyos, sin repetir título en el cuerpo.

Fuentes:
${fuentes}

Respondé SOLO JSON: {"volanta":"...","titulo":"...","bajada":"...","cuerpo_html":"<p>...</p>","epigrafe":"qué muestra la foto, en una línea"}`;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Método no permitido.' }); }
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) return res.status(403).json({ ok: false, error: 'Origen no autorizado.' }); } catch { return res.status(403).json({ ok: false }); } }
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    if (b.accion === 'orden') {
      if (!String(b.orden || '').trim()) return res.status(400).json({ ok: false, error: 'Escribí la orden.' });
      const { j, ia: cual } = await ia(promptJefe(b), 0.3);
      const pr = (Array.isArray(j.prioridades) ? j.prioridades : []).filter(p => p && p.tema).slice(0, 8).map(p => ({ tema: String(p.tema).slice(0, 160), enfoque: String(p.enfoque || '').slice(0, 400) }));
      return res.status(200).json({ ok: true, ia: cual, respuesta: String(j.respuesta || 'Listo.'), prioridades: pr, sacar: (Array.isArray(j.sacar) ? j.sacar : []).map(String).slice(0, 3) });
    }
    if (b.accion === 'nota') {
      const tema = String(b.tema || '').slice(0, 200).trim();
      if (!tema) return res.status(400).json({ ok: false, error: 'Falta el tema.' });
      const encontrados = await buscar(tema);
      if (!encontrados.length) return res.status(404).json({ ok: false, error: 'No encontré noticias de los últimos tres días sobre ese tema. Probá con otras palabras.' });
      const leidos = await Promise.all(encontrados.slice(0, 5).map(leer));
      const material = [...leidos, ...encontrados.slice(5)];
      const hoy = new Date().toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: 'numeric', month: 'long', year: 'numeric' });
      const { j, ia: cual } = await ia(promptNota(tema, b.enfoque, material, hoy), 0.4);
      if (!j.cuerpo_html) throw new Error('La IA no devolvió el texto. Probá de nuevo.');
      // Opciones de foto para que elija el director: primero libres (Wikimedia), después las de los medios
      const repetidas = {}; leidos.forEach(m => { if (m.foto) repetidas[m.foto] = (repetidas[m.foto] || 0) + 1; });
      const deMedios = leidos.filter(m => m.foto && repetidas[m.foto] === 1).map(m => ({ url: m.foto, fuente: m.medio, credito: 'Foto: ' + (m.medio || 'gentileza'), libre: false }));
      let libres = [];
      try { const o = require('./ordenar.js'); const txt = (j.titulo || tema) + '. ' + (j.bajada || '') + '. ' + j.cuerpo_html; libres = await o.juntarFotos(o.busquedasDesde(j.titulo || tema, j.bajada || '', j.cuerpo_html), o.genericas(txt)); } catch {}
      const vistas = new Set(); const fotos = [...libres, ...deMedios].filter(f => f.url && !vistas.has(f.url) && vistas.add(f.url)).slice(0, 20);
      return res.status(200).json({
        ok: true, ia: cual,
        nota: { volanta: j.volanta || '', titulo: j.titulo || tema, bajada: j.bajada || '', cuerpo_html: j.cuerpo_html, epigrafe: j.epigrafe || '', firma: firmaPara(tema + ' ' + (b.enfoque || '')), seccion: seccionPara(tema + ' ' + (b.enfoque || '')), fotos, fuentes: material.map(m => ({ medio: m.medio, titulo: m.titulo, url: m.url, fecha: m.fecha })) }
      });
    }
    return res.status(400).json({ ok: false, error: 'Acción desconocida.' });
  } catch (e) {
    return res.status(502).json({ ok: false, error: e.message || 'Algo falló. Probá de nuevo.' });
  }
};

module.exports.config = { maxDuration: 60 };

// Fotos de la web para elegir a mano: las de las notas de medios sobre lo buscado,
// o las de una página (p. ej. el sitio de la empresa) si se pega su enlace.
const noEsFoto = /logo|icon|sprite|placeholder|default|avatar|banner|pixel|\.svg|\.gif/i;
module.exports.fotosWeb = async function (consulta) {
  if (/^https:\/\//i.test(consulta)) {
    let host = ''; try { host = new URL(consulta).hostname; } catch { return []; }
    if (!/[a-z]/i.test(host.split('.').pop() || '') || !host.includes('.') || /\.(local|internal)$/i.test(host) || BLOQUEADOS.some(b => host.endsWith(b))) return [];
    const r = await traer(consulta, 9000);
    if (!r) return [];
    const urls = [];
    for (const m of r.html.matchAll(/<meta[^>]+(?:og:image|twitter:image)[^>]*>|<img\b[^>]*>/gi)) {
      const v = (m[0].match(/\s(?:content|data-src|src)=["']([^"']+)["']/i) || [])[1];
      if (!v) continue;
      try { const u = new URL(v.replace(/&amp;/g, '&'), r.url).href; if (u.startsWith('https:') && !noEsFoto.test(u) && !urls.includes(u)) urls.push(u); } catch {}
    }
    const de = host.replace(/^www\./, '');
    return urls.slice(0, 16).map(url => ({ url, fuente: de, descripcion: de, credito: 'Foto: ' + de, libre: false }));
  }
  const rss = await traer('https://www.bing.com/news/search?q=' + encodeURIComponent(consulta) + '&format=rss&setlang=es-AR&cc=AR', 8000);
  if (!rss) return [];
  const items = rss.html.split('<item>').slice(1).map(deBing).filter(i => i.url && !BLOQUEADOS.some(b => (i.web + i.url).includes(b))).slice(0, 10);
  const leidos = await Promise.all(items.map(leer));
  const vistas = new Set();
  return leidos.filter(m => m.foto && !vistas.has(m.foto) && vistas.add(m.foto))
    .map(m => ({ url: m.foto, fuente: m.medio, descripcion: m.medio + ' · ' + m.titulo, credito: 'Foto: ' + (m.medio || 'gentileza'), libre: false }));
};
