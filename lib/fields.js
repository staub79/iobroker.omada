'use strict';

/**
 * Field definitions. Every data category has a "basic" and an "extended" field set;
 * "all" writes every field of the API response (flattened).
 *
 * def: [stateId, sourceKeyOrFunction, type, role, unit?, extra?]
 */

const DEVICE_STATUS = { 0: 'Disconnected', 1: 'Connected', 2: 'Pending', 3: 'Heartbeat Missed', 4: 'Isolated' };
const LINK_SPEED = {
    0: 'Auto',
    1: '10M',
    2: '100M',
    3: '1000M',
    4: '2500M',
    5: '10G',
    6: '5G',
    7: '25G',
    8: '100G',
};
const RADIO = { 0: '2.4 GHz', 1: '5 GHz-1', 2: '5 GHz-2', 3: '6 GHz' };
const CONNECT_TYPE = { 0: 'wireless guest', 1: 'wireless user', 2: 'wired user' };

/**
 * @typedef {object} FieldDef
 * @property {string} id
 * @property {string | ((o: any) => any)} src
 * @property {ioBroker.CommonType} type
 * @property {string} role
 * @property {string} [unit]
 * @property {Record<string, string>} [states]
 * @property {string} [name]
 */

/** @returns {FieldDef} */
function f(id, src, type, role, unit, extra) {
    return { id, src, type, role, unit, ...(extra || {}) };
}

const DEVICE = {
    basic: [
        f('name', 'name', 'string', 'info.name'),
        f('type', 'type', 'string', 'text'),
        f('model', 'model', 'string', 'info.model'),
        f('online', (d) => d.status === 1, 'boolean', 'indicator.reachable'),
        f('status', 'status', 'number', 'value', undefined, { states: DEVICE_STATUS }),
        f('ip', 'ip', 'string', 'info.ip'),
        f('uptime', 'uptime', 'string', 'text'),
        f('firmwareVersion', 'firmwareVersion', 'string', 'info.firmware'),
        f('cpuUtil', 'cpuUtil', 'number', 'value', '%'),
        f('memUtil', 'memUtil', 'number', 'value', '%'),
    ],
    extended: [
        f('mac', 'mac', 'string', 'info.mac'),
        f('sn', 'sn', 'string', 'info.serial'),
        f('detailStatus', 'detailStatus', 'number', 'value'),
        f('lastSeen', 'lastSeen', 'number', 'date'),
        f('publicIp', 'publicIp', 'string', 'info.ip'),
        f('uplinkDeviceName', 'uplinkDeviceName', 'string', 'text'),
        f('uplinkDeviceMac', 'uplinkDeviceMac', 'string', 'info.mac'),
        f('uplinkDevicePort', 'uplinkDevicePort', 'string', 'text'),
        f('linkSpeed', 'linkSpeed', 'number', 'value', undefined, { states: LINK_SPEED }),
        f('tagName', 'tagName', 'string', 'text'),
    ],
};

const CLIENT = {
    basic: [
        f('name', (c) => c.name || c.hostName || c.mac, 'string', 'info.name'),
        f('online', (c) => c.active !== false, 'boolean', 'indicator.reachable'),
        f('ip', 'ip', 'string', 'info.ip'),
        f('wireless', 'wireless', 'boolean', 'indicator'),
        f('connectedTo', (c) => c.apName || c.switchName || c.gatewayName || '', 'string', 'text'),
        f('ssid', (c) => c.ssid || '', 'string', 'text'),
        f('rssi', 'rssi', 'number', 'value', 'dBm'),
        f('signalLevel', 'signalLevel', 'number', 'value', '%'),
        f('uptime', 'uptime', 'number', 'value', 's'),
    ],
    extended: [
        f('mac', 'mac', 'string', 'info.mac'),
        f('hostName', 'hostName', 'string', 'text'),
        f('vendor', 'vendor', 'string', 'text'),
        f('deviceType', 'deviceType', 'string', 'text'),
        f('deviceCategory', 'deviceCategory', 'string', 'text'),
        f('osName', 'osName', 'string', 'text'),
        f('connectType', 'connectType', 'number', 'value', undefined, { states: CONNECT_TYPE }),
        f('radio', 'radioId', 'number', 'value', undefined, { states: RADIO }),
        f('channel', 'channel', 'number', 'value'),
        f('rxRate', 'rxRate', 'number', 'value', 'kbit/s'),
        f('txRate', 'txRate', 'number', 'value', 'kbit/s'),
        f('activityDown', 'activity', 'number', 'value', 'B/s'),
        f('activityUp', 'uploadActivity', 'number', 'value', 'B/s'),
        f('trafficDown', 'trafficDown', 'number', 'value', 'B'),
        f('trafficUp', 'trafficUp', 'number', 'value', 'B'),
        f('healthScore', 'healthScore', 'number', 'value'),
        f('lastSeen', 'lastSeen', 'number', 'date'),
        f('vlan', 'vid', 'number', 'value'),
        f('networkName', 'networkName', 'string', 'text'),
        f('port', (c) => c.portName || c.port, 'string', 'text'),
        f('blocked', 'blocked', 'boolean', 'indicator'),
    ],
};

const WAN = {
    basic: [
        f('name', 'name', 'string', 'info.name'),
        f('connected', (w) => w.status === 1, 'boolean', 'indicator.connected'),
        f('internet', (w) => w.internetState === 1, 'boolean', 'indicator.connected'),
        f('ip', 'ip', 'string', 'info.ip'),
        f('proto', 'proto', 'string', 'text'),
        f('latency', 'latency', 'number', 'value', 'ms'),
        f('loss', 'loss', 'number', 'value', '%'),
        f('rxRate', 'rxRate', 'number', 'value', 'KB/s'),
        f('txRate', 'txRate', 'number', 'value', 'KB/s'),
    ],
    extended: [
        f('isp', 'isp', 'string', 'text'),
        f('mode', 'mode', 'number', 'value', undefined, { states: { 0: 'WAN', 1: 'LAN' } }),
        f('speed', 'speed', 'number', 'value', undefined, { states: { 1: '10M', 2: '100M', 3: '1000M' } }),
        f('rx', 'rx', 'number', 'value', 'B'),
        f('tx', 'tx', 'number', 'value', 'B'),
        f('rxPkt', 'rxPkt', 'number', 'value'),
        f('txPkt', 'txPkt', 'number', 'value'),
        f('healthLevel', 'healthLevel', 'number', 'value'),
        f('ip2', 'ip2', 'string', 'info.ip'),
    ],
};

const SSID = [
    f('name', 'name', 'string', 'info.name'),
    f('wlanGroup', 'wlanName', 'string', 'text'),
    f('band', (s) => bandToString(s.band), 'string', 'text'),
    f('broadcast', 'broadcast', 'boolean', 'indicator'),
    f('guestNetwork', 'guestNetEnable', 'boolean', 'indicator'),
    f('vlanId', (s) => (s.vlanEnable ? s.vlanId : 0), 'number', 'value'),
];

const OVERVIEW = [
    f('totalClients', 'totalClientNum', 'number', 'value'),
    f('wiredClients', 'wiredClientNum', 'number', 'value'),
    f('wirelessClients', 'wirelessClientNum', 'number', 'value'),
    f('guestClients', 'guestNum', 'number', 'value'),
    f('totalAps', 'totalApNum', 'number', 'value'),
    f('connectedAps', 'connectedApNum', 'number', 'value'),
    f('disconnectedAps', 'disconnectedApNum', 'number', 'value'),
    f('isolatedAps', 'isolatedApNum', 'number', 'value'),
    f('totalSwitches', 'totalSwitchNum', 'number', 'value'),
    f('connectedSwitches', 'connectedSwitchNum', 'number', 'value'),
    f('disconnectedSwitches', 'disconnectedSwitchNum', 'number', 'value'),
    f('totalGateways', 'totalGatewayNum', 'number', 'value'),
    f('connectedGateways', 'connectedGatewayNum', 'number', 'value'),
    f('disconnectedGateways', 'disconnectedGatewayNum', 'number', 'value'),
    f('totalPorts', 'totalPorts', 'number', 'value'),
    f('availablePorts', 'availablePorts', 'number', 'value'),
    f('powerConsumption', 'powerConsumption', 'number', 'value.power', 'W'),
    f('netUsage', 'netUsage', 'number', 'value', '%'),
];

function bandToString(band) {
    if (typeof band !== 'number') {
        return '';
    }
    const parts = [];
    band & 1 && parts.push('2.4G');
    band & 2 && parts.push('5G');
    band & 4 && parts.push('6G');
    return parts.join('/');
}

/**
 * Returns the field list for a category and detail level ("basic" | "extended").
 *
 * @param {{basic: FieldDef[], extended: FieldDef[]}} category
 * @param {string} level
 */
function fieldsFor(category, level) {
    return level === 'extended' ? [...category.basic, ...category.extended] : category.basic;
}

/**
 * Converts an API object into a list of [id, value, common] using the given field definitions.
 * Fields whose source value is undefined are skipped.
 *
 * @param {any} obj
 * @param {FieldDef[]} fields
 */
function mapFields(obj, fields) {
    const out = [];
    for (const def of fields) {
        let val = typeof def.src === 'function' ? def.src(obj) : obj[def.src];
        if (val === undefined) {
            continue;
        }
        if (val !== null && def.type === 'string' && typeof val !== 'string') {
            val = String(val);
        }
        out.push({ id: def.id, val, common: commonFromDef(def) });
    }
    return out;
}

/** @param {FieldDef} def */
function commonFromDef(def) {
    /** @type {any} */
    const common = { name: def.name || def.id, type: def.type, role: def.role, read: true, write: false };
    if (def.unit) {
        common.unit = def.unit;
    }
    if (def.states) {
        common.states = def.states;
    }
    return common;
}

/**
 * Flattens an object for the "all fields" mode. Nested objects become sub ids (up to maxDepth),
 * arrays are stored as JSON strings to avoid an explosion of objects.
 *
 * @param {any} obj
 * @param {string} [prefix]
 * @param {number} [maxDepth]
 */
function flatten(obj, prefix = '', maxDepth = 3) {
    const out = [];
    for (const [key, raw] of Object.entries(obj || {})) {
        const id = prefix ? `${prefix}.${sanitizeId(key)}` : sanitizeId(key);
        if (raw === null || raw === undefined) {
            continue;
        }
        if (Array.isArray(raw)) {
            out.push({ id, val: JSON.stringify(raw), common: { name: key, type: 'string', role: 'json', read: true, write: false } });
        } else if (typeof raw === 'object') {
            if (maxDepth > 1) {
                out.push(...flatten(raw, id, maxDepth - 1));
            } else {
                out.push({ id, val: JSON.stringify(raw), common: { name: key, type: 'string', role: 'json', read: true, write: false } });
            }
        } else {
            const type = typeof raw === 'boolean' ? 'boolean' : typeof raw === 'number' ? 'number' : 'string';
            const role = type === 'boolean' ? 'indicator' : type === 'number' ? 'value' : 'text';
            out.push({ id, val: type === 'string' ? String(raw) : raw, common: { name: key, type, role, read: true, write: false } });
        }
    }
    return out;
}

/**
 * Makes a string usable as part of an ioBroker object id.
 *
 * @param {string} s
 */
function sanitizeId(s) {
    return String(s)
        .trim()
        .replace(/[\][*,;'"`<>\\?\s.]+/g, '_')
        .replace(/[^\p{L}\p{N}_\-]/gu, '_');
}

/**
 * Normalizes a MAC address to the Omada format AA-BB-CC-DD-EE-FF.
 *
 * @param {string} mac
 */
function normalizeMac(mac) {
    const hex = String(mac || '')
        .toUpperCase()
        .replace(/[^0-9A-F]/g, '');
    if (hex.length !== 12) {
        return '';
    }
    return hex.match(/.{2}/g).join('-');
}

module.exports = {
    DEVICE,
    CLIENT,
    WAN,
    SSID,
    OVERVIEW,
    fieldsFor,
    mapFields,
    flatten,
    sanitizeId,
    normalizeMac,
    bandToString,
};
