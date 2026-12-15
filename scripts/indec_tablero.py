"""Tablero INDEC para la Mesa de redacción.

Baja series oficiales del INDEC desde datos.gob.ar (API de series de tiempo, sin clave)
y calcula variaciones. Cada serie se prueba por separado: si una falla, las demás siguen.
Guarda datos/indec-tablero.json. Cuando haya token de la API del INDEC (api.indec.gob.ar),
se agrega como segunda vía sin tocar la pantalla.
"""
import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

UA = {"User-Agent": "DiarioFederal-CentroInformacion/1.0 (tablero INDEC)"}
BASE = "https://apis.datos.gob.ar/series/api/series/?"

# tipo: indice -> variación del período e interanual | monto -> idem | tasa -> puntos vs período anterior
SERIES = [
    {"id": "148.3_INIVELNAL_DICI_M_26", "clave": "ipc", "tema": "Precios",
     "nombre": "Inflación (IPC nacional)", "tipo": "indice", "unidad": "índice dic-2016=100",
     "fuente": "INDEC, Índice de precios al consumidor"},
    {"id": "143.3_NO_PR_2004_A_21", "clave": "emae", "tema": "Actividad",
     "nombre": "Actividad económica (EMAE, original)", "tipo": "indice", "unidad": "índice 2004=100",
     "fuente": "INDEC, Estimador mensual de actividad económica"},
    {"id": "143.3_NO_PR_2004_A_31", "clave": "emae_des", "tema": "Actividad",
     "nombre": "Actividad económica (EMAE, sin estacionalidad)", "tipo": "indice", "unidad": "índice 2004=100",
     "fuente": "INDEC, Estimador mensual de actividad económica"},
    {"id": "74.3_IET_0_M_16", "clave": "expo", "tema": "Comercio exterior",
     "nombre": "Exportaciones de bienes", "tipo": "monto", "unidad": "millones de US$",
     "fuente": "INDEC, Intercambio comercial argentino"},
    {"id": "74.3_IIT_0_M_25", "clave": "impo", "tema": "Comercio exterior",
     "nombre": "Importaciones de bienes", "tipo": "monto", "unidad": "millones de US$",
     "fuente": "INDEC, Intercambio comercial argentino"},
    {"id": "45.2_ECTDT_0_T_33", "clave": "desocupacion", "tema": "Empleo",
     "nombre": "Desocupación", "tipo": "tasa", "unidad": "% de la población activa",
     "fuente": "INDEC, Encuesta permanente de hogares"},
]
CAMPOS = ("id", "tema", "nombre", "tipo", "unidad", "fuente")


def traer(url, tiempo=40):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=tiempo) as r:
        return json.loads(r.read().decode("utf-8"))


def una_serie(s):
    d = traer(BASE + urllib.parse.urlencode({"ids": s["id"], "last": 40, "format": "json"}))
    esc = 100 if s["tipo"] == "tasa" else 1  # las tasas llegan como fracción (0,079 = 7,9%)
    filas = [(f[0], round(f[1] * esc, 4)) for f in d["data"] if f[1] is not None]
    if len(filas) < 3:
        raise ValueError("la serie llegó vacía o muy corta")
    fecha, valor = filas[-1]
    ant = filas[-2][1]
    out = {"ultimo": {"fecha": fecha, "valor": valor}, "serie": filas[-24:]}
    if s["tipo"] == "tasa":
        out["variacion_puntos"] = round(valor - ant, 2)
    else:
        out["var_periodo_pct"] = round((valor / ant - 1) * 100, 2)
        paso = 4 if "_T_" in s["id"] else 12  # trimestral o mensual
        if len(filas) > paso:
            out["var_interanual_pct"] = round((valor / filas[-1 - paso][1] - 1) * 100, 2)
    return out


def main():
    res = {}
    for s in SERIES:
        base = {k: s[k] for k in CAMPOS}
        t0 = time.time()
        try:
            res[s["clave"]] = {**base, "ok": True, **una_serie(s), "segundos": round(time.time() - t0, 1)}
        except Exception as e:  # una serie caída no frena el resto
            res[s["clave"]] = {**base, "ok": False, "error": f"{type(e).__name__}: {e}"[:160]}
        time.sleep(0.5)
    ok = sum(1 for v in res.values() if v["ok"])
    print(f"{ok} de {len(res)} series respondieron")
    for k, v in res.items():
        print("OK   " if v["ok"] else "FALLA", k, v.get("ultimo", v.get("error")))
    salida = {"generado": datetime.now(timezone.utc).isoformat(timespec="seconds"), "series": res}
    with open("datos/indec-tablero.json", "w", encoding="utf-8") as f:
        json.dump(salida, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
