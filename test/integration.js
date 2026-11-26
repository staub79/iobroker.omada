const path = require('path');
const { tests } = require('@iobroker/testing');
const { expect } = require('chai');
const { createMock } = require('./lib/mockController');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Adapter against a mocked Omada controller', (getHarness) => {
            let harness;
            let mock;
            before(async () => {
                mock = await createMock();
                harness = getHarness();
            });
            after(() => mock.server.close());

            const get = (id) => harness.states.getStateAsync(`omada.0.${id}`);

            it('polls only the enabled categories and executes commands', async function () {
                this.timeout(60000);
                await harness.changeAdapterConfig('omada', {
                    native: {
                        controllerUrl: mock.url,
                        clientId: 'id',
                        clientSecret: 'secret',
                        sites: 'Default',
                        devicesSwitch: false,
                        deviceControl: true,
                        wifiOnboarding: true,
                        wifiRssi: true,
                        apHealth: true,
                        apRadioStats: true,
                        wanEnabled: true,
                        ssidsEnabled: true,
                        ssidControl: true,
                        alertsEnabled: true,
                        ledEnabled: true,
                        clientsMode: 'watchlist',
                        clientControl: true,
                        clientsWatchlist: [
                            { name: 'Handy Max', mac: '11:22:33:44:55:66' },
                            { name: 'Laptop', mac: 'de:ad:be:ef:00:01' },
                        ],
                    },
                });
                await harness.startAdapterAndWait();
                await sleep(4000);

                expect((await get('info.connection')).val).to.equal(true);
                // site filter
                expect(await harness.objects.getObjectAsync('omada.0.sites.Other')).to.not.be.ok;
                // overview
                expect((await get('sites.Default.overview.totalClients')).val).to.equal(2);
                // onboarding time and RSSI distribution
                expect((await get('sites.Default.overview.onboarding.lessThan2s')).val).to.equal(40);
                expect((await get('sites.Default.overview.onboarding.failed')).val).to.equal(3);
                expect((await get('sites.Default.overview.rssi.all.fair')).val).to.equal(3);
                expect((await get('sites.Default.overview.rssi.band5g.excellent')).val).to.equal(1);
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.overview.rssi.band6g')).to.not.be.ok;
                // devices by name: switch filtered out, basic level only
                expect((await get('sites.Default.devices.AP_Flur.online')).val).to.equal(true);
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.devices.Switch')).to.not.be.ok;
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.devices.AP_Flur.sn')).to.not.be.ok;
                // AP statistics
                expect((await get('sites.Default.devices.AP_Flur.clients')).val).to.equal(1);
                expect((await get('sites.Default.devices.AP_Flur.clients5g')).val).to.equal(1);
                expect((await get('sites.Default.devices.AP_Flur.radio2g.channelUsage')).val).to.equal(30);
                expect((await get('sites.Default.devices.AP_Flur.radio2g.txRetryPkts')).val).to.equal(3);
                expect((await get('sites.Default.devices.AP_Flur.radio2g.rxMcastPkts')).val).to.equal(7);
                expect((await get('sites.Default.devices.AP_Flur.radio5g.channel')).val).to.equal('36');
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.devices.AP_Flur.radio6g')).to.not.be.ok;
                expect((await get('sites.Default.devices.AP_Flur.health.channelUsage2g')).val).to.equal(30);
                expect((await get('sites.Default.devices.AP_Flur.health.channelInterference2g')).val).to.equal(15);
                expect((await get('sites.Default.devices.AP_Flur.health.transmissionScore')).val).to.equal(8);
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.devices.AP_Flur.health.channelUsage6g')).to.not.be.ok;
                // WAN: only WAN ports
                expect((await get('sites.Default.wan.Router.WAN1.internet')).val).to.equal(true);
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.wan.Router.LAN2')).to.not.be.ok;
                // SSIDs by name, alerts, led
                expect((await get('sites.Default.ssids.Guest.enabled')).val).to.equal(false);
                expect((await get('sites.Default.alerts.unresolved')).val).to.equal(4);
                expect((await get('sites.Default.led')).val).to.equal(true);
                // watchlist
                expect((await get('clients.Handy_Max.online')).val).to.equal(true);
                expect((await get('clients.Handy_Max.name')).val).to.equal('Handy Max');
                expect((await get('clients.Laptop.online')).val).to.equal(false);
                // no client objects per site in watchlist mode
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.clients')).to.not.be.ok;

                // commands
                mock.state.requests.length = 0;
                await harness.states.setStateAsync('omada.0.sites.Default.ssids.Guest.enabled', { val: true, ack: false });
                await harness.states.setStateAsync('omada.0.sites.Default.led', { val: false, ack: false });
                await harness.states.setStateAsync('omada.0.sites.Default.devices.AP_Flur.reboot', { val: true, ack: false });
                await harness.states.setStateAsync('omada.0.clients.Handy_Max.block', { val: true, ack: false });
                await sleep(2000);
                expect(mock.state.requests).to.include.members([
                    'PATCH /openapi/v1/cid123/sites/site1/wireless-network/ssids/s2/enable',
                    'PUT /openapi/v1/cid123/sites/site1/led',
                    'POST /openapi/v1/cid123/sites/site1/devices/AA-BB-CC-00-00-01/reboot',
                    'POST /openapi/v1/cid123/sites/site1/clients/11-22-33-44-55-66/block',
                ]);
                expect(mock.state.ssidEnable.s2).to.equal(true);
                expect((await get('sites.Default.led')).ack).to.equal(true);
                await harness.stopAdapter();
            });

        });

        suite('Client mode "all"', (getHarness) => {
            let harness;
            let mock;
            before(async () => {
                mock = await createMock();
                harness = getHarness();
            });
            after(() => mock.server.close());
            const get = (id) => harness.states.getStateAsync(`omada.0.${id}`);

            it('mode "all" with wireless filter, extended level, removes disabled categories', async function () {
                this.timeout(60000);
                // leftovers of a previous configuration that must be removed
                await harness.objects.setObjectAsync('omada.0.sites.Default', { type: 'device', common: { name: 'Default' }, native: {} });
                await harness.objects.setObjectAsync('omada.0.sites.Default.ssids', { type: 'channel', common: { name: 'x' }, native: {} });
                await harness.objects.setObjectAsync('omada.0.clients', { type: 'channel', common: { name: 'x' }, native: {} });
                await harness.objects.setObjectAsync('omada.0.sites.Default.devices.AA-BB-CC-00-00-01.sn', { type: 'state', common: { name: 'sn', type: 'string', role: 'text', read: true, write: false }, native: {} });
                // client object of the old MAC based id scheme
                await harness.objects.setObjectAsync('omada.0.sites.Default.clients', { type: 'channel', common: { name: 'Clients' }, native: {} });
                await harness.objects.setObjectAsync('omada.0.sites.Default.clients.11-22-33-44-55-66', { type: 'channel', common: { name: 'Handy' }, native: { mac: '11-22-33-44-55-66' } });
                await harness.objects.setObjectAsync('omada.0.sites.Default.clients.11-22-33-44-55-66.ip', { type: 'state', common: { name: 'ip', type: 'string', role: 'text', read: true, write: false }, native: {} });
                await harness.changeAdapterConfig('omada', {
                    native: {
                        controllerUrl: mock.url,
                        clientId: 'id',
                        clientSecret: 'secret',
                        clientsMode: 'all',
                        switchHealth: true,
                        clientControl: true,
                        clientsConnection: 'wireless',
                        clientsLevel: 'extended',
                        ssidsEnabled: false,
                        wanEnabled: false,
                        devicesLevel: 'basic',
                    },
                });
                await harness.startAdapterAndWait();
                await sleep(4000);
                expect((await get('sites.Default.clients.Handy.rssi')).val).to.equal(-55);
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.clients.Handy.mac')).to.be.ok;
                // old MAC based object was replaced by the name based one
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.clients.11-22-33-44-55-66')).to.not.be.ok;
                // wired client filtered out
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.clients.shellyplug-s-WaschmaschineRe')).to.not.be.ok;
                // switch statistics
                expect((await get('sites.Default.devices.Switch.clients')).val).to.equal(1);
                expect((await get('sites.Default.devices.Switch.health.packetLossRate')).val).to.equal(0.5);
                expect((await get('sites.Default.devices.Switch.health.errorFrameRate')).val).to.equal(0.1);
                expect((await get('sites.Default.devices.Switch.health.faultyPorts')).val).to.equal(1);
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.devices.Switch.health.temperature')).to.not.be.ok;
                // block command resolves the MAC of a name based client
                mock.state.requests.length = 0;
                await harness.states.setStateAsync('omada.0.sites.Default.clients.Handy.block', { val: true, ack: false });
                await sleep(1500);
                expect(mock.state.requests).to.include('POST /openapi/v1/cid123/sites/site1/clients/11-22-33-44-55-66/block');
                expect((await get('sites.Default.clients.count')).val).to.equal(1);
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.ssids')).to.not.be.ok;
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.wan')).to.not.be.ok;
                expect(await harness.objects.getObjectAsync('omada.0.clients')).to.not.be.ok;
                // outdated state of a previous detail level is swept
                expect(await harness.objects.getObjectAsync('omada.0.sites.Default.devices.AA-BB-CC-00-00-01')).to.not.be.ok;
                expect((await get('sites.Default.devices.AP_Flur.online')).val).to.equal(true);
                await harness.stopAdapter();
            });
        });
    },
});
