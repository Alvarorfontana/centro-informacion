// Navegación común de la Central. En el celular agrega una barra fija abajo con lo principal
// (Hoy · Línea · Mesa · Redactor · Más) y ordena los botones de la Mesa. No saca nada: solo agrega.
(function () {
  if (window.top !== window) return; // dentro del panel de la Central ya hay menú
  var aqui = location.pathname.split('/').pop() || 'index.html';
  var principales = [
    ['index.html#edicion', 'Hoy', '📰', 'index.html'],
    ['linea.html', 'Línea', '🎤', 'linea.html'],
    ['mesa-redaccion-operativa.html', 'Mesa', '🗂️', 'mesa-redaccion-operativa.html'],
    ['redactor.html', 'Redactor', '✍️', 'redactor.html'],
    ['editor/index.html', 'Video', '🎬', 'editor']
  ];
  var otras = [['montaje.html', '🎬 Montaje de video'], ['pj.html', 'Partido Justicialista'], ['mundo.html', 'Mundo'], ['boletin.html', 'Boletín Oficial'], ['datos.html', 'Datos abiertos'], ['tablero-indec.html', 'Tablero INDEC'], ['agentes.html', 'Agentes'], ['index.html#mapa', 'Mapa'], ['vigia.html', 'Vigía de copias'], ['centro-mando.html', 'Tablero general'], ['https://www.diariofederal.com.ar/admin/', 'Administrador del diario ↗']];

  // 1) "Línea" en el menú de arriba de todas las pantallas
  document.querySelectorAll('nav[aria-label="Pantallas de la Central"]').forEach(function (nav) {
    if (nav.querySelector('a[href="linea.html"]')) return;
    var hoy = nav.querySelector('a[href^="index.html#edicion"]');
    var a = document.createElement('a'); a.href = 'linea.html'; a.textContent = 'Línea';
    if (hoy && hoy.nextSibling) nav.insertBefore(a, hoy.nextSibling); else nav.prepend(a);
  });

  // "Montaje" en el menú de arriba de todas las pantallas
  document.querySelectorAll('nav[aria-label="Pantallas de la Central"]').forEach(function (nav) {
    if (nav.querySelector('a[href="montaje.html"]')) return;
    var red = nav.querySelector('a[href="redactor.html"]');
    var a = document.createElement('a'); a.href = 'montaje.html'; a.textContent = 'Montaje';
    if (red && red.nextSibling) nav.insertBefore(a, red.nextSibling); else nav.appendChild(a);
  });

  document.querySelectorAll('nav[aria-label="Pantallas de la Central"]').forEach(function (nav) {
    if (nav.querySelector('a[href="boletin.html"]')) return;
    var a = document.createElement('a'); a.href = 'boletin.html'; a.textContent = 'Boletín'; nav.appendChild(a);
  });

  // "INDEC" en el menú de arriba de todas las pantallas
  document.querySelectorAll('nav[aria-label="Pantallas de la Central"]').forEach(function (nav) {
    if (nav.querySelector('a[href="tablero-indec.html"]')) return;
    var d = nav.querySelector('a[href="datos.html"]');
    var a = document.createElement('a'); a.href = 'tablero-indec.html'; a.textContent = 'INDEC';
    if (d && d.nextSibling) nav.insertBefore(a, d.nextSibling); else nav.appendChild(a);
  });

  var css = document.createElement('style');
  css.textContent =
    '.df-barra,.df-hoja{display:none}' +
    '@media(max-width:820px){' +
    'body{padding-bottom:72px!important}' +
    '.df-barra{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:9999;background:#fff;border-top:1px solid #E2E8F0;box-shadow:0 -4px 16px rgba(15,23,42,.06);padding:6px 4px calc(6px + env(safe-area-inset-bottom))}' +
    '.df-barra a,.df-barra button{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;font:600 11px Inter,system-ui,sans-serif;color:#64748B;text-decoration:none;background:none;border:0;padding:4px 0;cursor:pointer}' +
    '.df-barra span{font-size:20px;line-height:1}' +
    '.df-barra .activo{color:#1D4ED8}' +
    '.df-hoja{position:fixed;inset:0;z-index:10000;background:rgba(15,23,42,.35);display:none;align-items:flex-end}' +
    '.df-hoja.abierta{display:flex}' +
    '.df-hoja div{background:#fff;width:100%;border-radius:18px 18px 0 0;padding:10px 0 calc(16px + env(safe-area-inset-bottom))}' +
    '.df-hoja a{display:block;padding:14px 22px;font:600 16px Inter,system-ui,sans-serif;color:#0F172A;text-decoration:none;border-bottom:1px solid #F1F5F9}' +
    'nav[aria-label="Pantallas de la Central"]{display:none!important}' +
    // Mesa: en el celular, solo "Nueva nota" a la vista; el resto en "Más acciones"
    'body.df-mesa .header-actions>*:not(#newNote):not(#dfMasAcc){display:none!important}' +
    'body.df-mesa.df-acc .header-actions>*{display:inline-flex!important}' +
    'body.df-mesa .header-actions a[href="index.html"],body.df-mesa .header-actions a[href="centro-mando.html"]{display:none!important}' +
    '}' +
    '#dfMasAcc{display:none}@media(max-width:820px){#dfMasAcc{display:inline-flex}}';
  document.head.appendChild(css);

  var barra = document.createElement('nav'); barra.className = 'df-barra'; barra.setAttribute('aria-label', 'Menú principal');
  barra.innerHTML = principales.map(function (p) {
    return '<a href="' + p[0] + '"' + (aqui === p[3] ? ' class="activo" aria-current="page"' : '') + '><span>' + p[2] + '</span>' + p[1] + '</a>';
  }).join('') + '<button type="button" id="dfMas"><span>☰</span>Más</button>';
  var hoja = document.createElement('div'); hoja.className = 'df-hoja';
  hoja.innerHTML = '<div>' + otras.map(function (o) { return '<a href="' + o[0] + '"' + (/^https/.test(o[0]) ? ' target="_blank" rel="noopener"' : '') + '>' + o[1] + '</a>'; }).join('') + '</div>';
  document.body.appendChild(barra); document.body.appendChild(hoja);
  document.getElementById('dfMas').onclick = function () { hoja.classList.add('abierta'); };
  hoja.onclick = function (e) { if (e.target === hoja) hoja.classList.remove('abierta'); };

  if (aqui === 'mesa-redaccion-operativa.html') {
    document.body.classList.add('df-mesa');
    var acc = document.querySelector('.header-actions');
    if (acc) {
      var b = document.createElement('button'); b.className = 'btn'; b.id = 'dfMasAcc'; b.type = 'button'; b.textContent = '⋯ Más acciones';
      b.onclick = function () { var on = document.body.classList.toggle('df-acc'); b.textContent = on ? '✕ Cerrar acciones' : '⋯ Más acciones'; };
      acc.insertBefore(b, acc.firstChild);
    }
  }
})();
