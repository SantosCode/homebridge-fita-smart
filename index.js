'use strict';
/**
 * homebridge-fita-smart — Fita Smart (Tuya categoria dd, AMBILHITH 2.0) no HomeKit.
 * Datapoints customizados via thing-model:
 *   Strip_power (bool), RGB_value (hex "rrggbb"), Strip_Brightness (1-100),
 *   machine_mode ("color_mode" p/ cor fixa).
 * Credenciais vêm SÓ do config.json do Homebridge (accessId/accessSecret).
 */
const crypto = require('crypto');

let Service, Characteristic;

module.exports = (api) => {
  Service = api.hap.Service;
  Characteristic = api.hap.Characteristic;
  api.registerAccessory('homebridge-fita-smart', 'FitaSmart', FitaSmartAccessory);
};

function hsvToHex(h, s, v) {
  s /= 100; v /= 100;
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  let r, g, b;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (n) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return to(r) + to(g) + to(b);
}

function hexToHsv(hex) {
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max ? (d / max) * 100 : 0, v: max * 100 };
}

class TuyaClient {
  constructor(accessId, accessSecret, endpoint) {
    this.id = accessId;
    this.secret = accessSecret;
    this.endpoint = (endpoint || 'https://openapi.tuyaus.com').replace(/\/$/, '');
    this.token = null;
    this.tokenExpire = 0;
  }

  _headers(method, path, params, bodyStr, token) {
    const t = String(Date.now());
    const bodyHash = crypto.createHash('sha256').update(bodyStr || '').digest('hex');
    let sts = `${method}\n${bodyHash}\n\n${path}`;
    if (params) {
      sts += '?' + Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
    }
    const sign = crypto.createHmac('sha256', this.secret)
      .update(this.id + (token || '') + t + sts).digest('hex').toUpperCase();
    return {
      client_id: this.id, sign, sign_method: 'HMAC-SHA256',
      access_token: token || '', t, lang: 'en', 'Content-Type': 'application/json',
    };
  }

  async _fetch(method, path, params, body, token) {
    const bodyStr = body ? JSON.stringify(body) : '';
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    const res = await fetch(this.endpoint + path + qs, {
      method,
      headers: this._headers(method, path, params, bodyStr, token),
      body: body ? Buffer.from(bodyStr) : undefined, // bytes + Content-Length (chunked reseta no gateway Tuya)
    });
    return res.json();
  }

  async _getToken(force) {
    if (!force && this.token && Date.now() < this.tokenExpire - 60000) return this.token;
    const out = await this._fetch('GET', '/v1.0/token', { grant_type: 1 }, null, '');
    if (!out.success) throw new Error(`Tuya token ${out.code}: ${out.msg}`);
    this.token = out.result.access_token;
    this.tokenExpire = Date.now() + (out.result.expire_time || 7200) * 1000;
    return this.token;
  }

  async request(method, path, body) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this._getToken(attempt > 0);
      const out = await this._fetch(method, path, null, body, token);
      if (out.code === 1010 && attempt === 0) continue; // token expirado
      if (!out.success) throw new Error(`Tuya API ${out.code}: ${out.msg}`);
      return out.result;
    }
    throw new Error('Tuya API: token refresh failed');
  }

  async getProperties(deviceId) {
    const r = await this.request('GET', `/v2.0/cloud/thing/${deviceId}/shadow/properties`);
    const props = {};
    for (const p of (r && r.properties) || []) props[p.code] = p.value;
    return props;
  }

  async issue(deviceId, properties) {
    return this.request('POST', `/v2.0/cloud/thing/${deviceId}/shadow/properties/issue`,
      { properties: JSON.stringify(properties) });
  }
}

class FitaSmartAccessory {
  constructor(log, config) {
    this.log = log;
    this.name = config.name || 'Fita Smart';
    this.deviceId = config.deviceId;
    this.client = new TuyaClient(config.accessId, config.accessSecret, config.endpoint);
    this.state = { on: false, brightness: 100, hue: 240, saturation: 100 };
    this._colorTimer = null;

    this.service = new Service.Lightbulb(this.name);
    this.service.getCharacteristic(Characteristic.On)
      .onGet(() => this.state.on)
      .onSet(async (v) => { await this._issue({ Strip_power: !!v }); this.state.on = !!v; });
    this.service.getCharacteristic(Characteristic.Brightness)
      .onGet(() => this.state.brightness)
      .onSet(async (v) => {
        const b = Math.max(1, Math.min(100, Math.round(v)));
        await this._issue({ Strip_Brightness: b });
        this.state.brightness = b;
      });
    this.service.getCharacteristic(Characteristic.Hue)
      .onGet(() => this.state.hue)
      .onSet((v) => { this.state.hue = v; this._queueColor(); });
    this.service.getCharacteristic(Characteristic.Saturation)
      .onGet(() => this.state.saturation)
      .onSet((v) => { this.state.saturation = v; this._queueColor(); });
    // A ponte Matter exige colorTemperatureMireds válido em lâmpada colorida;
    // sem esta característica ela quebra na inicialização (conformance).
    this.state.colorTemperature = 370;
    this.service.getCharacteristic(Characteristic.ColorTemperature)
      .setProps({ minValue: 140, maxValue: 500 })
      .onGet(() => this.state.colorTemperature)
      .onSet((v) => {
        this.state.colorTemperature = v;
        // Temperatura de cor vira branco: saturação 0 na cor atual.
        this.state.saturation = 0;
        this.service.updateCharacteristic(Characteristic.Saturation, 0);
        this._queueColor();
      });

    this.info = new Service.AccessoryInformation()
      .setCharacteristic(Characteristic.Manufacturer, 'Tuya')
      .setCharacteristic(Characteristic.Model, 'AMBILHITH 2.0 (Fita Smart)')
      .setCharacteristic(Characteristic.SerialNumber, this.deviceId);

    this._poll();
    setInterval(() => this._poll(), (config.pollSeconds || 30) * 1000);
  }

  async _issue(props) {
    try {
      await this.client.issue(this.deviceId, props);
    } catch (e) {
      this.log.error(`Fita Smart: ${e.message}`);
      throw e;
    }
  }

  _queueColor() {
    // HomeKit manda Hue e Saturation em chamadas separadas: agrupa e manda 1 RGB.
    clearTimeout(this._colorTimer);
    this._colorTimer = setTimeout(async () => {
      const hex = hsvToHex(this.state.hue, this.state.saturation, 100);
      try {
        await this.client.issue(this.deviceId, { machine_mode: 'color_mode' });
        await this.client.issue(this.deviceId, { RGB_value: hex });
      } catch (e) {
        this.log.error(`Fita Smart cor: ${e.message}`);
      }
    }, 300);
  }

  async _poll() {
    try {
      const p = await this.client.getProperties(this.deviceId);
      if (typeof p.Strip_power === 'boolean') {
        this.state.on = p.Strip_power;
        this.service.updateCharacteristic(Characteristic.On, this.state.on);
      }
      if (typeof p.Strip_Brightness === 'number') {
        this.state.brightness = p.Strip_Brightness;
        this.service.updateCharacteristic(Characteristic.Brightness, this.state.brightness);
      }
      if (typeof p.RGB_value === 'string' && /^[0-9a-fA-F]{6}$/.test(p.RGB_value)) {
        const { h, s } = hexToHsv(p.RGB_value);
        this.state.hue = h; this.state.saturation = s;
        this.service.updateCharacteristic(Characteristic.Hue, h);
        this.service.updateCharacteristic(Characteristic.Saturation, s);
      }
    } catch (e) {
      this.log.warn(`Fita Smart poll: ${e.message}`);
    }
  }

  getServices() {
    return [this.info, this.service];
  }
}

module.exports.TuyaClient = TuyaClient;
module.exports.hsvToHex = hsvToHex;
module.exports.hexToHsv = hexToHsv;
