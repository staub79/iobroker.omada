'use strict';
// Minimal mock of the Omada Open API used by the unit tests.
const http = require('node:http');

function createMock() {
    const state = { tokens: 0, requests: [], expireNext: false, ssidEnable: {}, led: true };
    const site = { siteId: 'site1', name: 'Default' };
    const devices = [
        { mac: 'AA-BB-CC-00-00-01', name: 'AP Flur', type: 'ap', status: 1, model: 'EAP650', ip: '10.0.0.2', cpuUtil: 3, memUtil: 40, uptime: '1day', firmwareVersion: '1.0' },
        { mac: 'AA-BB-CC-00-00-02', name: 'Switch', type: 'switch', status: 1, model: 'SG2008', ip: '10.0.0.3' },
        { mac: 'AA-BB-CC-00-00-03', name: 'Router', type: 'gateway', status: 1, model: 'ER605', ip: '10.0.0.1' },
    ];
    const clients = [
        { mac: '11-22-33-44-55-66', name: 'Handy', active: true, wireless: true, ssid: 'Home', apName: 'AP Flur', apMac: 'AA-BB-CC-00-00-01', radioId: 1, rssi: -55, signalLevel: 80, uptime: 100, ip: '10.0.0.50', multiLink: [{ a: 1 }] },
        { mac: '08-3A-8D-C1-6B-11', name: 'shellyplug-s-WaschmaschineRe', active: true, wireless: false, switchName: 'Switch', switchMac: 'AA-BB-CC-00-00-02', ip: '10.0.0.60', uptime: 999 },
    ];
    const ok = (result) => ({ errorCode: 0, msg: 'Success.', result });

    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
            const url = new URL(req.url, 'http://x');
            state.requests.push(`${req.method} ${url.pathname}`);
            const send = (o, status = 200) => {
                res.writeHead(status, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(o));
            };
            if (url.pathname === '/api/info') {
                return send(ok({ omadacId: 'cid123' }));
            }
            if (url.pathname === '/openapi/authorize/token') {
                const b = JSON.parse(body);
                if (b.client_secret === 'wrong' || !b.client_secret || b.omadacId !== 'cid123') {
                    return send({ errorCode: -44106, msg: 'The client id or client secret is invalid.' });
                }
                state.tokens++;
                return send(ok({ accessToken: `tok${state.tokens}`, expiresIn: 7200 }));
            }
            if (req.headers.authorization !== `AccessToken=tok${state.tokens}` || state.expireNext) {
                state.expireNext = false;
                return send({ errorCode: -44112, msg: 'The access token has expired.' });
            }
            const p = url.pathname.replace('/openapi/v1/cid123/', 'v1/').replace('/openapi/v2/cid123/', 'v2/');
            const grid = (data) => ok({ totalRows: data.length, currentPage: 1, currentSize: 1000, data });
            switch (`${req.method} ${p}`) {
                case 'GET v1/sites':
                    return send(grid([site, { siteId: 'site2', name: 'Other' }]));
                case 'GET v1/sites/site1/dashboard/overview-diagram':
                    return send(ok({ totalClientNum: 2, wiredClientNum: 1, wirelessClientNum: 1, powerConsumption: 12.5 }));
                case 'GET v1/sites/site1/devices':
                    return send(grid(devices));
                case 'POST v2/sites/site1/clients': {
                    const b = JSON.parse(body);
                    let list = clients;
                    if (b.filters && typeof b.filters.wireless === 'boolean') {
                        list = clients.filter((c) => c.wireless === b.filters.wireless);
                    }
                    return send(grid(list));
                }
                case 'GET v1/sites/site1/gateways/AA-BB-CC-00-00-03/wan-status':
                    return send(ok([
                        { name: 'WAN1', mode: 0, status: 1, internetState: 1, ip: '1.2.3.4', latency: 9, loss: 0, rxRate: 10, txRate: 2, proto: 'PPPoE' },
                        { name: 'LAN2', mode: 1, status: 1 },
                    ]));
                case 'GET v1/sites/site1/wireless-network/wlans':
                    return send(ok([{ id: 'w1', name: 'Default' }]));
                case 'GET v1/sites/site1/wireless-network/wlans/w1/ssids':
                    return send(grid([
                        { id: 's1', name: 'Home', band: 3, broadcast: true, guestNetEnable: false, ssidEnable: state.ssidEnable.s1 ?? true },
                        { id: 's2', name: 'Guest', band: 1, broadcast: true, guestNetEnable: true, ssidEnable: state.ssidEnable.s2 ?? false },
                    ]));
                case 'PATCH v1/sites/site1/wireless-network/ssids/s2/enable':
                    state.ssidEnable.s2 = JSON.parse(body).ssidEnable;
                    return send(ok());
                case 'GET v1/sites/site1/logs/alerts':
                    return send(ok({ totalRows: 1, alertLogStat: { unResolvedLogNum: 4 }, data: [{ time: 1700000000000, content: 'WAN down', level: 'Error', module: 'Device' }] }));
                case 'GET v1/sites/site1/dashboard/client-association-time-distribution':
                    if (!url.searchParams.get('start') || !url.searchParams.get('end')) {
                        return send({ errorCode: -1001, msg: 'missing start/end' });
                    }
                    return send(ok({ lessThan2sNum: 40, from2To4sNum: 5, from4To6sNum: 1, from6To8sNum: 0, from8To10sNum: 0, moreThan10sNum: 2, fails: 3, lessThan10sPercent: 96 }));
                case 'GET v1/sites/site1/dashboard/client-rssi-distribution':
                    return send(ok({
                        moreThan45: 1, from55To45: 2, from65To55: 3, from71To65: 0, lessThan72: 1,
                        distribution2G: { moreThan45: 0, from55To45: 1, from65To55: 2, from71To65: 0, lessThan72: 1 },
                        distribution5G: { moreThan45: 1, from55To45: 1, from65To55: 1, from71To65: 0, lessThan72: 0 },
                    }));
                case 'GET v1/sites/site1/aps/AA-BB-CC-00-00-01/radios':
                    return send(ok({
                        wp2g: { actualChannel: '6', bandWidth: '20MHz', txPower: 20, rxUtil: 10, txUtil: 5, interUtil: 15 },
                        radioTraffic2g: { rx: 1000, tx: 2000, rxPkts: 10, txPkts: 20, rxErrPkts: 1, txErrPkts: 0, rxRetryPkts: 2, txRetryPkts: 3, rxDropPkts: 0, txDropPkts: 1, rxMcastPkts: 7 },
                        wp5g: { actualChannel: '36', bandWidth: '80MHz', txPower: 23, rxUtil: 3, txUtil: 2, interUtil: 1 },
                        radioTraffic5g: { rx: 5000, tx: 9000, rxPkts: 50, txPkts: 90 },
                    }));
                case 'GET v1/sites/site1/eaps/AA-BB-CC-00-00-01/health/detail':
                    return send(ok({
                        score: 9,
                        channelUtil: { support: true, averageNum2g: 30, averageNum5g: 12, averageNum6g: null },
                        channelInterf: { support: true, averageNum2g: 15, averageNum5g: 2 },
                        transmission: { support: true, summaryScore: 8, averageNumTxRetry: 4, averageNumTxDrop: 1 },
                        incident: { support: true, incidentNum: 0 },
                    }));
                case 'GET v1/sites/site1/switches/AA-BB-CC-00-00-02/health/detail':
                    return send(ok({
                        score: 10,
                        packetLoss: { support: true, averageFloat: 0.5, averageNum: 0 },
                        errorFrame: { support: true, averageFloat: 0.1 },
                        linkError: { support: true, averageNum: 1, portNum: 8 },
                        temperature: { support: false, averageNum: 0 },
                    }));
                case 'GET v1/sites/site1/led':
                    return send(ok({ enable: state.led }));
                case 'PUT v1/sites/site1/led':
                    state.led = JSON.parse(body).enable;
                    return send(ok());
                case 'POST v1/sites/site1/devices/AA-BB-CC-00-00-01/reboot':
                case 'POST v1/sites/site1/clients/11-22-33-44-55-66/block':
                case 'POST v1/sites/site1/clients/11-22-33-44-55-66/unblock':
                    return send(ok());
                default:
                    return send({ errorCode: -1, msg: `not mocked: ${req.method} ${p}` }, 404);
            }
        });
    });
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })),
    );
}

module.exports = { createMock };
