// Puente de la pantalla Agentes: guarda órdenes y cambios de configuración en GitHub y larga una vuelta.
// Necesita en Vercel: GITHUB_TOKEN (token con permiso de escritura en contenidos y Actions de este repo).
// Si existe MESA_TOKEN, el pedido tiene que traer la misma clave (header X-Mesa-Token).
const REPO = process.env.GITHUB_REPO || 'Alvarorfontana/centro-informacion';
const RAMA = process.env.GITHUB_RAMA || 'main';
const GH = 'https://api.github.com';

async function gh(path, opts = {}) {
  const r = await fetch(GH + path, { ...opts, headers: { 'Authorization': 'Bearer ' + process.env.GITHUB_TOKEN,
    'Accept': 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'centro-informacion' } });
  const t = await r.text();
  if (!r.ok) throw new Error('GitHub ' + r.status + ': ' + t.slice(0, 200));
  return t ? JSON.parse(t) : {};
}
async function leerJSON(ruta) {
  const f = await gh(`/repos/${REPO}/contents/${ruta}?ref=${RAMA}`);
  return { sha: f.sha, datos: JSON.parse(Buffer.from(f.content, 'base64').toString('utf8')) };
}
async function guardarJSON(ruta, datos, sha, mensaje) {
  const content = Buffer.from(JSON.stringify(datos, null, 2) + '\n', 'utf8').toString('base64');
  return gh(`/repos/${REPO}/contents/${ruta}`, { method: 'PUT', body: JSON.stringify({ message: mensaje, content, sha, branch: RAMA }) });
}
const limpiar = (s, n) => String(s || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Método no permitido.' });
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) return res.status(403).json({ ok: false, error: 'Origen no autorizado.' }); } catch { return res.status(403).json({ ok: false, error: 'Origen no válido.' }); } }
  if (process.env.MESA_TOKEN && String(req.headers['x-mesa-token'] || '') !== process.env.MESA_TOKEN)
    return res.status(401).json({ ok: false, code: 'TOKEN_REQUIRED', error: 'Falta la clave de la mesa o es incorrecta.' });
  if (!process.env.GITHUB_TOKEN)
    return res.status(503).json({ ok: false, code: 'SIN_GITHUB', error: 'Falta GITHUB_TOKEN en Vercel (Settings → Environment Variables).' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    if (b.accion === 'orden') {
      const texto = limpiar(b.texto, 500);
      if (texto.length < 5) return res.status(400).json({ ok: false, error: 'La orden está vacía.' });
      const { sha, datos } = await leerJSON('agentes/ordenes.json');
      const o = { id: Date.now().toString(36), texto, para: limpiar(b.para, 40) || 'todos', desde: new Date().toISOString().slice(0, 10),
                  hasta: /^\d{4}-\d{2}-\d{2}$/.test(b.hasta || '') ? b.hasta : '', activa: true };
      datos.ordenes = [...(datos.ordenes || []), o].slice(-40);
      await guardarJSON('agentes/ordenes.json', datos, sha, 'Orden del director: ' + texto.slice(0, 60));
      return res.json({ ok: true, orden: o });
    }
    if (b.accion === 'quitar-orden') {
      const { sha, datos } = await leerJSON('agentes/ordenes.json');
      datos.ordenes = (datos.ordenes || []).filter((o) => o.id !== b.id);
      await guardarJSON('agentes/ordenes.json', datos, sha, 'Orden retirada');
      return res.json({ ok: true });
    }
    if (b.accion === 'prender' || b.accion === 'cupos') {
      const { sha, datos } = await leerJSON('agentes/config.json');
      if (b.accion === 'prender') {
        const a = (datos.agentes || []).find((x) => x.id === b.id);
        if (!a) return res.status(404).json({ ok: false, error: 'No existe ese agente.' });
        a.prendido = !!b.valor;
        await guardarJSON('agentes/config.json', datos, sha, `${a.nombre}: ${a.prendido ? 'prendido' : 'apagado'}`);
      } else {
        for (const k of Object.keys(datos.cupos || {})) {
          const v = parseInt((b.cupos || {})[k], 10);
          if (v >= 0 && v <= 20) datos.cupos[k] = v;
        }
        await guardarJSON('agentes/config.json', datos, sha, 'Cupos de la redacción automática');
      }
      return res.json({ ok: true });
    }
    if (b.accion === 'correr') {
      await gh(`/repos/${REPO}/actions/workflows/redaccion.yml/dispatches`, { method: 'POST', body: JSON.stringify({ ref: RAMA }) });
      return res.json({ ok: true, aviso: 'La vuelta arrancó. Tarda entre 10 y 30 minutos.' });
    }
    return res.status(400).json({ ok: false, error: 'Acción desconocida.' });
  } catch (e) {
    return res.status(502).json({ ok: false, error: String(e.message || e).slice(0, 300) });
  }
};
