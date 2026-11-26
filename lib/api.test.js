'use strict';
const { expect } = require('chai');
const { OmadaApi, OmadaApiError } = require('./api');
const { createMock } = require('../test/lib/mockController');

describe('OmadaApi', () => {
    let mock;
    let api;
    before(async () => {
        mock = await createMock();
    });
    after(() => mock.server.close());
    beforeEach(() => {
        api = new OmadaApi({ baseUrl: mock.url, clientId: 'id', clientSecret: 'secret' });
    });

    it('discovers the omadacId and logs in', async () => {
        await api.login();
        expect(api.omadacId).to.equal('cid123');
        expect(api.token).to.match(/^tok/);
    });

    it('rejects wrong credentials', async () => {
        api.clientSecret = 'wrong';
        await expect(api.login()).to.be.rejectedWith(OmadaApiError, /invalid/);
    });

    it('reads sites, devices and overview', async () => {
        const sites = await api.getSites();
        expect(sites.data).to.have.length(2);
        expect((await api.getDevices('site1')).data).to.have.length(3);
        expect((await api.getOverview('site1')).totalClientNum).to.equal(2);
    });

    it('re-authenticates once when the token expired', async () => {
        await api.login();
        const before = mock.state.tokens;
        mock.state.expireNext = true;
        const res = await api.getOverview('site1');
        expect(res.totalClientNum).to.equal(2);
        expect(mock.state.tokens).to.equal(before + 1);
    });

    it('filters clients by connection type (v2 endpoint)', async () => {
        expect((await api.getClients('site1', { wireless: true })).data).to.have.length(1);
        expect((await api.getClients('site1', {})).data).to.have.length(2);
    });

    it('collects SSIDs of all WLAN groups and switches one', async () => {
        let ssids = await api.getSsids('site1');
        expect(ssids.map((s) => s.name)).to.deep.equal(['Home', 'Guest']);
        expect(ssids[1].wlanId).to.equal('w1');
        await api.setSsidEnabled('site1', 's2', true);
        ssids = await api.getSsids('site1');
        expect(ssids[1].ssidEnable).to.equal(true);
    });

    it('reads dashboard distributions and AP / switch statistics', async () => {
        expect((await api.getAssociationTimeDistribution('site1', 24)).lessThan2sNum).to.equal(40);
        expect((await api.getRssiDistribution('site1')).distribution5G.moreThan45).to.equal(1);
        expect((await api.getApRadios('site1', 'AA-BB-CC-00-00-01')).wp2g.actualChannel).to.equal('6');
        expect((await api.getApHealth('site1', 'AA-BB-CC-00-00-01', 60)).score).to.equal(9);
        expect((await api.getSwitchHealth('site1', 'AA-BB-CC-00-00-02', 60)).linkError.averageNum).to.equal(1);
    });

    it('throws OmadaApiError for API errors', async () => {
        await expect(api.request('get', 'sites/unknown/x')).to.be.rejectedWith(OmadaApiError);
    });
});
