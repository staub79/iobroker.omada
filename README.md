![Logo](admin/omada.png)

# ioBroker.omada

**Tests:** ![Test and Release](https://github.com/staub79/iobroker.omada/workflows/Test%20and%20Release/badge.svg)

ioBroker-Adapter für TP-Link Omada Controller (Software-Controller, OC200/OC300, Cloud-Controller) über die
offizielle **Omada Open API** mit API-Schlüssel (Client ID / Client Secret).

Im Unterschied zu anderen Omada-Adaptern wird **nur das abgefragt und angelegt, was in den Einstellungen
aktiviert ist**. Jede Datenkategorie hat ihr eigenes Intervall und (wo sinnvoll) eine Detailstufe. So bleiben
Objektbaum, State-Updates und Last auf dem Controller klein.

_English summary: ioBroker adapter for TP-Link Omada using the Open API (client credentials). Every data category
can be switched on/off with its own polling interval and detail level (basic / extended / all) to avoid flooding
ioBroker with objects and state updates._

## Voraussetzungen

- Omada Controller mit Open API (Software-Controller / OC200 / OC300 ab 5.9, empfohlen ≥ 5.15 bzw. 6.x) oder
  cloud-basierter Controller
- Node.js ≥ 18, js-controller ≥ 5, Admin ≥ 6.13

## API-Schlüssel anlegen

1. Im Controller **Global View → Einstellungen → Plattform-Integration → Open API → Neue App**
2. Modus **Client** wählen
3. Rolle: **Viewer** reicht für reines Auslesen. Für SSID schalten, Clients sperren, Geräte neu starten
   oder LEDs schalten wird eine Rolle mit Schreibrechten (z.B. Administrator) benötigt.
4. Optional den Zugriff auf einzelne Sites beschränken
5. **Client ID**, **Client Secret** und die **Interface-Zugriffsadresse** (Controller-URL) übernehmen

## Einstellungen

### Verbindung

| Einstellung | Beschreibung |
| --- | --- |
| Controller-URL | z.B. `https://192.168.0.2:8043` (Software-Controller), `https://192.168.0.2` (OC200/OC300) oder die Cloud-Adresse, z.B. `https://euw1-omada-northbound.tplinkcloud.com` |
| Omada ID | Bei lokalen Controllern leer lassen, wird automatisch ermittelt. Bei Cloud-Controllern erforderlich (steht auf der Open-API-Seite) |
| Client ID / Secret | aus der Open-API-App (Secret wird verschlüsselt gespeichert) |
| Selbstsigniertes Zertifikat akzeptieren | für lokale Controller mit Standard-Zertifikat nötig |
| Sites | kommagetrennte Namen oder IDs; leer = alle Sites |
| Nur geänderte Werte schreiben | schreibt States nur bei Wertänderung (Standard: an) |
| API-Rohantwort als JSON | legt zusätzlich je Kategorie einen `json`-State an (für eigene Skripte) |
| Objekt-IDs | **Name** (Standard, z.B. `clients.shellyplug-s-WaschmaschineRe`) oder **MAC-Adresse / ID** (z.B. `clients.08-3A-8D-C1-6B-11`) für Geräte, Clients und SSIDs. Doppelte Namen erhalten die MAC als Zusatz. Wird ein Gerät im Controller umbenannt, ändert sich die Objekt-ID |

### Datenkategorien

| Kategorie | Standard | Intervall | Inhalt | Anfragen pro Zyklus |
| --- | --- | --- | --- | --- |
| Site-Übersicht | an | 120 s | Clients gesamt/LAN/WLAN/Gäste, APs/Switches/Gateways online/offline, Ports, Stromverbrauch | 1 pro Site |
| ↳ WLAN-Onboarding-Zeit | aus | wie Übersicht | Anzahl Verbindungsaufbauten < 2 s, 2–4 s, 4–6 s, 6–8 s, 8–10 s, > 10 s, Fehlschläge, Anteil < 10 s (Zeitraum einstellbar, Standard 24 h) | 1 pro Site |
| ↳ Clients mit RSSI | aus | wie Übersicht | Anzahl WLAN-Clients je Signalbereich (> -45, -45…-55, -55…-65, -65…-71, < -72 dBm), gesamt und je 2,4/5/6 GHz | 1 pro Site |
| Omada-Geräte | an | 120 s | pro AP/Switch/Gateway: Name, Modell, online, Status, IP, Uptime, Firmware, CPU, RAM. Gerätetypen einzeln abwählbar | 1 pro Site |
| ↳ AP/Switch-Statistiken | siehe unten | 300 s | eigenes Intervall, siehe nächster Abschnitt | siehe unten |
| WAN-Status | aus | 60 s | pro WAN-Port: verbunden, Internet, IP, Protokoll, Latenz, Paketverlust, Durchsatz (LAN-Ports werden ignoriert) | 1 pro Gateway |
| Clients | Beobachtungsliste | 30 s | siehe unten | 1 pro Site |
| SSIDs | aus | 300 s | pro SSID: Name, WLAN-Gruppe, Band, aktiviert (optional schaltbar), Gastnetz, VLAN | 1 + 1 pro WLAN-Gruppe |
| Alarme | aus | 300 s | Anzahl ungelöster Alarme, neuester Alarm (Text/Zeit), optional die letzten N Alarme als JSON | 1 pro Site |
| Geräte-LEDs | aus | 600 s | LED-Einstellung der Site, schaltbar | 1 pro Site |

### Zusätzliche AP- und Switch-Statistiken

Diese Werte haben ein eigenes Intervall (Standard 300 s), weil die meisten eine Anfrage pro Gerät brauchen.
Health-Werte sind Mittelwerte über einen einstellbaren Zeitraum (Standard 60 min).

| Option | Standard | States unter `devices.<Gerät>` | Anfragen |
| --- | --- | --- | --- |
| AP: Clients | an | `clients`, `clients2g`, `clients5g`, `clients6g` | 1 pro Site |
| AP: Kanalauslastung / Interferenz / Übertragungsqualität | aus | `health.channelUsage2g/5g/6g`, `health.channelInterference2g/5g/6g`, `health.noiseFloor`, `health.transmissionScore`, `health.txRetryRate`, `health.txDropRate`, `health.score`, `health.incidents` | 1 pro AP |
| AP: Funkstatistik je Frequenzband | aus | `radio2g`, `radio5g`, `radio5g2`, `radio6g` mit `channel`, `bandwidth`, `txPower`, `channelUsage`, `interference`, `rxUtil`, `txUtil`, `rx`/`tx` (Bytes), `rxPkts`/`txPkts`, `rxErrPkts`/`txErrPkts`, `rxRetryPkts`/`txRetryPkts`, `rxDropPkts`/`txDropPkts` | 1 pro AP |
| Switch: Clients | an | `clients` | 1 pro Site (gemeinsam mit AP-Clients) |
| Switch: Paketverlust / Fehlerrahmen / fehlerhafte Ports | aus | `health.packetLossRate`, `health.errorFrameRate`, `health.faultyPorts`, `health.temperature`, `health.score`, `health.incidents` | 1 pro Switch |

Hinweis zu Multicast-Paketen pro Frequenzband: Die Open-API-Spezifikation enthält dafür kein Feld. Liefert dein
Controller zusätzliche Zähler in der Funkstatistik (z.B. Multicast), legt der Adapter sie automatisch mit an.
Werte, die ein Gerät nicht unterstützt (z.B. 6 GHz, Temperatur), werden nicht angelegt.

**Detailstufen** (Geräte, WAN, Clients):

- **Basis**: die wichtigsten Werte mit passenden Rollen und Einheiten (Geräte 10, Clients 9 Werte)
- **Erweitert**: zusätzliche Werte wie MAC, Seriennummer, Uplink, Datenraten, Traffic, Hersteller, Kanal …
- **Alle Felder der API**: jedes Feld der API-Antwort (verschachtelte Objekte als Unterordner, Arrays als JSON)

### Clients

- **Aus**: keine Client-Daten
- **Nur Clients aus der Beobachtungsliste** (Standard, ideal für Anwesenheitserkennung): Nur die eingetragenen
  MAC-Adressen werden als `omada.0.clients.<Name>` angelegt, site-übergreifend, mit `online` true/false.
  MAC-Format egal (`aa:bb:..`, `AA-BB-..`, `aabb.ccdd.eeff`).
- **Alle Online-Clients**: jeder verbundene Client als `omada.0.sites.<Site>.clients.<MAC>`, optional nur
  WLAN- oder nur LAN-Clients. Offline gegangene Clients bekommen `online = false` und werden nach einer
  einstellbaren Zeit (Standard 60 min, 0 = nie) gelöscht.

Optional werden Steuer-States `block` (Client sperren/entsperren) und `reconnect` (WLAN-Client neu verbinden)
angelegt.

### Aufräumen

Wird eine Kategorie deaktiviert, löscht der Adapter beim nächsten Start ihre Objekte. Wird eine Detailstufe
reduziert oder ein Gerät entfernt, werden nach dem ersten Abruf die nicht mehr benutzten States gelöscht.

## Objektstruktur

```
omada.0
├── info.connection / info.lastUpdate / info.requestCount
├── info.refresh                          (Button: alles sofort aktualisieren)
├── clients.<Name>.online|ip|ssid|rssi…   (Beobachtungsliste)
└── sites.<Site>
    ├── info.name / info.siteId
    ├── refresh                           (Button)
    ├── led                               (schaltbar)
    ├── overview.totalClients …
    │   ├── onboarding.lessThan2s|…|failed
    │   └── rssi.all|band2g|band5g|band6g.excellent|good|fair|poor|bad
    ├── devices.<Name>.online|cpuUtil|…|clients|reboot|locate
    │   ├── radio2g|radio5g|radio5g2|radio6g.channel|channelUsage|rxErrPkts|…   (AP)
    │   └── health.channelUsage2g|…|packetLossRate|faultyPorts|…              (AP/Switch)
    ├── wan.<Gateway>.<Port>.internet|latency|…
    ├── clients.<Name>.… / clients.count  (Modus „alle")
    ├── ssids.<Name>.name|enabled|…
    └── alerts.unresolved|latestText|latestTime|list
```

## Steuerung

| State | Wirkung | Voraussetzung |
| --- | --- | --- |
| `sites.<Site>.devices.<Gerät>.reboot` | Gerät neu starten | „Steuer-States anlegen" bei Geräten |
| `sites.<Site>.devices.<Gerät>.locate` | Lokalisieren (LED blinkt) ein/aus | dto. |
| `sites.<Site>.ssids.<SSID>.enabled` | SSID ein-/ausschalten (z.B. Gast-WLAN) | „SSIDs schalten erlauben" |
| `…clients.<…>.block` | Client sperren / entsperren | „Steuer-States anlegen" bei Clients |
| `…clients.<…>.reconnect` | WLAN-Client neu verbinden | dto. |
| `sites.<Site>.led` | LEDs aller Geräte der Site ein/aus | „LEDs lesen und schalten" |

Alle Anfragen laufen nacheinander über eine Warteschlange, der Controller bekommt also keine parallelen Bursts.
Abgelaufene Tokens werden automatisch erneuert.

## Grafana-Dashboard

`grafana/omada-dashboard.json` ist ein Dashboard im Grafana-Format v2 (`dashboard.grafana.app/v2`, Grafana ≥ 12)
für InfluxDB 2 (Flux) mit dem ioBroker-InfluxDB-Adapter (Measurement = State-ID, Field = `value`).
Import in Grafana: Dashboards → New → Import → JSON hochladen. Oben im Dashboard Site (Standard `HomE`) und
Bucket (Standard `iobroker`) anpassen. Die Datenquellen-UID steht in `grafana/build_dashboard.py` (`DATASOURCE`);
nach einer Änderung dort `python3 grafana/build_dashboard.py` ausführen.

Panels: Clients RSSI, Clients Signal Level, AP-Clients je Band (gestapelt), CPU/RAM, Kanal-Interferenz,
Kanalauslastung, TX Drop/Retry Rate. Die Abfragen filtern per Regex, z.B.
`r["_measurement"] =~ /^omada\.0\.sites\.HomE\.clients\.[^.]+\.rssi$/`, neue Clients erscheinen also automatisch –
sofern für ihre States die Aufzeichnung im InfluxDB-Adapter aktiviert ist.

## Entwicklung

```bash
npm install
npm test                 # Unit-Tests (gegen einen Mock-Controller) + Paketprüfung
npm run test:integration # startet den Adapter in einer ioBroker-Testinstanz gegen den Mock-Controller
```

Die API-Pfade basieren auf der offiziellen Omada-Open-API-Spezifikation.

## Changelog

### 0.2.0 (2026-11-26)

- (staub79) Objekt-IDs für Geräte, Clients und SSIDs nach Namen (umschaltbar auf MAC/ID)
- (staub79) WLAN-Clients Onboarding-Zeit und Clients mit RSSI (gesamt und je Frequenzband)
- (staub79) AP: Clients (je Band), Kanalauslastung, Kanal-Interferenzrate, Übertragungsqualität, Funkstatistik je Band (Fehler, Wiederholungen, Verworfen, Traffic, Pakete)
- (staub79) Switch: Clients, Paketverlustrate, Fehlerrahmenrate, fehlerhafte Ports, Temperatur
- (staub79) Neue Einstellungen gelten auch für bestehende Instanzen mit Standardwerten

### 0.1.0 (2026-11-26)

- (staub79) Erstveröffentlichung

## License

MIT License

Copyright (c) 2026 staub79

The adapter icon is taken from [TA2k/ioBroker.omada](https://github.com/TA2k/ioBroker.omada) (MIT).

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
