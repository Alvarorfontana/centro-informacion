/* Material editorial local. Los archivos nunca se envían a la IA ni se publican desde este módulo. */
(function (global) {
  'use strict';
  const DB = 'df_material_editorial_v1', STORE = 'archivos';
  const TYPES = {
    'image/jpeg': ['foto', 8], 'image/png': ['foto', 8], 'image/webp': ['foto', 8],
    'image/gif': ['foto', 8], 'image/avif': ['foto', 8],
    'video/mp4': ['video', 50], 'video/webm': ['video', 50], 'video/ogg': ['video', 50],
    'application/pdf': ['documento', 20]
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  const id = () => global.crypto.randomUUID();
  function https(value) {
    try { const u = new URL(String(value || '').trim()); return u.protocol === 'https:' && !u.username && !u.password ? u.href : ''; }
    catch (_) { return ''; }
  }
  function legacyImage(value) { return /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i.test(String(value || '')) ? value : ''; }
  function normalize(value) {
    const v = value || {};
    const items = (Array.isArray(v.items) ? v.items : []).filter(x => x && typeof x.id === 'string' && ['foto', 'video', 'documento'].includes(x.kind));
    return copy({items, coverId: items.some(x => x.id === v.coverId && x.kind === 'foto') ? v.coverId : null,
      sources: (Array.isArray(v.sources) ? v.sources : []).filter(x => x && typeof x === 'object')});
  }
  function database() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) return reject(new Error('Este navegador no permite guardar archivos. Usá enlaces HTTPS o probá otro navegador.'));
      const request = global.indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = () => reject(new Error('No pude abrir el almacenamiento local de archivos.'));
      request.onblocked = () => reject(new Error('Cerrá otras pestañas de la Central y volvé a intentar.'));
      request.onsuccess = () => resolve(request.result);
    });
  }
  async function blobOperation(mode, key, value) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode), store = tx.objectStore(STORE);
      const request = mode === 'readonly' ? store.get(key) : store.put(value, key);
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(new Error('No pude guardar o recuperar el archivo. Revisá el espacio del navegador y conservá el original.')); };
    });
  }
  function fromNote(note) {
    const state = normalize(note.editorialMaterial);
    // Las fuentes que ya maneja la Mesa son la referencia al volver a abrir una nota.
    state.sources = copy(Array.isArray(note.sources) ? note.sources : state.sources);
    const selected = state.items.find(x => x.id === state.coverId);
    const image = https(note.image) || legacyImage(note.image);
    if (image && (!selected || selected.url !== image)) {
      const item = {id: id(), kind: 'foto', storage: https(image) ? 'url' : 'heredado', url: image, name: 'Foto de la nota', caption: note.caption || '', credit: '', rights: '', alt: ''};
      state.items.push(item); state.coverId = item.id;
    } else if (!image && selected && selected.storage === 'url') state.coverId = null;
    if (!note.editorialMaterial && https(note.video_url)) state.items.push({id: id(), kind: 'video', storage: 'url', url: https(note.video_url), name: 'Video de la nota'});
    return state;
  }
  function apply(note, value) {
    const state = normalize(value), cover = state.items.find(x => x.id === state.coverId);
    const video = state.items.find(x => x.kind === 'video' && x.storage === 'url' && https(x.url));
    note.editorialMaterial = state;
    note.sources = copy(state.sources);
    note.image = cover ? (cover.storage === 'url' ? https(cover.url) : cover.storage === 'heredado' ? legacyImage(cover.url) : '') : '';
    note.caption = cover ? [cover.caption, cover.credit].filter(Boolean).join(' · ') : '';
    note.video_url = video ? https(video.url) : '';
    return note;
  }
  function publicationProblems(note) {
    const s = normalize(note.editorialMaterial), cover = s.items.find(x => x.id === s.coverId);
    return cover && cover.storage === 'local' && !https(note.image) ? ['la portada es un archivo local: descargala y subila desde el editor del diario, o reemplazala por una URL HTTPS'] : [];
  }
  function mount(hosts, options) {
    const opt = options || {}, readonly = !!opt.readonly;
    let state = normalize(opt.value), generation = 0, pending = false, destroyed = false;
    const urls = new Set();
    const media = hosts.media, sources = hosts.sources;
    function element(tag, text, cls) {
      const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e;
    }
    function button(text, action) { const b = element('button', text, 'material-button'); b.type = 'button'; b.onclick = action; return b; }
    function notice(host, text) { const p = element('p', text, 'material-notice'); p.setAttribute('role', 'status'); host.append(p); return p; }
    function changed() { if (opt.onChange) opt.onChange(copy(state)); }
    function revoke() { urls.forEach(u => URL.revokeObjectURL(u)); urls.clear(); }
    function field(host, label, value, action, type) {
      const l = element('label', label, 'material-field'), input = document.createElement(type === 'textarea' ? 'textarea' : 'input');
      if (type !== 'textarea') input.type = type || 'text';
      input.value = value || ''; input.maxLength = type === 'textarea' ? 3000 : 1000;
      input.oninput = () => action(input.value); l.append(input); host.append(l); return input;
    }
    function link(host, text, url, download) {
      const a = element('a', text, 'material-button'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      if (download) a.download = download; host.append(a); return a;
    }
    async function showItem(host, item, version) {
      let url = item.storage === 'url' ? https(item.url) : item.storage === 'heredado' ? legacyImage(item.url) : '';
      const status = element('p', item.storage === 'local' ? 'Recuperando archivo local…' : '', 'material-status');
      status.textContent = item.storage === 'local' ? 'Recuperando archivo local…' : '';
      host.append(status);
      try {
        if (item.storage === 'local') {
          const blob = await blobOperation('readonly', item.id);
          if (destroyed || generation !== version) return;
          if (!blob) throw new Error('Este archivo no está en este navegador. Conservá el original y volvé a cargarlo.');
          url = URL.createObjectURL(blob); urls.add(url);
        }
        if (!url) throw new Error('El enlace del archivo no es válido.');
        status.textContent = item.storage === 'url' ? 'Archivo externo · el servidor de origen recibe la consulta' : 'Archivo local · no subido a internet';
        if (item.kind !== 'documento') {
          const preview = document.createElement(item.kind === 'foto' ? 'img' : 'video');
          if (item.kind === 'foto') { preview.alt = item.alt || item.name || 'Foto adjunta'; preview.loading = 'lazy'; preview.referrerPolicy = 'no-referrer'; }
          else { preview.controls = true; preview.preload = 'metadata'; }
          preview.src = url; preview.className = 'material-preview';
          preview.onerror = () => { status.textContent = 'No se pudo previsualizar. Descargá o abrí el archivo; puede necesitar otro formato o permisos del sitio de origen.'; };
          host.prepend(preview);
        }
        const actions = element('div', undefined, 'material-actions');
        link(actions, item.storage !== 'url' ? 'Descargar original' : 'Abrir original ↗', url, item.storage !== 'url' ? item.name : ''); host.append(actions);
      } catch (e) { if (!destroyed && generation === version) status.textContent = e.message; }
    }
    function card(item, version) {
      const c = element('article', undefined, 'material-card');
      c.append(element('h4', item.name || 'Archivo sin nombre'));
      c.append(element('p', item.kind.toUpperCase() + (item.size ? ' · ' + (item.size / 1048576).toFixed(1) + ' MB' : ''), 'material-meta'));
      showItem(c, item, version);
      if (readonly) {
        c.append(element('p', [state.coverId === item.id ? 'Portada' : '', item.caption, item.credit, item.rights].filter(Boolean).join(' · '), 'material-meta'));
      } else {
        if (item.kind === 'foto') {
          const b = button(state.coverId === item.id ? 'Portada elegida ✓' : 'Elegir como portada', () => { state.coverId = state.coverId === item.id ? null : item.id; changed(); render(); });
          b.setAttribute('aria-pressed', String(state.coverId === item.id)); c.append(b);
        }
        field(c, 'Nombre del archivo / referencia', item.name, v => { item.name = v; changed(); });
        field(c, 'Epígrafe o descripción', item.caption, v => { item.caption = v; changed(); });
        field(c, 'Crédito / autoría', item.credit, v => { item.credit = v; changed(); });
        field(c, 'Derechos / licencia de uso', item.rights, v => { item.rights = v; changed(); });
        if (item.kind === 'foto') field(c, 'Texto alternativo (accesibilidad)', item.alt, v => { item.alt = v; changed(); const img = c.querySelector('img'); if (img) img.alt = v; });
        const remove = button('Quitar de esta nota', () => {
          if (!confirm('¿Quitar este material de la nota? No se borran archivos de otras notas o versiones.')) return;
          state.items = state.items.filter(x => x.id !== item.id); if (state.coverId === item.id) state.coverId = null; changed(); render();
        }); remove.classList.add('material-remove'); c.append(remove);
      }
      return c;
    }
    async function addFiles(files) {
      if (pending) return; pending = true; if (opt.onBusy) opt.onBusy(true);
      let added = 0, error = '';
      try {
        for (const file of Array.from(files)) {
          const spec = TYPES[file.type];
          if (!spec) { error += file.name + ': formato no admitido. '; continue; }
          if (!file.size || file.size > spec[1] * 1048576) { error += file.name + ': vacío o supera ' + spec[1] + ' MB. '; continue; }
          if (state.items.length >= 20 || state.items.reduce((n, x) => n + (x.size || 0), 0) + file.size > 100 * 1048576) { error += 'Límite por nota: 20 archivos o 100 MB. '; break; }
          const item = {id: id(), kind: spec[0], storage: 'local', name: file.name, mime: file.type, size: file.size, caption: '', credit: '', rights: '', alt: ''};
          await blobOperation('readwrite', item.id, file);
          state.items.push(item); added++; changed();
        }
      } catch (e) { error += e.message; }
      finally { pending = false; if (opt.onBusy) opt.onBusy(false); if (!destroyed) { render(); if (opt.notify) opt.notify((added ? added + ' archivo(s) guardado(s). ' : '') + error); } }
    }
    function renderMedia(version) {
      if (!media) return;
      media.replaceChildren(); media.classList.add('material-workspace');
      media.append(element('h3', 'Fotos y videos'));
      notice(media, 'Material local de esta nota. No se envía a la IA. Los archivos no se sincronizan entre equipos; conservá los originales.');
      if (!readonly) {
        const upload = document.createElement('input'); upload.type = 'file'; upload.multiple = true;
        upload.accept = Object.keys(TYPES).join(','); upload.hidden = true;
        const actions = element('div', undefined, 'material-actions');
        actions.append(button('+ Cargar foto, video o PDF', () => upload.click()), upload);
        upload.onchange = () => addFiles(upload.files);
        media.append(actions);
        media.append(element('p', 'Fotos JPG, PNG, WebP, GIF o AVIF: 8 MB · videos MP4, WebM u Ogg: 50 MB · PDF: 20 MB. Hasta 20 archivos / 100 MB por nota.', 'material-meta'));
        const remote = element('details', undefined, 'material-remote'); remote.append(element('summary', 'Agregar foto o video por enlace HTTPS'));
        const kind = document.createElement('select'); kind.setAttribute('aria-label', 'Tipo de material por enlace');
        [['foto', 'Foto'], ['video', 'Video (archivo directo, no página de YouTube)']].forEach(([v, name]) => { const o = element('option', name); o.value = v; kind.append(o); }); remote.append(kind);
        const address = field(remote, 'Enlace HTTPS del archivo', '', () => {}, 'url');
        remote.append(button('Agregar enlace multimedia', () => {
          const url = https(address.value);
          if (!url) { address.setCustomValidity('Usá un enlace HTTPS válido y sin credenciales.'); address.reportValidity(); return; }
          address.setCustomValidity('');
          if (state.items.length >= 20) { if (opt.notify) opt.notify('Límite de 20 archivos por nota.'); return; }
          state.items.push({id: id(), kind: kind.value, storage: 'url', url, name: kind.value === 'foto' ? 'Foto enlazada' : 'Video enlazado', caption: '', credit: '', rights: '', alt: ''}); changed(); render();
        })); address.addEventListener('input', () => address.setCustomValidity('')); media.append(remote);
      }
      if (!state.items.length) media.append(element('p', 'Todavía no hay material. Agregá archivos o un enlace directo.', 'material-empty'));
      state.items.forEach(item => media.append(card(item, version)));
      if (state.items.some(x => x.storage === 'local')) notice(media, 'Los archivos locales se conservan en este navegador, no dentro del respaldo JSON de la Mesa. Descargá cada original antes de borrar datos del navegador. Para publicar, subilos desde el editor del diario.');
    }
    function renderSources() {
      if (!sources) return;
      sources.replaceChildren(); sources.classList.add('material-workspace'); sources.append(element('h3', 'Fuentes y documentos'));
      notice(sources, 'Guardá la referencia de cada dato. Agregar un enlace no verifica su contenido ni hace que la IA lo lea. Los PDF se adjuntan desde «Fotos y videos» y no se analizan automáticamente.');
      if (!readonly) {
        const form = document.createElement('form'); form.className = 'material-source-form';
        const title = field(form, 'Título o descripción de la fuente', '', () => {}); title.required = true; title.maxLength = 250;
        const url = field(form, 'Enlace de la fuente (HTTPS)', '', () => {}, 'url'); url.required = true;
        const medium = field(form, 'Medio / organismo / autor', '', () => {});
        const submit = element('button', '+ Agregar fuente', 'material-button'); submit.type = 'submit'; form.append(submit);
        form.onsubmit = e => {
          e.preventDefault(); const safe = https(url.value);
          if (!safe) { url.setCustomValidity('Usá un enlace HTTPS válido y sin credenciales.'); url.reportValidity(); return; }
          if (state.sources.length >= 50) { if (opt.notify) opt.notify('Hasta 50 fuentes por nota.'); return; }
          if (state.sources.some(s => https(s.url) === safe)) { if (opt.notify) opt.notify('Ese enlace ya está en las fuentes.'); return; }
          state.sources.push({titulo: title.value.trim() || 'Fuente', url: safe, medio: medium.value.trim(), revisada: false, observaciones: ''}); changed(); renderSources();
        }; url.addEventListener('input', () => url.setCustomValidity('')); sources.append(form);
      }
      if (!state.sources.length) sources.append(element('p', 'Aún no agregaste fuentes para esta nota.', 'material-empty'));
      state.sources.forEach((source, index) => {
        const c = element('article', undefined, 'material-card'); c.append(element('h4', source.titulo || source.title || 'Fuente'));
        const safe = https(source.url);
        if (safe) link(c, 'Abrir fuente ↗', safe); else c.append(element('p', 'Referencia sin enlace HTTPS válido.'));
        if (readonly) c.append(element('p', [source.medio, source.revisada ? 'Revisada por el editor' : 'Pendiente de revisión', source.observaciones].filter(Boolean).join(' · ')));
        else {
          field(c, 'Referencia / título', source.titulo || source.title, v => { source.titulo = v; changed(); });
          field(c, 'Medio / organismo / autor', source.medio, v => { source.medio = v; changed(); });
          field(c, 'Notas de verificación', source.observaciones, v => { source.observaciones = v; changed(); }, 'textarea');
          const label = element('label', undefined, 'material-check'), check = document.createElement('input'); check.type = 'checkbox'; check.checked = !!source.revisada;
          check.onchange = () => { source.revisada = check.checked; changed(); }; label.append(check, document.createTextNode('Revisada por mí (no por la IA)')); c.append(label);
          c.append(button('Quitar fuente', () => { if (confirm('¿Quitar esta fuente de la nota?')) { state.sources.splice(index, 1); changed(); renderSources(); } }));
        }
        sources.append(c);
      });
      const docs = state.items.filter(x => x.kind === 'documento');
      if (docs.length) sources.append(element('p', docs.length + ' documento(s) PDF adjunto(s). Abrilos o descargalos en «Fotos y videos».', 'material-notice'));
    }
    function render() { generation++; revoke(); renderMedia(generation); renderSources(); }
    render();
    return {
      get: () => copy(state), busy: () => pending,
      set(value) { if (pending) throw new Error('Esperá a que termine la carga de archivos.'); state = normalize(value); render(); },
      destroy() { destroyed = true; generation++; revoke(); }
    };
  }
  global.MaterialEditorial = {mount, normalize, fromNote, apply, publicationProblems, https};
})(window);
