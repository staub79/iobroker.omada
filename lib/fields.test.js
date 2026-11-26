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

    it('converts band bit mask', () => {
        expect(F.bandToString(7)).to.equal('2.4G/5G/6G');
    });
});
