// Montaje de video dentro de la Central. Usa el módulo DF Montaje (repo df-montaje):
// POST {url}  -> GitHub baja el video (workflow "Bajar video" de df-montaje)
// GET         -> videos bajados y si hay alguno en curso
// GET ?id=N   -> link temporal para abrir o descargar ese video
//
// Variables en Vercel (proyecto de la Central):
//   GITHUB_TOKEN  token de GitHub con acceso a df-montaje (Contents y Actions, lectura y escritura)
//   MESA_TOKEN    (si ya está cargada) la misma clave de la mesa
//   MONTAJE_REPO  (opcional) por defecto Alvarorfontana/df-montaje

const REPO = process.env.MONTAJE_REPO || 'Alvarorfontana/df-montaje';

function gh(path, opts = {}) {
  return fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'central-de-noticias',
      ...(opts.headers || {}),
    },
  });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) return res.status(403).json({ ok: false, error: 'Origen no autorizado.' }); } catch { return res.status(403).json({ ok: false, error: 'Origen no válido.' }); } }
  const mesaToken = process.env.MESA_TOKEN;
  if (mesaToken && String(req.headers['x-mesa-token'] || '') !== mesaToken) {
    return res.status(401).json({ ok: false, code: 'TOKEN_REQUIRED', error: 'Falta la clave de la mesa o es incorrecta.' });
  }
  if (!process.env.GITHUB_TOKEN) return res.status(500).json({ ok: false, error: 'Falta cargar GITHUB_TOKEN en Vercel (proyecto de la Central).' });

  try {
    if (req.method === 'POST') {
      const url = String((req.body && req.body.url) || '').trim();
      if (!/^https?:\/\/\S+$/.test(url) || url.length > 500) return res.status(400).json({ ok: false, error: 'El link no es válido.' });
      const r = await gh('/actions/workflows/bajar.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { url } }) });
      if (!r.ok) return res.status(502).json({ ok: false, error: 'GitHub no aceptó el pedido (' + r.status + ').' });
      return res.status(200).json({ ok: true });
    }
    if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Método no permitido.' });

    if (req.query.id) {
      const r = await gh(`/releases/assets/${encodeURIComponent(req.query.id)}`, { headers: { Accept: 'application/octet-stream' }, redirect: 'manual' });
      const link = r.headers.get('location');
      if (!link) return res.status(404).json({ ok: false, error: 'No encontré el video.' });
      return res.status(200).json({ ok: true, link });
    }

    const [rel, runs] = await Promise.all([
      gh('/releases/tags/bajados').then((r) => (r.ok ? r.json() : { assets: [] })),
      gh('/actions/workflows/bajar.yml/runs?per_page=5').then((r) => (r.ok ? r.json() : { workflow_runs: [] })),
    ]);
    const videos = (rel.assets || [])
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((a) => ({ id: a.id, nombre: a.name, mb: +(a.size / 1e6).toFixed(1), fecha: a.created_at }));
    const corridas = (runs.workflow_runs || []).map((r) => ({ estado: r.status, resultado: r.conclusion, fecha: r.created_at }));
    return res.status(200).json({ ok: true, videos, corridas });
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'No se pudo conectar con GitHub.' });
  }
}
