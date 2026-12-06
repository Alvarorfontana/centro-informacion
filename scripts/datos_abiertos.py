"""Prueba y recolección de fuentes de datos abiertas y gratuitas (sin clave).

Fuentes sacadas de github.com/public-apis/public-apis, filtradas para Diario Federal y DOTS.
Cada fuente se prueba por separado: si una falla, las demás siguen.
Guarda datos/datos-abiertos.json con el resultado, la fecha y el período de cada dato.
"""
import json
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

UA = {"User-Agent": "DiarioFederal-CentroInformacion/1.0 (datos abiertos)"}
HOY = date.today()


def traer(url, tiempo=40):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=tiempo) as r:
        return json.loads(r.read().decode("utf-8"))


# ---------- Argentina: datos.gob.ar (series de tiempo oficiales) ----------
SERIES_AR = {
    "148.3_INIVELNAL_DICI_M_26": "IPC nacional, nivel general (INDEC, base dic-2016=100)",
    "168.1_T_CAMBIOR_D_0_0_26": "Tipo de cambio mayorista BCRA Com. A 3500 ($ por US$)",
}


def datos_gob_ar():
    ids = ",".join(SERIES_AR)
    d = traer("https://apis.datos.gob.ar/series/api/series/?" + urllib.parse.urlencode(
        {"ids": ids, "last": 13, "format": "json"}))
    filas = d["data"]
    series = []
    for i, (sid, nombre) in enumerate(SERIES_AR.items(), start=1):
        valores = [(f[0], f[i]) for f in filas if f[i] is not None]
        series.append({"id": sid, "nombre": nombre, "ultimos": valores[-6:]})
    # Inflación interanual calculada con el IPC (último dato vs. 12 meses antes)
    ipc = [(f[0], f[1]) for f in filas if f[1] is not None]
    extra = {}
    if len(ipc) >= 13:
        extra = {"inflacion_interanual_pct": round((ipc[-1][1] / ipc[-13][1] - 1) * 100, 1),
                 "periodo": f"{ipc[-13][0]} a {ipc[-1][0]}"}
    return {"series": series, **extra}


# ---------- Banco Mundial ----------
INDICADORES_BM = {
    "SI.POV.NAHC": "Pobreza (línea nacional, % de la población)",
    "FP.CPI.TOTL.ZG": "Inflación anual (% , precios al consumidor)",
    "NY.GDP.PCAP.CD": "PBI per cápita (US$ corrientes)",
}


def banco_mundial():
    out = []
    for ind, nombre in INDICADORES_BM.items():
        d = traer(f"https://api.worldbank.org/v2/country/AR;BR;CL;UY/indicator/{ind}?format=json&mrv=1&per_page=50")
        filas = [{"pais": x["country"]["value"], "anio": x["date"], "valor": x["value"]}
                 for x in (d[1] or []) if x["value"] is not None]
        out.append({"indicador": ind, "nombre": nombre, "datos": filas})
        time.sleep(0.5)
    return out


# ---------- Clima: Open-Meteo (pronóstico, capitales del NEA) ----------
CAPITALES = {"Corrientes": (-27.47, -58.83), "Resistencia": (-27.45, -58.99),
             "Posadas": (-27.37, -55.90), "Formosa": (-26.18, -58.17)}


def open_meteo():
    out = []
    for ciudad, (la, lo) in CAPITALES.items():
        d = traer("https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode({
            "latitude": la, "longitude": lo, "forecast_days": 7,
            "daily": "precipitation_sum,temperature_2m_max,temperature_2m_min",
            "timezone": "America/Argentina/Buenos_Aires"}))
        dd = d["daily"]
        out.append({"ciudad": ciudad, "desde": dd["time"][0], "hasta": dd["time"][-1],
                    "lluvia_total_mm": round(sum(x or 0 for x in dd["precipitation_sum"]), 1),
                    "max_c": max(dd["temperature_2m_max"]), "min_c": min(dd["temperature_2m_min"])})
    return out


# ---------- Agro: NASA POWER (lluvia mensual del año pasado) ----------
def nasa_power():
    anio = HOY.year - 1
    la, lo = CAPITALES["Corrientes"]
    d = traer("https://power.larc.nasa.gov/api/temporal/monthly/point?" + urllib.parse.urlencode({
        "parameters": "PRECTOTCORR", "community": "AG", "latitude": la, "longitude": lo,
        "start": anio, "end": anio, "format": "JSON"}), tiempo=90)
    p = d["properties"]["parameter"]["PRECTOTCORR"]  # mm/día promedio por mes
    dias = {1: 31, 2: 29 if anio % 4 == 0 else 28, 3: 31, 4: 30, 5: 31, 6: 30,
            7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31}
    meses = []
    for k, v in p.items():
        m = int(k[-2:])
        if 1 <= m <= 12 and v is not None and v >= 0:
            meses.append({"mes": f"{anio}-{m:02d}", "lluvia_mm": round(v * dias[m], 1)})
    return {"lugar": "Corrientes", "anio": anio, "meses": meses,
            "total_anual_mm": round(sum(x["lluvia_mm"] for x in meses), 1)}


# ---------- Sismos: USGS (Argentina y alrededores, últimos 30 días) ----------
def usgs_sismos():
    desde = (HOY - timedelta(days=30)).isoformat()
    d = traer("https://earthquake.usgs.gov/fdsnws/event/1/query?" + urllib.parse.urlencode({
        "format": "geojson", "starttime": desde, "minmagnitude": 4, "orderby": "magnitude",
        "minlatitude": -55, "maxlatitude": -21, "minlongitude": -74, "maxlongitude": -53}))
    ev = [{"magnitud": f["properties"]["mag"], "lugar": f["properties"]["place"],
           "fecha": datetime.fromtimestamp(f["properties"]["time"] / 1000, timezone.utc).strftime("%Y-%m-%d %H:%M UTC")}
          for f in d["features"]]
    return {"periodo": f"{desde} a {HOY.isoformat()}", "cantidad": len(ev), "mas_fuertes": ev[:5]}


# ---------- Wikidata: chequeo de quién es quién ----------
def wikidata():
    out = []
    for nombre in ["Axel Kicillof", "Javier Milei", "Gustavo Valdés"]:
        d = traer("https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode({
            "action": "wbsearchentities", "search": nombre, "language": "es", "format": "json", "limit": 1}))
        if d.get("search"):
            s = d["search"][0]
            out.append({"buscado": nombre, "id": s["id"], "descripcion": s.get("description", "")})
        time.sleep(0.5)
    return out


# ---------- OpenSanctions: sanciones y personas expuestas políticamente ----------
def opensanctions():
    d = traer("https://api.opensanctions.org/search/default?" + urllib.parse.urlencode({"q": "Kicillof", "limit": 3}))
    return [{"nombre": r.get("caption"), "tipo": r.get("schema"), "listas": r.get("datasets", [])[:4]}
            for r in d.get("results", [])]


FUENTES = {
    "datos_gob_ar": ("datos.gob.ar (Estado argentino)", datos_gob_ar),
    "banco_mundial": ("Banco Mundial", banco_mundial),
    "open_meteo": ("Open-Meteo (clima)", open_meteo),
    "nasa_power": ("NASA POWER (agro)", nasa_power),
    "usgs_sismos": ("USGS (sismos)", usgs_sismos),
    "wikidata": ("Wikidata", wikidata),
    "opensanctions": ("OpenSanctions", opensanctions),
}


def main():
    res = {"generado": datetime.now(timezone.utc).isoformat(timespec="seconds"), "fuentes": {}}
    for clave, (nombre, fn) in FUENTES.items():
        t = time.time()
        try:
            datos = fn()
            res["fuentes"][clave] = {"nombre": nombre, "ok": True, "segundos": round(time.time() - t, 1), "datos": datos}
            print(f"OK   {nombre}")
        except Exception as e:  # una fuente caída no frena a las demás
            res["fuentes"][clave] = {"nombre": nombre, "ok": False, "error": f"{type(e).__name__}: {e}"[:300]}
            print(f"FALLA {nombre}: {e}")
    with open("datos/datos-abiertos.json", "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
