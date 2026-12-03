"""Vigía del RIGI: busca proyectos nuevos aprobados o presentados en el RIGI
(Régimen de Incentivo para Grandes Inversiones) y avisa por Telegram.

Lee Google Noticias (RSS gratis) con búsquedas sobre el RIGI y el Boletín Oficial.
Guarda lo visto en datos/rigi-novedades.json para no avisar dos veces.
Los datos del Laboratorio del diario (rigi.json) se corrigen a mano con lo que se confirme.
"""
import json, os, re, sys, time, urllib.parse
from datetime import datetime, timezone, timedelta
import feedparser

ARCHIVO = os.path.join(os.path.dirname(__file__), "..", "datos", "rigi-novedades.json")
BUSQUEDAS = [
    'RIGI aprobó proyecto',
    'RIGI "Boletín Oficial" adhesión',
    '"Régimen de Incentivo para Grandes Inversiones" aprobó',
    'RIGI nuevo proyecto presentado inversión',
]
CLAVE = re.compile(r"\b(aprob|adhes|present|ingres|nuevo proyecto|resoluci)", re.I)
DIAS = 10

def leer():
    try:
        with open(ARCHIVO, encoding="utf-8") as f: return json.load(f)
    except Exception: return {"vistas": {}}

def main():
    d = leer(); vistas = d.setdefault("vistas", {})
    limite = datetime.now(timezone.utc) - timedelta(days=DIAS)
    nuevas = []
    for q in BUSQUEDAS:
        url = "https://news.google.com/rss/search?q=" + urllib.parse.quote(q + " when:10d") + "&hl=es-419&gl=AR&ceid=AR:es-419"
        try: feed = feedparser.parse(url)
        except Exception as e: print("No respondió:", q, e); continue
        for it in feed.entries:
            t = it.get("title", "").strip(); link = it.get("link", "")
            if not t or "RIGI" not in t.upper() and "GRANDES INVERSIONES" not in t.upper(): continue
            if not CLAVE.search(t): continue
            try: f = datetime(*it.published_parsed[:6], tzinfo=timezone.utc)
            except Exception: f = datetime.now(timezone.utc)
            if f < limite: continue
            k = re.sub(r"\W+", " ", t.lower()).strip()[:120]
            if k in vistas: continue
            vistas[k] = {"titulo": t, "link": link, "medio": (it.get("source") or {}).get("title", ""), "fecha": f.date().isoformat()}
            nuevas.append(vistas[k])
        time.sleep(1)
    # se guardan las últimas 300
    d["vistas"] = dict(sorted(vistas.items(), key=lambda x: x[1]["fecha"])[-300:])
    d["revisado"] = datetime.now(timezone.utc).isoformat(timespec="minutes")
    with open(ARCHIVO, "w", encoding="utf-8") as f: json.dump(d, f, ensure_ascii=False, indent=1)
    print(len(nuevas), "novedades")
    if nuevas:
        sys.path.insert(0, os.path.dirname(__file__))
        try:
            import avisar
            lineas = ["🏗️ RIGI: novedades para revisar (Laboratorio de datos)"] + [f"• {n['titulo']} ({n['medio']}, {n['fecha']})\n{n['link']}" for n in nuevas[:8]]
            lineas.append("Si se confirma un proyecto nuevo, hay que sumarlo a rigi.json del diario.")
            print("Aviso:", avisar.mandar("\n\n".join(lineas)))
        except Exception as e: print("No se pudo avisar:", e)

if __name__ == "__main__": main()
