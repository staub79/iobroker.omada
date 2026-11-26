'use strict';

const https = require('node:https');
const axios = require('axios').default;

/** Error codes the Omada Open API returns when the access token is expired or invalid. */
const TOKEN_ERROR_CODES = [-44112, -44113];

class OmadaApiError extends Error {
    /**
     * @param {string} message
     * @param {number} [errorCode]
     * @param {number} [httpStatus]
     */
    constructor(message, errorCode, httpStatus) {
        super(message);
        this.name = 'OmadaApiError';
        this.errorCode = errorCode;
        this.httpStatus = httpStatus;
    }
}

/**
 * Small client for the TP-Link Omada Open API (client credentials / "API key" mode).
 * Works for software / hardware controllers (OC200, OC300, ...) and cloud based controllers.
 */
class OmadaApi {
    /**
     * @param {object} options
     * @param {string} options.baseUrl     e.g. https://192.168.0.2:8043 or https://euw1-omada-northbound.tplinkcloud.com
     * @param {string} options.clientId
     * @param {string} options.clientSecret
     * @param {string} [options.omadacId]  determined automatically via /api/info if empty
     * @param {boolean} [options.ignoreTlsErrors]
     * @param {number} [options.timeout]   request timeout in ms
     * @param {{debug: Function, info: Function, warn: Function, error: Function}} [options.log]
     */
    constructor(options) {
        this.baseUrl = String(options.baseUrl || '')
            .trim()
            .replace(/\/+$/, '');
        if (this.baseUrl && !/^https?:\/\//i.test(this.baseUrl)) {
            this.baseUrl = `https://${this.baseUrl}`;
        }
        this.clientId = String(options.clientId || '').trim();
        this.clientSecret = String(options.clientSecret || '').trim();
        this.omadacId = String(options.omadacId || '').trim();
        this.log = options.log || { debug() {}, info() {}, warn() {}, error() {} };
        this.token = '';
        this.tokenExpires = 0;
        this.requestCount = 0;
        /** @type {Promise<void> | null} */
        this.loginPromise = null;
        this.http = axios.create({
            timeout: options.timeout || 15000,
            httpsAgent: new https.Agent({ rejectUnauthorized: !options.ignoreTlsErrors, keepAlive: true }),
            validateStatus: () => true,
        });
    }

    /** Reads the omadacId from the controller (only local controllers offer this unauthenticated endpoint). */
    async discoverOmadacId() {
        const res = await this.http.get(`${this.baseUrl}/api/info`);
        this.requestCount++;
        const id = res.data && res.data.result && res.data.result.omadacId;
        if (!id) {
            throw new OmadaApiError(
                'Could not determine the Omada ID automatically. Please enter it in the instance settings.',
            );
        }
        this.omadacId = id;
        return id;
    }

    /** Requests a new access token with the client credentials. */
    async login() {
        if (this.loginPromise) {
            return this.loginPromise;
        }
        this.loginPromise = (async () => {
            if (!this.omadacId) {
                await this.discoverOmadacId();
            }
            const res = await this.http.post(
                `${this.baseUrl}/openapi/authorize/token`,
                { omadacId: this.omadacId, client_id: this.clientId, client_secret: this.clientSecret },
                { params: { grant_type: 'client_credentials' }, headers: { 'Content-Type': 'application/json' } },
            );
            this.requestCount++;
            const data = res.data || {};
            if (res.status >= 400 || data.errorCode !== 0 || !data.result || !data.result.accessToken) {
                this.token = '';
                throw new OmadaApiError(
                    `Login failed: ${data.msg || `HTTP ${res.status}`} (errorCode ${data.errorCode})`,
                    data.errorCode,
                    res.status,
                );
            }
            this.token = data.result.accessToken;
            const expiresIn = Number(data.result.expiresIn) || 7200;
            // renew 5 minutes before expiry
            this.tokenExpires = Date.now() + Math.max(60, expiresIn - 300) * 1000;
        })();
        try {
            await this.loginPromise;
        } finally {
            this.loginPromise = null;
        }
    }

    async ensureToken() {
        if (!this.token || Date.now() >= this.tokenExpires) {
            await this.login();
        }
    }

    /**
     * Performs an authenticated Open API request and returns `result`.
     *
     * @param {'get'|'post'|'put'|'patch'|'delete'} method
     * @param {string} path  path below /openapi/vX/{omadacId}, e.g. "sites" (version prefix via options.version)
     * @param {object} [options]
     * @param {object} [options.params]
     * @param {any} [options.data]
     * @param {number} [options.version]  API version (1 or 2), default 1
     * @param {boolean} [retry]
     * @returns {Promise<any>}
     */
    async request(method, path, options = {}, retry = true) {
        await this.ensureToken();
        const version = options.version || 1;
        const url = `${this.baseUrl}/openapi/v${version}/${this.omadacId}/${path.replace(/^\/+/, '')}`;
        const res = await this.http.request({
            method,
            url,
            params: options.params,
            data: options.data,
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                Authorization: `AccessToken=${this.token}`,
            },
        });
        this.requestCount++;
        const data = res.data;
        const errorCode = data && typeof data === 'object' ? data.errorCode : undefined;
        if (res.status === 401 || TOKEN_ERROR_CODES.includes(errorCode)) {
            this.token = '';
            if (retry) {
                this.log.debug(`Access token rejected (${errorCode ?? res.status}), requesting a new one`);
                return this.request(method, path, options, false);
            }
        }
        if (res.status >= 400 || !data || typeof data !== 'object') {
            throw new OmadaApiError(`${method.toUpperCase()} ${url}: HTTP ${res.status}`, errorCode, res.status);
        }
        if (errorCode !== 0) {
            throw new OmadaApiError(
                `${method.toUpperCase()} ${url}: ${data.msg || 'error'} (errorCode ${errorCode})`,
                errorCode,
                res.status,
            );
        }
        return data.result;
    }

    /**
     * Fetches all pages of a paged GET endpoint.
     *
     * @param {string} path
     * @param {object} [params]
     * @param {number} [version]
     * @param {number} [maxPages]
     */
    async getAllPages(path, params = {}, version = 1, maxPages = 20) {
        const pageSize = 1000;
        let all = [];
        let extra = {};
        for (let page = 1; page <= maxPages; page++) {
            const result = await this.request('get', path, { params: { ...params, page, pageSize }, version });
            if (!result) {
                break;
            }
            const { data, ...rest } = result;
            if (page === 1) {
                extra = rest;
            }
            all = all.concat(data || []);
            if (!data || data.length < pageSize || all.length >= (result.totalRows || 0)) {
                break;
            }
        }
        return { data: all, ...extra };
    }

    // ---------------------------------------------------------------- read endpoints

    getSites() {
        return this.getAllPages('sites');
    }

    getOverview(siteId) {
        return this.request('get', `sites/${siteId}/dashboard/overview-diagram`);
    }

    getDevices(siteId) {
        return this.getAllPages(`sites/${siteId}/devices`);
    }

    getWanStatus(siteId, gatewayMac) {
        return this.request('get', `sites/${siteId}/gateways/${gatewayMac}/wan-status`);
    }

    /**
     * Online clients of a site. Uses the v2 endpoint (Controller >= 6.x) and falls back to v1.
     *
     * @param {string} siteId
     * @param {{wireless?: boolean}} [filter]
     */
    async getClients(siteId, filter = {}) {
        const filters = {};
        if (typeof filter.wireless === 'boolean') {
            filters.wireless = filter.wireless;
        }
        if (this.clientsV1Only) {
            return this.getClientsV1(siteId, filters);
        }
        try {
            const pageSize = 1000;
            let all = [];
            let extra = {};
            for (let page = 1; page <= 20; page++) {
                const result = await this.request('post', `sites/${siteId}/clients`, {
                    version: 2,
                    data: { page, pageSize, scope: 1, filters, sorts: {} },
                });
                const { data, ...rest } = result || {};
                if (page === 1) {
                    extra = rest;
                }
                all = all.concat(data || []);
                if (!data || data.length < pageSize || all.length >= (result.totalRows || 0)) {
                    break;
                }
            }
            return { data: all, ...extra };
        } catch (e) {
            if (e instanceof OmadaApiError && (e.httpStatus === 404 || e.httpStatus === 405)) {
                const result = await this.getClientsV1(siteId, filters);
                this.log.info('Client endpoint v2 not available, using v1');
                this.clientsV1Only = true;
                return result;
            }
            throw e;
        }
    }

    getClientsV1(siteId, filters) {
        const params = {};
        if (typeof filters.wireless === 'boolean') {
            params['filters.wireless'] = filters.wireless;
        }
        return this.getAllPages(`sites/${siteId}/clients`, params);
    }

    /** SSIDs of a site incl. the WLAN group they belong to. */
    async getSsids(siteId) {
        const wlans = (await this.request('get', `sites/${siteId}/wireless-network/wlans`)) || [];
        const ssids = [];
        for (const wlan of Array.isArray(wlans) ? wlans : wlans.data || []) {
            const wlanId = wlan.id || wlan.wlanId;
            const res = await this.getAllPages(`sites/${siteId}/wireless-network/wlans/${wlanId}/ssids`);
            for (const ssid of res.data) {
                ssids.push({ ...ssid, wlanId, wlanName: wlan.name });
            }
        }
        return ssids;
    }

    /**
     * @param {string} siteId
     * @param {number} maxEntries
     */
    getAlerts(siteId, maxEntries) {
        return this.request('get', `sites/${siteId}/logs/alerts`, {
            params: {
                page: 1,
                pageSize: Math.min(Math.max(maxEntries, 1), 1000),
                'filters.timeStart': Date.now() - 30 * 24 * 3600 * 1000,
                'filters.timeEnd': Date.now(),
                'filters.resolved': false,
            },
        });
    }

    /**
     * WiFi onboarding (association) time distribution of a site.
     *
     * @param {string} siteId
     * @param {number} hours  time window
     */
    getAssociationTimeDistribution(siteId, hours) {
        const end = Math.floor(Date.now() / 1000);
        return this.request('get', `sites/${siteId}/dashboard/client-association-time-distribution`, {
            params: { start: end - hours * 3600, end },
        });
    }

    /** Number of wireless clients per RSSI range, total and per band. */
    getRssiDistribution(siteId) {
        return this.request('get', `sites/${siteId}/dashboard/client-rssi-distribution`);
    }

    /** Radio channel info and traffic counters per band of an AP. */
    getApRadios(siteId, mac) {
        return this.request('get', `sites/${siteId}/aps/${mac}/radios`);
    }

    /**
     * Health detail of an AP (channel utilization / interference, transmission quality).
     *
     * @param {string} siteId
     * @param {string} mac
     * @param {number} minutes  time window
     */
    getApHealth(siteId, mac, minutes) {
        const end = Date.now();
        return this.request('get', `sites/${siteId}/eaps/${mac}/health/detail`, {
            params: { start: end - minutes * 60000, end },
        });
    }

    /**
     * Health detail of a switch (packet loss, error frames, faulty ports, temperature).
     *
     * @param {string} siteId
     * @param {string} mac
     * @param {number} minutes  time window
     */
    getSwitchHealth(siteId, mac, minutes) {
        const end = Date.now();
        return this.request('get', `sites/${siteId}/switches/${mac}/health/detail`, {
            params: { start: end - minutes * 60000, end },
        });
    }

    getLed(siteId) {
        return this.request('get', `sites/${siteId}/led`);
    }

    // ---------------------------------------------------------------- write endpoints

    setLed(siteId, enable) {
        return this.request('put', `sites/${siteId}/led`, { data: { enable: !!enable } });
    }

    rebootDevice(siteId, mac) {
        return this.request('post', `sites/${siteId}/devices/${mac}/reboot`);
    }

    locateDevice(siteId, mac, enable) {
        return this.request('post', `sites/${siteId}/devices/${mac}/locate`, { data: { locateEnable: !!enable } });
    }

    blockClient(siteId, mac, block) {
        return this.request('post', `sites/${siteId}/clients/${mac}/${block ? 'block' : 'unblock'}`);
    }

    reconnectClient(siteId, mac) {
        return this.request('post', `sites/${siteId}/clients/${mac}/reconnect`);
    }

    setSsidEnabled(siteId, ssidId, enable) {
        return this.request('patch', `sites/${siteId}/wireless-network/ssids/${ssidId}/enable`, {
            data: { ssidEnable: !!enable },
        });
    }
}

module.exports = { OmadaApi, OmadaApiError };
