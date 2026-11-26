'use strict';
const { expect } = require('chai');
const F = require('./fields');

describe('fields', () => {
    it('maps basic device fields with derived online flag', () => {
        const out = F.mapFields({ name: 'AP', status: 1, type: 'ap', cpuUtil: 5 }, F.fieldsFor(F.DEVICE, 'basic'));
        const byId = Object.fromEntries(out.map((s) => [s.id, s.val]));
        expect(byId).to.include({ name: 'AP', online: true, status: 1, cpuUtil: 5 });
        expect(byId).to.not.have.property('sn');
    });

    it('extended adds more fields than basic', () => {
        expect(F.fieldsFor(F.CLIENT, 'extended').length).to.be.greaterThan(F.fieldsFor(F.CLIENT, 'basic').length);
    });

    it('flattens nested objects and stores arrays as JSON', () => {
        const out = F.flatten({ a: 1, b: { c: 'x' }, list: [1, 2], skip: null });
        expect(out.map((s) => s.id)).to.deep.equal(['a', 'b.c', 'list']);
        expect(out[2].val).to.equal('[1,2]');
        expect(out[2].common.role).to.equal('json');
    });

    it('normalizes MAC addresses', () => {
        expect(F.normalizeMac('aa:bb:cc:dd:ee:ff')).to.equal('AA-BB-CC-DD-EE-FF');
        expect(F.normalizeMac('aabb.ccdd.eeff')).to.equal('AA-BB-CC-DD-EE-FF');
        expect(F.normalizeMac('nope')).to.equal('');
    });

    it('sanitizes ids', () => {
        expect(F.sanitizeId('Mein Haus.1*')).to.equal('Mein_Haus_1_');
    });

    it('builds object keys from names, duplicates get the id as suffix', () => {
        const keys = F.buildKeys(
            [
                { id: '08-3A-8D-C1-6B-11', name: 'shellyplug-s-WaschmaschineRe' },
                { id: 'AA-AA-AA-AA-AA-01', name: 'Kamera' },
                { id: 'AA-AA-AA-AA-AA-02', name: 'kamera' },
                { id: 'AA-AA-AA-AA-AA-03' },
            ],
            'name',
        );
        expect([...keys.values()]).to.deep.equal([
            'shellyplug-s-WaschmaschineRe',
            'Kamera_AA-AA-AA-AA-AA-01',
            'kamera_AA-AA-AA-AA-AA-02',
            'AA-AA-AA-AA-AA-03',
        ]);
        expect(F.buildKeys([{ id: 'AA-AA-AA-AA-AA-01', name: 'x' }], 'mac').get('AA-AA-AA-AA-AA-01')).to.equal('AA-AA-AA-AA-AA-01');
    });

    it('maps AP radio data incl. unknown counters', () => {
        const out = Object.fromEntries(
            F.mapRadio({ actualChannel: '6', rxUtil: 10, txUtil: 5, interUtil: 15 }, { rx: 1, rxMcastPkts: 7 }).map((s) => [s.id, s.val]),
        );
        expect(out).to.include({ channel: '6', channelUsage: 30, interference: 15, rx: 1, rxMcastPkts: 7 });
    });

    it('maps health values and skips unsupported dimensions', () => {
        const out = Object.fromEntries(
            F.mapFields({ score: 9, packetLoss: { averageFloat: 0.5 }, temperature: { support: false, averageNum: 0 } }, F.SWITCH_HEALTH).map((s) => [s.id, s.val]),
        );
        expect(out).to.deep.equal({ score: 9, packetLossRate: 0.5 });
    });

    it('converts band bit mask', () => {
        expect(F.bandToString(7)).to.equal('2.4G/5G/6G');
    });
});
