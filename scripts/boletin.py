"""Robot del Boletín Oficial: lee TODA la Primera Sección del día, ordena lo que puede ser noticia
(decretos, resoluciones, disposiciones, designaciones y renuncias) y guarda datos/boletin.json.

El puntaje sale de reglas simples y visibles (REGLAS). La IA gratuita de la Central (ia.py) solo
resume las normas más altas; si falla, queda el extracto oficial. Nada se publica solo.
"""
import json, re, sys, time, urllib.error, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from bs4 import BeautifulSoup

RAIZ = Path(__file__).resolve().parent.parent
SALIDA = RAIZ / "datos" / "boletin.json"
BASE = "https://www.boletinoficial.gob.ar"
UA = "Mozilla/5.0 (X11; Linux x86_64) Chrome/124 Safari/537.36 CentralDiarioFederal"
AR = timezone(timedelta(hours=-3))
MINUTOS_IA = 25  # tope de tiempo del análisis por vuelta
DIAS_GUARDADOS = 20

REGLAS = [  # (puntos, etiqueta, expresión)
    (7, "RIGI", r"\bRIGI\b|grandes inversiones"),
    (6, "Empresas del Estado", r"\bENARSA\b|Energía Argentina|\bAySA\b|Agua y Saneamientos Argentinos|Aerolíneas Argentinas|Correo Oficial|"
                               r"Yacimientos Carboníferos|Trenes Argentinos|Ferrocarriles Argentinos|\bSOFSA\b|\bADIF\b|Nucleoeléctrica|"
                               r"Banco de la Nación Argentina|\bARSAT\b|Fabricaciones Militares|\bFADEA\b|TANDANOR|Intercargo|"
                               r"Contenidos Artísticos|Radio y Televisión Argentina|Sociedad del Estado"),
    (6, "Concesiones viales", r"concesi(ón|ones) vial|corredor(es)? vial|red federal de concesiones|\bpeaje|Vialidad Nacional"),
    (3, "Desregulación", r"MINISTERIO DE DESREGULACIÓN|desregula"),
    (6, "DNU", r"\bDNU-|necesidad y urgencia"),
    (6, "Veto o promulgación", r"\bvétase|\bobsérvase|\bpromúlgase"),
    (6, "Privatizaciones y ventas", r"privatiza|disuélvese|disolución|liquidación del|venta de .{0,40}acciones"),
    (5, "Licencias y concesiones", r"prorr[oó]g.{0,120}licencia|licencia de (distribución|transporte)|Metrogas|otórg.{0,80}concesión"),
    (5, "Emergencia", r"emergencia (pública|económica|sanitaria|agropecuaria|energética|ígnea)|zona de desastre"),
    (4, "Tarifas y combustibles", r"cuadros? tarifari|tarifas? de|combustibles líquidos|precio .{0,30}gas natural"),
    (4, "Ingresos", r"salario mínimo|haber mínimo|movilidad jubilatoria|asignaciones familiares|\bbono\b|paritaria"),
    (4, "Impuestos y comercio", r"derechos? de exportación|retenciones|arancel|impuesto|antidumping|importación de"),
    (4, "Plata pública", r"modificación presupuestaria|presupuesto general|deuda pública|letras del tesoro|bonos? del tesoro|préstamo|fideicomiso|subsidio"),
    (4, "Inversión y recursos", r"litio|minería|hidrocarbur|concesión|licitación"),
    (3, "Trabajo y social", r"despido|planta permanente|retiro voluntario|programa .{0,30}(social|alimentar)|\bPAMI\b|medicamentos"),
    (3, "Migración y defensa", r"migraci|extranjeros|fuerzas armadas|fuerzas de seguridad|Malvinas"),
    (3, "Provincias", r"provincia de|gobierno provincial|Vaca Muerta|Hidrovía|vía navegable"),
    (3, "Deroga normas", r"derógase|deróganse"),
]
CARGOS_ALTOS = re.compile(r"ministr[oa]\b|secretari[oa] de|subsecretari|embajador|director[a]? (nacional|ejecutiv|general)|"
                          r"president[ea] (del|de la)|interventor|superintendente|juez|jueza|fiscal", re.I)
RUTINA = re.compile(r"recházase.{0,40}recurso|concurso|prorróga(se)? la designación|prorrógase .{0,60}designación transitoria|fe de erratas|"
                    r"asignación .{0,20}función ejecutiva|cancelación de matrícula|inscríbese en el registro", re.I)


class Frenado(Exception):
    """El sitio pidió parar (429): se guarda lo leído y la próxima vuelta sigue desde ahí."""


ESPERAS = 4  # cuántas pausas largas se respetan por vuelta
esperadas = 0


def bajar(url):
    global esperadas
    fallos = 0
    while True:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "es-AR"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code == 429:  # el sitio dice cuánto esperar: se le hace caso
                if esperadas >= ESPERAS: raise Frenado()
                pide = e.headers.get("Retry-After", "")
                espera = min(int(pide) if pide.isdigit() else 600, 900) + 5
                print(f"El sitio pide esperar: {espera} segundos.", flush=True)
                esperadas += 1; time.sleep(espera); continue
            fallos += 1
            if fallos > 2 or e.code not in (502, 503): raise
            time.sleep(15)
        except Exception:
            fallos += 1
            if fallos > 2: raise
            time.sleep(10)


def limpio(t):
    return re.sub(r"\s+", " ", t or "").strip()


def indice(html):
    """Lista de (url, fecha AAAAMMDD) sin repetidos, en el orden de la edición."""
    vistos, salida = set(), []
    for a in BeautifulSoup(html, "html.parser").select('a[href*="/detalleAviso/primera/"]'):
        m = re.search(r"/detalleAviso/primera/(\d+)/(\d{8})", a["href"])
        if m and m.group(1) not in vistos:
            vistos.add(m.group(1))
            salida.append((BASE + m.group(0), m.group(2)))
    return salida


def detalle(html):
    s = BeautifulSoup(html, "html.parser")
    titulo = s.select_one("#tituloDetalleAviso")
    cuerpo = s.select_one("#cuerpoDetalleAviso")
    if cuerpo is None:
        raise ValueError("no se encontró el texto de la norma (¿cambió la página del Boletín?)")
    partes = [limpio(x.get_text(" ")) for x in titulo.find_all(["h1", "h2", "h6"])] if titulo else []
    return [p for p in partes if p], limpio(cuerpo.get_text(" "))


def analizar(partes, texto):
    cabeza = " · ".join(partes)
    resuelve = re.split(r"\b(?:DECRETA|RESUELVEN?|DISPONEN?|DECIDEN?)\s*:", texto, maxsplit=1)
    dispositivo = resuelve[-1]  # lo que la norma manda, sin los considerandos
    base = cabeza + " " + dispositivo[:6000]
    etiquetas, puntos = [], 0
    for p, nombre, rx in REGLAS:
        if re.search(rx, cabeza if nombre in ("DNU", "Desregulación") else base, re.I):
            etiquetas.append(nombre); puntos += p
    movimientos = []
    for m in re.finditer(r"\b(?:Desígn[ae]n?se|Dase por designad[oa]|Dáse por designad[oa]|Nómbr[ae]n?se|Acéptase[^.]{0,80}?renuncia|Dase por finalizad[oa]|Dáse por finalizad[oa])\b", dispositivo, re.I):
        movimientos.append(limpio(dispositivo[m.start():m.start() + 320].split("ARTÍCULO")[0]))
    if movimientos:
        etiquetas.insert(0, "Designaciones y renuncias")
        puntos += 5 if CARGOS_ALTOS.search(" ".join(movimientos)) else 1
    if re.match(r"\s*(Decreto|Decisión Administrativa|Ley)", cabeza, re.I) or re.search(r"\b(Decreto|Ley)\s+\d", cabeza):
        puntos += 2
    if RUTINA.search(base[:1500]):
        puntos -= 4
    return {"puntos": puntos, "etiquetas": etiquetas, "movimientos": movimientos[:6],
            "extracto": limpio(dispositivo)[:700]}


def resumir(normas):
    """La IA analiza TODAS las normas. Si se corta (límite gratis), la próxima vuelta sigue con las que faltan."""
    faltan = [n for n in normas if "ia" not in n]
    if not faltan: return
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from ia import IA
        conf = json.loads((RAIZ / "agentes" / "config.json").read_text(encoding="utf-8")).get("ia", {})
        ia = IA(conf)
    except Exception as e:
        print("Sin IA:", e); return
    inicio, seguidas = time.time(), 0
    for n in faltan:
        if time.time() - inicio > MINUTOS_IA * 60 or seguidas >= 5:
            print("La IA queda pendiente para la próxima vuelta."); return
        try:
            r = ia.json(
                "Sos editor de un diario argentino. Analizá la norma en castellano claro y SOLO con lo que dice el texto. "
                "El título tiene que reflejar exactamente lo que decide el artículo 1: si inicia un trámite, no digas que lo aprobó ni que ya ocurrió. "
                "En noticia poné alta, media o baja según el interés público (baja: trámites internos y de rutina). "
                'Respondé JSON: {"resumen": "dos oraciones", "por_que_importa": "una oración", "titulo": "título periodístico", "noticia": "alta|media|baja"}.\n\n'
                f"{n['nombre']}\n{n.get('texto', n['extracto'])[:3000]}")
            n["ia"] = {k: limpio(str(r.get(k, ""))) for k in ("resumen", "por_que_importa", "titulo", "noticia")}
            n["puntos"] += {"alta": 4, "media": 1}.get(n["ia"]["noticia"].lower(), 0)
            seguidas = 0
        except Exception as e:
            seguidas += 1
            print("IA no respondió para", n["nombre"], str(e)[:120])


def main():
    hoy = datetime.now(AR)
    try:
        lista = indice(bajar(BASE + "/seccion/primera"))
    except Frenado:
        print("El sitio está frenando pedidos; se prueba en la próxima vuelta."); return
    if not lista:
        raise SystemExit("No se encontraron normas en la Primera Sección: revisar la página del Boletín.")
    fecha = f"{lista[0][1][:4]}-{lista[0][1][4:6]}-{lista[0][1][6:]}"
    try: historial = json.loads(SALIDA.read_text(encoding="utf-8"))["ediciones"]
    except Exception: historial = []
    previa = next((e for e in historial if e["fecha"] == fecha), None)
    if previa and previa["leidas"] >= len(lista) and not previa["fallidas"] and all("ia" in n for n in previa["normas"]):
        print("La edición", fecha, "ya estaba leída completa."); return
    normas, fallidas = [], []
    ya = {n["enlace"]: n for n in previa["normas"]} if previa else {}
    frenado = False
    for url, _ in lista:
        if url in ya:  # lo ya leído no se vuelve a pedir
            normas.append(ya[url]); continue
        if frenado:
            fallidas.append(url); continue
        try:
            partes, texto = detalle(bajar(url))
            normas.append({"nombre": " · ".join(partes) or url, "enlace": url, "texto": texto, **analizar(partes, texto)})
        except Frenado:
            frenado = True; fallidas.append(url); continue
        except Exception as e:
            fallidas.append(url); print("Falló", url, e)
        time.sleep(6)  # sin apurar al sitio oficial
    if not normas:
        raise SystemExit("No se pudo leer ninguna norma; no se pisa lo anterior.")
    normas.sort(key=lambda n: -n["puntos"])
    resumir(normas)
    normas.sort(key=lambda n: -n["puntos"])
    for n in normas: n.pop("texto", None)
    edicion = {"fecha": fecha, "revisado": hoy.isoformat(timespec="minutes"), "total": len(lista),
               "leidas": len(normas), "fallidas": fallidas, "normas": normas}
    historial = [edicion] + [e for e in historial if e["fecha"] != fecha]
    historial.sort(key=lambda e: e["fecha"], reverse=True)
    SALIDA.write_text(json.dumps({"ediciones": historial[:DIAS_GUARDADOS]}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Edición {fecha}: {len(normas)} de {len(lista)} normas leídas; pendientes {len(fallidas)}.")


if __name__ == "__main__":
    main()
