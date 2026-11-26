#!/usr/bin/env python3
"""Generates grafana/omada-dashboard.json (Grafana dashboard schema v2, InfluxDB 2 / Flux)."""
import copy
import json
import os

DATASOURCE = "ddz4vpr076waoa"  # uid of the InfluxDB data source

FLUX = '''import "strings"

from(bucket: "${{bucket}}")
  |> range(start: v.timeRangeStart, stop: v.timeRangeStop)
  |> filter(fn: (r) => r["_measurement"] =~ /^omada\\.0\\.sites\\.${{site:regex}}\\.{pattern}$/)
  |> filter(fn: (r) => r["_field"] == "value")
  |> aggregateWindow(every: v.windowPeriod, fn: mean, createEmpty: true)
  |> fill(usePrevious: true)
  |> map(fn: (r) => {{
      parts = strings.split(v: r._measurement, t: ".")
      return {{r with series: {label}}}
    }})
  |> keep(columns: ["_time", "_value", "series"])
  |> group(columns: ["series"])'''

# field config in the style of the reference dashboard
BASE_CUSTOM = {
    "axisBorderShow": False,
    "axisCenteredZero": False,
    "axisColorMode": "text",
    "axisLabel": "",
    "axisPlacement": "auto",
    "barAlignment": 0,
    "barWidthFactor": 0.6,
    "drawStyle": "line",
    "fillOpacity": 0,
    "gradientMode": "none",
    "hideFrom": {"legend": False, "tooltip": False, "viz": False},
    "insertNulls": False,
    "lineInterpolation": "linear",
    "lineWidth": 1,
    "pointSize": 5,
    "scaleDistribution": {"type": "linear"},
    "showPoints": "auto",
    "showValues": False,
    "spanNulls": False,
    "stacking": {"group": "A", "mode": "none"},
    "thresholdsStyle": {"mode": "off"},
}


def panel(pid, title, description, pattern, unit, thresholds, with_metric=False, minv=None, maxv=None, stack=False):
    label = 'parts[5] + " " + parts[length(arr: parts) - 1]' if with_metric else "parts[5]"
    custom = copy.deepcopy(BASE_CUSTOM)
    custom["thresholdsStyle"] = {"mode": "area"}
    # soft axis limits so that all threshold regions are visible; larger values still extend the axis
    soft_min, soft_max = SOFT_AXIS.get(title, (None, None))
    if soft_min is not None:
        custom["axisSoftMin"] = soft_min
    if soft_max is not None:
        custom["axisSoftMax"] = soft_max
    if stack:
        custom["stacking"]["mode"] = "normal"
        custom["fillOpacity"] = 30
    defaults = {
        "color": {"mode": "palette-classic"},
        "custom": custom,
        "displayName": "${__field.labels.series}",
        "unit": unit,
        "thresholds": {"mode": "absolute", "steps": [{"color": c, "value": v} for v, c in thresholds]},
    }
    if minv is not None:
        defaults["min"] = minv
    if maxv is not None:
        defaults["max"] = maxv
    return {
        "kind": "Panel",
        "spec": {
            "data": {
                "kind": "QueryGroup",
                "spec": {
                    "queries": [
                        {
                            "kind": "PanelQuery",
                            "spec": {
                                "hidden": False,
                                "query": {
                                    "datasource": {"name": DATASOURCE},
                                    "group": "influxdb",
                                    "kind": "DataQuery",
                                    "spec": {"query": FLUX.format(pattern=pattern, label=label)},
                                    "version": "v0",
                                },
                                "refId": "A",
                            },
                        }
                    ],
                    "queryOptions": {},
                    "transformations": [],
                },
            },
            "description": description,
            "id": pid,
            "links": [],
            "title": title,
            "vizConfig": {
                "group": "timeseries",
                "kind": "VizConfig",
                "spec": {
                    "fieldConfig": {"defaults": defaults, "overrides": []},
                    "options": {
                        "legend": {
                            "calcs": ["lastNotNull", "mean", "min", "max"],
                            "displayMode": "table",
                            "placement": "bottom",
                            "showLegend": True,
                            "sortBy": "Last *",
                            "sortDesc": True,
                        },
                        "tooltip": {"hideZeros": False, "mode": "multi", "sort": "desc"},
                    },
                },
                "version": "13.3.1",
            },
        },
    }


PANELS = [
    ("RSSI", "omada.0.sites.<Site>.clients.*.rssi", r"clients\.[^.]+\.rssi", "dBm", {}),
    ("Signal Level", "omada.0.sites.<Site>.clients.*.signalLevel", r"clients\.[^.]+\.signalLevel", "percent", {"minv": 0, "maxv": 100}),
    ("AP Clients je Frequenzband", "omada.0.sites.<Site>.devices.*.clients2g / clients5g / clients6g",
     r"devices\.[^.]+\.clients(2g|5g|6g)", "short", {"with_metric": True, "minv": 0}),
    ("CPU / RAM", "omada.0.sites.<Site>.devices.*.cpuUtil / memUtil", r"devices\.[^.]+\.(cpuUtil|memUtil)", "percent",
     {"with_metric": True, "minv": 0, "maxv": 100}),
    ("Radio Interference", "omada.0.sites.<Site>.devices.*.health.channelInterference2g / 5g / 6g",
     r"devices\.[^.]+\.health\.channelInterference(2g|5g|6g)", "percent", {"with_metric": True, "minv": 0}),
    ("Radio Usage", "omada.0.sites.<Site>.devices.*.health.channelUsage2g / 5g / 6g",
     r"devices\.[^.]+\.health\.channelUsage(2g|5g|6g)", "percent", {"with_metric": True, "minv": 0, "maxv": 100}),
    ("TX Rates", "omada.0.sites.<Site>.devices.*.health.txDropRate / txRetryRate",
     r"devices\.[^.]+\.health\.(txDropRate|txRetryRate)", "percent", {"with_metric": True, "minv": 0}),
]


# Thresholds (shown as filled regions): list of (lower bound, colour); None = -infinity
GREEN, YELLOW, ORANGE, RED = "green", "#EAB839", "orange", "red"
THRESHOLDS = {
    # dBm: > -60 very good, -60…-67 good (VoIP/streaming), -67…-75 weak, < -75 poor
    "RSSI": [(None, RED), (-75, ORANGE), (-67, YELLOW), (-60, GREEN)],
    # %: signal quality as shown by Omada
    "Signal Level": [(None, RED), (30, ORANGE), (50, YELLOW), (70, GREEN)],
    # clients per radio: up to ~25 fine, > 40 per radio overloaded
    "AP Clients je Frequenzband": [(None, GREEN), (25, YELLOW), (40, RED)],
    # %: CPU / memory utilization
    "CPU / RAM": [(None, GREEN), (70, YELLOW), (85, RED)],
    # %: channel interference (non-WiFi / neighbouring networks)
    "Radio Interference": [(None, GREEN), (10, YELLOW), (20, ORANGE), (30, RED)],
    # %: channel utilization (airtime)
    "Radio Usage": [(None, GREEN), (40, YELLOW), (60, ORANGE), (80, RED)],
    # %: TX retry / drop rate
    "TX Rates": [(None, GREEN), (5, YELLOW), (15, ORANGE), (25, RED)],
}


SOFT_AXIS = {
    "RSSI": (-90, -40),
    "AP Clients je Frequenzband": (0, 50),
    "Radio Interference": (0, 40),
    "TX Rates": (0, 30),
}


def text_variable(name, label, value, description):
    return {
        "kind": "TextVariable",
        "spec": {
            "name": name,
            "label": label,
            "description": description,
            "current": {"text": value, "value": value},
            "query": value,
            "hide": "dontHide",
            "skipUrlSync": False,
        },
    }


def build():
    elements = {}
    items = []
    for i, (title, desc, pattern, unit, kw) in enumerate(PANELS, start=1):
        key = f"panel-{i}"
        elements[key] = panel(i, title, desc, pattern, unit, THRESHOLDS[title], **kw)
        items.append({"kind": "AutoGridLayoutItem", "spec": {"element": {"kind": "ElementReference", "name": key}}})
    return {
        "apiVersion": "dashboard.grafana.app/v2",
        "kind": "Dashboard",
        "metadata": {"name": "sth6s6h"},
        "spec": {
            "annotations": [
                {
                    "kind": "AnnotationQuery",
                    "spec": {
                        "builtIn": True,
                        "enable": True,
                        "hide": True,
                        "iconColor": "rgba(0, 211, 255, 1)",
                        "name": "Annotations & Alerts",
                        "query": {
                            "datasource": {"name": "-- Grafana --"},
                            "group": "grafana",
                            "kind": "DataQuery",
                            "spec": {},
                            "version": "v0",
                        },
                    },
                }
            ],
            "cursorSync": "Crosshair",
            "editable": True,
            "elements": elements,
            "layout": {
                "kind": "AutoGridLayout",
                "spec": {
                    "columnWidthMode": "standard",
                    "items": items,
                    "maxColumnCount": 2,
                    "rowHeightMode": "tall",
                },
            },
            "links": [],
            "liveNow": False,
            "preferences": {
                "layout": {
                    "kind": "AutoGridLayout",
                    "spec": {"columnWidthMode": "standard", "items": [], "maxColumnCount": 2, "rowHeightMode": "tall"},
                }
            },
            "preload": False,
            "tags": ["omada", "iobroker"],
            "timeSettings": {
                "autoRefresh": "1m",
                "autoRefreshIntervals": ["5s", "10s", "30s", "1m", "5m", "15m", "30m", "1h", "2h", "1d"],
                "fiscalYearStartMonth": 0,
                "from": "now-24h",
                "hideTimepicker": False,
                "timezone": "browser",
                "to": "now",
            },
            "title": "Omada",
            "variables": [
                text_variable("site", "Site", "HomE", "Name der Omada-Site im Objektbaum (omada.0.sites.<Site>)"),
                text_variable("bucket", "Bucket", "iobroker", "InfluxDB-Bucket des ioBroker-InfluxDB-Adapters"),
            ],
        },
    }


if __name__ == "__main__":
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "omada-dashboard.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(build(), fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print(f"written {out}")
