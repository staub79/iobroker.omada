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

### Datenkategorien

| Kategorie | Standard | Intervall | Inhalt | Anfragen pro Zyklus |
| --- | --- | --- | --- | --- |
| Site-Übersicht | an | 120 s | Clients gesamt/LAN/WLAN/Gäste, APs/Switches/Gateways online/offline, Ports, Stromverbrauch | 1 pro Site |
| Omada-Geräte | an | 120 s | pro AP/Switch/Gateway: Name, Modell, online, Status, IP, Uptime, Firmware, CPU, RAM. Gerätetypen einzeln abwählbar | 1 pro Site |
| WAN-Status | aus | 60 s | pro WAN-Port: verbunden, Internet, IP, Protokoll, Latenz, Paketverlust, Durchsatz (LAN-Ports werden ignoriert) | 1 pro Gateway |
| Clients | Beobachtungsliste | 30 s | siehe unten | 1 pro Site |
| SSIDs | aus | 300 s | pro SSID: Name, WLAN-Gruppe, Band, aktiviert (optional schaltbar), Gastnetz, VLAN | 1 + 1 pro WLAN-Gruppe |
| Alarme | aus | 300 s | Anzahl ungelöster Alarme, neuester Alarm (Text/Zeit), optional die letzten N Alarme als JSON | 1 pro Site |
| Geräte-LEDs | aus | 600 s | LED-Einstellung der Site, schaltbar | 1 pro Site |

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
    ├── devices.<MAC>.online|cpuUtil|…|reboot|locate
    ├── wan.<GatewayMAC>.<Port>.internet|latency|…
    ├── clients.<MAC>.… / clients.count   (Modus „alle")
    ├── ssids.<ID>.name|enabled|…
    └── alerts.unresolved|latestText|latestTime|list
```

## Steuerung

| State | Wirkung | Voraussetzung |
| --- | --- | --- |
| `sites.<Site>.devices.<MAC>.reboot` | Gerät neu starten | „Steuer-States anlegen" bei Geräten |
| `sites.<Site>.devices.<MAC>.locate` | Lokalisieren (LED blinkt) ein/aus | dto. |
| `sites.<Site>.ssids.<ID>.enabled` | SSID ein-/ausschalten (z.B. Gast-WLAN) | „SSIDs schalten erlauben" |
| `…clients.<…>.block` | Client sperren / entsperren | „Steuer-States anlegen" bei Clients |
| `…clients.<…>.reconnect` | WLAN-Client neu verbinden | dto. |
| `sites.<Site>.led` | LEDs aller Geräte der Site ein/aus | „LEDs lesen und schalten" |

Alle Anfragen laufen nacheinander über eine Warteschlange, der Controller bekommt also keine parallelen Bursts.
Abgelaufene Tokens werden automatisch erneuert.

## Entwicklung

```bash
npm install
npm test                 # Unit-Tests (gegen einen Mock-Controller) + Paketprüfung
npm run test:integration # startet den Adapter in einer ioBroker-Testinstanz gegen den Mock-Controller
```

Die API-Pfade basieren auf der offiziellen Omada-Open-API-Spezifikation.

## Changelog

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
