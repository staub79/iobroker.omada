'use strict';

const utils = require('@iobroker/adapter-core');
const { OmadaApi, OmadaApiError } = require('./lib/api');
const F = require('./lib/fields');

/** Minimum polling interval per category in seconds. */
const MIN_INTERVAL = 10;

class Omada extends utils.Adapter {
    /** @param {Partial<utils.AdapterOptions>} [options] */
    constructor(options = {}) {
        super({ ...options, name: 'omada' });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));

        /** @type {OmadaApi | null} */
        this.api = null;
        /** @type {Array<{siteId: string, name: string, key: string}>} */
        this.sites = [];
        /** @type {Record<string, NodeJS.Timeout>} */
        this.timers = {};
        /** serialises all requests so the controller never gets bursts */
        this.queue = Promise.resolve();
        /** object ids created in this run */
        this.createdObjects = new Set();
        /** ids written by the first run of a category (for cleanup of outdated objects) */
        this.sweepDone = new Set();
        /** last error message per category (to avoid log spam) */
        this.lastError = {};
        /** devices per site (cache for WAN status) */
        this.deviceCache = {};
        /** mac -> {siteId, lastPresent, objectId} for clients currently known */
        this.clientInfo = new Map();
        /** watchlist: objectKey -> {mac, name} */
        this.watchlist = new Map();
        this.unloading = false;
    }

    // ================================================================ lifecycle

    async onReady() {
        await this.setStateAsync('info.connection', false, true);
        const c = this.config;

        if (!c.controllerUrl || !c.clientId || !c.clientSecret) {
            this.log.error('Please enter controller URL, Client ID and Client Secret in the instance settings.');
            return;
        }

        this.api = new OmadaApi({
            baseUrl: c.controllerUrl,
            clientId: c.clientId,
            clientSecret: c.clientSecret,
            omadacId: c.omadacId,
            ignoreTlsErrors: c.ignoreTlsErrors,
            timeout: (Number(c.requestTimeout) || 15) * 1000,
            log: this.log,
        });

        for (const entry of Array.isArray(c.clientsWatchlist) ? c.clientsWatchlist : []) {
            const mac = F.normalizeMac(entry && entry.mac);
            if (!mac) {
                entry && entry.mac && this.log.warn(`Watchlist: invalid MAC address "${entry.mac}" ignored`);
                continue;
            }
            const key = F.sanitizeId(entry.name || mac);
            this.watchlist.set(key, { mac, name: entry.name || mac });
        }

        await this.removeDisabledCategories();
        this.subscribeStates('*');

        if (!(await this.connect())) {
            // retry the whole start-up in 60 s
            this.timers.reconnect = setTimeout(() => this.restartPolling(), 60 * 1000);
            return;
        }
        this.startPolling();
    }

    /** @param {() => void} callback */
    onUnload(callback) {
        try {
            this.unloading = true;
            for (const t of Object.values(this.timers)) {
                clearTimeout(t);
            }
            this.setState('info.connection', false, true);
        } finally {
            callback();
        }
    }

    async restartPolling() {
        if (this.unloading) {
            return;
        }
        if (await this.connect()) {
            this.startPolling();
        } else {
            this.timers.reconnect = setTimeout(() => this.restartPolling(), 60 * 1000);
        }
    }

    /** Login and read the site list. */
    async connect() {
        try {
            await this.api.login();
            this.log.info(`Connected to Omada controller ${this.api.baseUrl} (Omada ID ${this.api.omadacId})`);
            await this.loadSites();
            await this.setStateAsync('info.connection', true, true);
            return true;
        } catch (e) {
            this.log.error(`Connection to Omada controller failed: ${errText(e)}`);
            await this.setStateAsync('info.connection', false, true);
            return false;
        }
    }

    async loadSites() {
        const res = await this.api.getSites();
        const filter = String(this.config.sites || '')
            .split(/[,;\n]/)
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
        const all = res.data || [];
        this.sites = all
            .filter(
                (s) =>
                    !filter.length ||
                    filter.includes(String(s.name).toLowerCase()) ||
                    filter.includes(String(s.siteId).toLowerCase()),
            )
            .map((s) => ({ siteId: s.siteId, name: s.name, key: F.sanitizeId(s.name || s.siteId), raw: s }));
        this.log.info(
            `Found ${all.length} site(s), using ${this.sites.length}: ${this.sites.map((s) => s.name).join(', ')}`,
        );
        if (filter.length && !this.sites.length) {
            this.log.warn(`None of the configured sites (${this.config.sites}) exists on the controller`);
        }
        for (const site of this.sites) {
            await this.ensureObject(`sites.${site.key}`, 'device', { name: site.name }, { siteId: site.siteId });
            await this.writeStates(`sites.${site.key}.info`, [
                { id: 'name', val: site.name, common: { name: 'Site name', type: 'string', role: 'info.name' } },
                { id: 'siteId', val: site.siteId, common: { name: 'Site ID', type: 'string', role: 'text' } },
            ]);
            await this.ensureState(`sites.${site.key}.refresh`, {
                name: 'Refresh all data of this site now',
                type: 'boolean',
                role: 'button',
                read: false,
                write: true,
            });
        }
    }

    // ================================================================ polling

    /** Category definitions: enabled flag, interval and the poll function. */
    get categories() {
        const c = this.config;
        return [
            { name: 'overview', enabled: c.overviewEnabled, interval: c.overviewInterval, fn: (s) => this.pollOverview(s) },
            { name: 'devices', enabled: c.devicesEnabled, interval: c.devicesInterval, fn: (s) => this.pollDevices(s) },
            { name: 'wan', enabled: c.wanEnabled, interval: c.wanInterval, fn: (s) => this.pollWan(s) },
            {
                name: 'clients',
                enabled: c.clientsMode === 'all',
                interval: c.clientsInterval,
                fn: (s) => this.pollClients(s),
            },
            { name: 'ssids', enabled: c.ssidsEnabled, interval: c.ssidsInterval, fn: (s) => this.pollSsids(s) },
            { name: 'alerts', enabled: c.alertsEnabled, interval: c.alertsInterval, fn: (s) => this.pollAlerts(s) },
            { name: 'led', enabled: c.ledEnabled, interval: c.ledInterval, fn: (s) => this.pollLed(s) },
            {
                name: 'watchlist',
                enabled: c.clientsMode === 'watchlist' && this.watchlist.size > 0,
                interval: c.clientsInterval,
                fn: null,
            },
        ];
    }

    startPolling() {
        for (const cat of this.categories) {
            if (!cat.enabled) {
                continue;
            }
            const interval = Math.max(MIN_INTERVAL, Number(cat.interval) || 60) * 1000;
            const loop = async () => {
                if (this.unloading) {
                    return;
                }
                await this.runCategory(cat);
                if (!this.unloading) {
                    this.timers[cat.name] = setTimeout(loop, interval);
                }
            };
            loop();
        }
    }

    /**
     * Runs one category for all sites inside the request queue.
     *
     * @param {{name: string, fn: ((site: any) => Promise<void>) | null}} cat
     */
    runCategory(cat) {
        const job = async () => {
            let ok = true;
            if (cat.name === 'watchlist') {
                ok = await this.guard(cat.name, () => this.pollWatchlist());
            } else {
                for (const site of this.sites) {
                    ok = (await this.guard(`${cat.name}:${site.key}`, () => cat.fn(site))) && ok;
                }
            }
            await this.setStateAsync('info.requestCount', this.api.requestCount, true);
            if (ok) {
                await this.setStateAsync('info.lastUpdate', Date.now(), true);
            }
        };
        this.queue = this.queue.then(job, job);
        return this.queue;
    }

    /**
     * Executes fn, logs errors only once per category until it works again.
     *
     * @param {string} key
     * @param {() => Promise<void>} fn
     */
    async guard(key, fn) {
        try {
            await fn();
            if (this.lastError[key]) {
                this.log.info(`${key}: working again`);
                delete this.lastError[key];
            }
            await this.setStateChangedAsync('info.connection', true, true);
            return true;
        } catch (e) {
            const msg = errText(e);
            if (this.lastError[key] !== msg) {
                this.log.warn(`${key}: ${msg}`);
                this.lastError[key] = msg;
            } else {
                this.log.debug(`${key}: ${msg}`);
            }
            if (!(e instanceof OmadaApiError) || e.httpStatus === undefined || e.errorCode === undefined) {
                // network problem / controller unreachable
                await this.setStateChangedAsync('info.connection', false, true);
            }
            return false;
        }
    }

    // ---------------------------------------------------------------- overview

    async pollOverview(site) {
        const data = await this.api.getOverview(site.siteId);
        const base = `sites.${site.key}.overview`;
        await this.ensureObject(base, 'channel', { name: 'Site overview' });
        await this.writeStates(base, F.mapFields(data || {}, F.OVERVIEW));
        await this.writeRawJson(base, data);
        await this.sweep(base);
    }

    // ---------------------------------------------------------------- devices

    async fetchDevices(site) {
        const res = await this.api.getDevices(site.siteId);
        this.deviceCache[site.siteId] = { ts: Date.now(), data: res.data || [] };
        return res.data || [];
    }

    async pollDevices(site) {
        const c = this.config;
        const types = { ap: c.devicesAp, switch: c.devicesSwitch, gateway: c.devicesGateway };
        const devices = (await this.fetchDevices(site)).filter((d) => types[d.type] !== false);
        const base = `sites.${site.key}.devices`;
        await this.ensureObject(base, 'channel', { name: 'Omada devices' });

        for (const dev of devices) {
            const mac = F.normalizeMac(dev.mac);
            if (!mac) {
                continue;
            }
            const id = `${base}.${mac}`;
            await this.ensureObject(id, 'channel', { name: dev.name || mac }, { mac, siteId: site.siteId, type: dev.type });
            const states = c.devicesLevel === 'all' ? F.flatten(dev) : F.mapFields(dev, F.fieldsFor(F.DEVICE, c.devicesLevel));
            await this.writeStates(id, states);
            if (c.deviceControl) {
                await this.ensureState(`${id}.reboot`, {
                    name: 'Reboot device',
                    type: 'boolean',
                    role: 'button',
                    read: false,
                    write: true,
                });
                await this.ensureState(`${id}.locate`, {
                    name: 'Locate device (LED flashing)',
                    type: 'boolean',
                    role: 'switch',
                    read: true,
                    write: true,
                    def: false,
                });
            }
        }
        await this.writeRawJson(base, devices);
        await this.sweep(base);
    }

    // ---------------------------------------------------------------- WAN

    async pollWan(site) {
        const c = this.config;
        let cache = this.deviceCache[site.siteId];
        const maxAge = Math.max(MIN_INTERVAL, Number(c.devicesInterval) || 60) * 1000 * 2;
        if (!cache || !c.devicesEnabled || Date.now() - cache.ts > Math.max(maxAge, 10 * 60 * 1000)) {
            await this.fetchDevices(site);
            cache = this.deviceCache[site.siteId];
        }
        const gateways = cache.data.filter((d) => d.type === 'gateway' && d.status === 1);
        const base = `sites.${site.key}.wan`;
        await this.ensureObject(base, 'channel', { name: 'WAN status of the gateway' });
        for (const gw of gateways) {
            const mac = F.normalizeMac(gw.mac);
            const ports = (await this.api.getWanStatus(site.siteId, mac)) || [];
            const wanPorts = (Array.isArray(ports) ? ports : []).filter((p) => p.mode === undefined || p.mode === 0);
            const gwId = `${base}.${mac}`;
            await this.ensureObject(gwId, 'folder', { name: gw.name || mac });
            for (const port of wanPorts) {
                const portKey = F.sanitizeId(port.name || `port${port.port}`);
                const id = `${gwId}.${portKey}`;
                await this.ensureObject(id, 'channel', { name: port.portDesc || port.name || portKey });
                const states =
                    c.wanLevel === 'all' ? F.flatten(port) : F.mapFields(port, F.fieldsFor(F.WAN, c.wanLevel));
                await this.writeStates(id, states);
            }
            await this.writeRawJson(gwId, wanPorts);
        }
        await this.sweep(base);
    }

    // ---------------------------------------------------------------- clients

    connectionFilter() {
        const t = this.config.clientsConnection;
        return t === 'wireless' ? { wireless: true } : t === 'wired' ? { wireless: false } : {};
    }

    clientStates(client) {
        const level = this.config.clientsLevel;
        return level === 'all' ? F.flatten(client) : F.mapFields(client, F.fieldsFor(F.CLIENT, level));
    }

    async ensureClientControls(id) {
        if (!this.config.clientControl) {
            return;
        }
        await this.ensureState(`${id}.block`, {
            name: 'Block client (true) / unblock (false)',
            type: 'boolean',
            role: 'switch',
            read: true,
            write: true,
            def: false,
        });
        await this.ensureState(`${id}.reconnect`, {
            name: 'Force reconnect (wireless clients)',
            type: 'boolean',
            role: 'button',
            read: false,
            write: true,
        });
    }

    /** Mode "all": every (filtered) online client of a site. */
    async pollClients(site) {
        const res = await this.api.getClients(site.siteId, this.connectionFilter());
        const base = `sites.${site.key}.clients`;
        await this.ensureObject(base, 'channel', { name: 'Clients' });
        const now = Date.now();
        const present = new Set();

        for (const client of res.data || []) {
            const mac = F.normalizeMac(client.mac);
            if (!mac) {
                continue;
            }
            present.add(mac);
            const id = `${base}.${mac}`;
            await this.ensureObject(id, 'channel', { name: client.name || client.hostName || mac }, { mac });
            await this.writeStates(id, this.clientStates(client));
            await this.ensureClientControls(id);
            this.clientInfo.set(mac, { siteId: site.siteId, lastPresent: now, objectId: id });
        }

        // clients that are known as objects but no longer online
        if (!this.sweepDone.has(base)) {
            // first run after start: register already existing client channels
            const existing = await this.getObjectViewAsync('system', 'channel', {
                startkey: `${this.namespace}.${base}.`,
                endkey: `${this.namespace}.${base}.香`,
            });
            for (const row of existing.rows) {
                const mac = row.id.split('.').pop();
                if (!present.has(mac) && !this.clientInfo.has(mac)) {
                    this.clientInfo.set(mac, { siteId: site.siteId, lastPresent: now, objectId: row.id.slice(this.namespace.length + 1) });
                }
            }
            this.sweepDone.add(base);
        }
        const removeAfter = (Number(this.config.clientsRemoveAfter) || 0) * 60 * 1000;
        for (const [mac, info] of this.clientInfo) {
            if (info.siteId !== site.siteId || present.has(mac)) {
                continue;
            }
            if (removeAfter > 0 && now - info.lastPresent > removeAfter) {
                this.log.debug(`Removing client ${mac} (offline for more than ${this.config.clientsRemoveAfter} min)`);
                await this.delObjectAsync(info.objectId, { recursive: true });
                this.forgetObjects(info.objectId);
                this.clientInfo.delete(mac);
            } else {
                await this.setStateChangedAsync(`${info.objectId}.online`, false, true);
            }
        }
        await this.writeStates(`${base}`, [
            { id: 'count', val: present.size, common: { name: 'Number of online clients', type: 'number', role: 'value' } },
        ]);
        await this.writeRawJson(base, res.data);
    }

    /** Mode "watchlist": only the configured clients, independent of the site. */
    async pollWatchlist() {
        const online = new Map();
        for (const site of this.sites) {
            const res = await this.api.getClients(site.siteId, {});
            for (const client of res.data || []) {
                const mac = F.normalizeMac(client.mac);
                mac && online.set(mac, { client, siteId: site.siteId });
            }
        }
        await this.ensureObject('clients', 'channel', { name: 'Watched clients' });
        for (const [key, entry] of this.watchlist) {
            const id = `clients.${key}`;
            await this.ensureObject(id, 'channel', { name: entry.name }, { mac: entry.mac });
            const found = online.get(entry.mac);
            if (found) {
                const states = this.clientStates(found.client);
                const name = states.find((s) => s.id === 'name');
                name && (name.val = entry.name);
                await this.writeStates(id, states);
                await this.ensureClientControls(id);
                this.clientInfo.set(entry.mac, { siteId: found.siteId, lastPresent: Date.now(), objectId: id });
            } else {
                await this.writeStates(id, [
                    { id: 'online', val: false, common: { name: 'online', type: 'boolean', role: 'indicator.reachable' } },
                    { id: 'name', val: entry.name, common: { name: 'name', type: 'string', role: 'info.name' } },
                ]);
            }
        }
        await this.sweep('clients');
    }

    // ---------------------------------------------------------------- SSIDs

    async pollSsids(site) {
        const ssids = await this.api.getSsids(site.siteId);
        const base = `sites.${site.key}.ssids`;
        await this.ensureObject(base, 'channel', { name: 'SSIDs' });
        for (const ssid of ssids) {
            const ssidId = ssid.id || ssid.ssidId;
            const id = `${base}.${F.sanitizeId(ssidId)}`;
            await this.ensureObject(id, 'channel', { name: `${ssid.name} (${ssid.wlanName})` }, { ssidId, wlanId: ssid.wlanId });
            const states = F.mapFields(ssid, F.SSID);
            const enabled = ssid.ssidEnable !== undefined ? ssid.ssidEnable : ssid.enable;
            if (enabled !== undefined) {
                states.push({
                    id: 'enabled',
                    val: !!enabled,
                    common: {
                        name: 'SSID enabled',
                        type: 'boolean',
                        role: this.config.ssidControl ? 'switch.enable' : 'indicator',
                        write: !!this.config.ssidControl,
                    },
                });
            } else if (this.config.ssidControl) {
                await this.ensureState(`${id}.enabled`, {
                    name: 'SSID enabled',
                    type: 'boolean',
                    role: 'switch.enable',
                    read: true,
                    write: true,
                });
            }
            await this.writeStates(id, states);
        }
        await this.writeRawJson(base, ssids);
        await this.sweep(base);
    }

    // ---------------------------------------------------------------- alerts

    async pollAlerts(site) {
        const max = Math.max(0, Number(this.config.alertsMaxEntries) || 0);
        const res = (await this.api.getAlerts(site.siteId, max || 1)) || {};
        const base = `sites.${site.key}.alerts`;
        await this.ensureObject(base, 'channel', { name: 'Unresolved alerts (last 30 days)' });
        const list = res.data || [];
        const stat = res.alertLogStat || {};
        const latest = list[0];
        const states = [
            {
                id: 'unresolved',
                val: stat.unResolvedLogNum !== undefined ? stat.unResolvedLogNum : res.totalRows || list.length,
                common: { name: 'Unresolved alerts', type: 'number', role: 'value' },
            },
            {
                id: 'latestText',
                val: latest ? latest.content || '' : '',
                common: { name: 'Latest alert', type: 'string', role: 'text' },
            },
            {
                id: 'latestTime',
                val: latest ? latest.time || 0 : 0,
                common: { name: 'Time of latest alert', type: 'number', role: 'date' },
            },
        ];
        if (max > 0) {
            states.push({
                id: 'list',
                val: JSON.stringify(list.slice(0, max).map((a) => ({ time: a.time, level: a.level, module: a.module, content: a.content }))),
                common: { name: 'Latest alerts', type: 'string', role: 'json' },
            });
        }
        await this.writeStates(base, states);
        await this.sweep(base);
    }

    // ---------------------------------------------------------------- LED

    async pollLed(site) {
        const res = await this.api.getLed(site.siteId);
        if (res && typeof res.enable === 'boolean') {
            await this.writeStates(`sites.${site.key}`, [
                {
                    id: 'led',
                    val: res.enable,
                    common: { name: 'Device LEDs of the site', type: 'boolean', role: 'switch.light', write: true },
                },
            ]);
        }
    }

    // ================================================================ commands

    /**
     * @param {string} id
     * @param {ioBroker.State | null | undefined} state
     */
    async onStateChange(id, state) {
        if (!state || state.ack || !this.api) {
            return;
        }
        const rel = id.slice(this.namespace.length + 1);
        const parts = rel.split('.');
        try {
            if (rel === 'info.refresh') {
                await this.refreshAll();
                await this.setStateAsync(rel, false, true);
                return;
            }
            if (parts[0] === 'clients' && parts.length === 3) {
                await this.clientCommand(parts[1] && this.watchlist.get(parts[1])?.mac, parts[2], state.val);
                return;
            }
            if (parts[0] !== 'sites') {
                return;
            }
            const site = this.sites.find((s) => s.key === parts[1]);
            if (!site) {
                this.log.warn(`Unknown site in ${rel}`);
                return;
            }
            if (parts.length === 3 && parts[2] === 'refresh') {
                for (const cat of this.categories) {
                    if (cat.enabled && cat.fn) {
                        await this.queueJob(() => this.guard(`${cat.name}:${site.key}`, () => cat.fn(site)));
                    }
                }
                return;
            }
            if (parts.length === 3 && parts[2] === 'led') {
                await this.queueJob(() => this.api.setLed(site.siteId, state.val));
                this.log.info(`LEDs of site ${site.name} ${state.val ? 'enabled' : 'disabled'}`);
                await this.setStateAsync(rel, !!state.val, true);
                return;
            }
            if (parts[2] === 'devices' && parts.length === 5 && this.config.deviceControl) {
                const mac = parts[3];
                if (parts[4] === 'reboot') {
                    await this.queueJob(() => this.api.rebootDevice(site.siteId, mac));
                    this.log.info(`Reboot of device ${mac} triggered`);
                } else if (parts[4] === 'locate') {
                    await this.queueJob(() => this.api.locateDevice(site.siteId, mac, state.val));
                    await this.setStateAsync(rel, !!state.val, true);
                }
                return;
            }
            if (parts[2] === 'clients' && parts.length === 5) {
                await this.clientCommand(parts[3], parts[4], state.val, site.siteId);
                return;
            }
            if (parts[2] === 'ssids' && parts.length === 5 && parts[4] === 'enabled' && this.config.ssidControl) {
                const obj = await this.getObjectAsync(parts.slice(0, 4).join('.'));
                const ssidId = (obj && obj.native && obj.native.ssidId) || parts[3];
                await this.queueJob(() => this.api.setSsidEnabled(site.siteId, ssidId, state.val));
                this.log.info(`SSID ${ssidId} ${state.val ? 'enabled' : 'disabled'}`);
                await this.setStateAsync(rel, !!state.val, true);
            }
        } catch (e) {
            this.log.error(`Command ${rel} failed: ${errText(e)}`);
        }
    }

    /**
     * @param {string | undefined} mac
     * @param {string} command
     * @param {any} val
     * @param {string} [siteId]
     */
    async clientCommand(mac, command, val, siteId) {
        if (!this.config.clientControl || !mac || !['block', 'reconnect'].includes(command)) {
            return;
        }
        const info = this.clientInfo.get(mac);
        const sid = siteId || (info && info.siteId);
        if (!sid) {
            this.log.warn(`Client ${mac} is currently not known on any site`);
            return;
        }
        if (command === 'block') {
            await this.queueJob(() => this.api.blockClient(sid, mac, !!val));
            this.log.info(`Client ${mac} ${val ? 'blocked' : 'unblocked'}`);
            info && (await this.setStateAsync(`${info.objectId}.block`, !!val, true));
        } else {
            await this.queueJob(() => this.api.reconnectClient(sid, mac));
            this.log.info(`Reconnect of client ${mac} triggered`);
        }
    }

    /**
     * Runs a function inside the request queue and returns its result.
     *
     * @template T
     * @param {() => Promise<T>} fn
     * @returns {Promise<T>}
     */
    queueJob(fn) {
        const p = this.queue.then(fn, fn);
        this.queue = p.catch(() => undefined);
        return p;
    }

    async refreshAll() {
        for (const cat of this.categories) {
            if (cat.enabled) {
                await this.runCategory(cat);
            }
        }
    }

    // ================================================================ object helpers

    /**
     * @param {string} id
     * @param {'device'|'channel'|'folder'} type
     * @param {object} common
     * @param {object} [native]
     */
    async ensureObject(id, type, common, native = {}) {
        if (this.createdObjects.has(id)) {
            return;
        }
        await this.extendObjectAsync(id, { type, common, native });
        this.createdObjects.add(id);
    }

    /**
     * @param {string} id
     * @param {Partial<ioBroker.StateCommon>} common
     */
    async ensureState(id, common) {
        this.touched(id);
        if (this.createdObjects.has(id)) {
            return;
        }
        await this.extendObjectAsync(id, { type: 'state', common: { read: true, write: false, ...common }, native: {} });
        this.createdObjects.add(id);
    }

    /**
     * Creates (once) and writes a list of states.
     *
     * @param {string} base
     * @param {Array<{id: string, val: any, common: any}>} states
     */
    async writeStates(base, states) {
        for (const s of states) {
            const id = `${base}.${s.id}`;
            await this.ensureState(id, s.common);
            if (this.config.writeOnlyChanges) {
                await this.setStateChangedAsync(id, { val: s.val, ack: true });
            } else {
                await this.setStateAsync(id, { val: s.val, ack: true });
            }
        }
    }

    async writeRawJson(base, data) {
        if (!this.config.rawJson) {
            return;
        }
        await this.writeStates(base, [
            { id: 'json', val: JSON.stringify(data ?? null), common: { name: 'Raw JSON', type: 'string', role: 'json' } },
        ]);
    }

    /** remembers ids written during the first run of a category */
    touched(id) {
        if (!this.touchedIds) {
            this.touchedIds = new Set();
        }
        this.touchedIds.add(id);
    }

    /**
     * After the first successful run of a category: removes states below `base` that were not written
     * (e.g. after switching from "extended" to "basic" or devices that no longer exist).
     *
     * @param {string} base
     */
    async sweep(base) {
        if (this.sweepDone.has(base)) {
            return;
        }
        this.sweepDone.add(base);
        const prefix = `${this.namespace}.${base}.`;
        const objs = await this.getForeignObjectsAsync(`${prefix}*`);
        const keep = [...(this.touchedIds || [])].filter((id) => id.startsWith(`${base}.`));
        let removed = 0;
        for (const fullId of Object.keys(objs)) {
            const id = fullId.slice(this.namespace.length + 1);
            const obj = objs[fullId];
            const used =
                obj.type === 'state'
                    ? this.touchedIds && this.touchedIds.has(id)
                    : keep.some((k) => k.startsWith(`${id}.`)) || this.createdObjects.has(id);
            if (!used) {
                await this.delForeignObjectAsync(fullId);
                this.createdObjects.delete(id);
                removed++;
            }
        }
        removed && this.log.info(`Removed ${removed} outdated object(s) below ${base}`);
    }

    /** @param {string} prefix */
    forgetObjects(prefix) {
        for (const id of [...this.createdObjects]) {
            if (id === prefix || id.startsWith(`${prefix}.`)) {
                this.createdObjects.delete(id);
            }
        }
        for (const id of [...(this.touchedIds || [])]) {
            if (id.startsWith(`${prefix}.`)) {
                this.touchedIds.delete(id);
            }
        }
    }

    /** Deletes the objects of categories that are switched off, so disabled data really disappears. */
    async removeDisabledCategories() {
        const c = this.config;
        const disabled = [];
        !c.overviewEnabled && disabled.push('overview');
        !c.devicesEnabled && disabled.push('devices');
        !c.wanEnabled && disabled.push('wan');
        c.clientsMode !== 'all' && disabled.push('clients');
        !c.ssidsEnabled && disabled.push('ssids');
        !c.alertsEnabled && disabled.push('alerts');

        const siteObjs = await this.getObjectViewAsync('system', 'device', {
            startkey: `${this.namespace}.sites.`,
            endkey: `${this.namespace}.sites.香`,
        });
        for (const row of siteObjs.rows) {
            const siteId = row.id.slice(this.namespace.length + 1);
            for (const cat of disabled) {
                if (await this.getObjectAsync(`${siteId}.${cat}`)) {
                    this.log.info(`Removing objects of disabled category ${siteId}.${cat}`);
                    await this.delObjectAsync(`${siteId}.${cat}`, { recursive: true });
                }
            }
            if (!c.ledEnabled && (await this.getObjectAsync(`${siteId}.led`))) {
                await this.delObjectAsync(`${siteId}.led`);
            }
        }
        if (c.clientsMode !== 'watchlist' && (await this.getObjectAsync('clients'))) {
            this.log.info('Removing objects of the client watchlist');
            await this.delObjectAsync('clients', { recursive: true });
        }
    }
}

/** @param {any} e */
function errText(e) {
    if (!e) {
        return 'unknown error';
    }
    if (e.code && e.message) {
        return `${e.code}: ${e.message}`;
    }
    return e.message || String(e);
}

if (require.main !== module) {
    /** @param {Partial<utils.AdapterOptions>} [options] */
    module.exports = (options) => new Omada(options);
} else {
    new Omada();
}
