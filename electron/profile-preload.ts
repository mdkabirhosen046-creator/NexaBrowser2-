import { webFrame } from 'electron';

// Documented preload script injected into isolated Chromium profile windows.
// Applies profile-scoped Navigator, Screen, Languages, WebGL, Canvas/Audio noise, and Geolocation alignment.
function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

const isHttpPage =
  typeof window !== 'undefined' &&
  (window.location.protocol === 'http:' || window.location.protocol === 'https:');

const arg = process.argv.find((item) => item.startsWith('--nexa-profile='));
if (arg && isHttpPage) {
  try {
    const raw = decodeBase64Utf8(arg.slice('--nexa-profile='.length));
    const cfg = JSON.parse(raw) as {
      platform?: string;
      languages?: string[];
      hardwareConcurrency?: number;
      deviceMemory?: number;
      maxTouchPoints?: number;
      screenWidth?: number;
      screenHeight?: number;
      devicePixelRatio?: number;
      timezone?: string;
      doNotTrack?: 'unspecified' | '1' | '0';
      webglVendor?: string;
      webglRenderer?: string;
      canvasMode?: 'noise' | 'real';
      canvasSeed?: string;
      audioMode?: 'noise' | 'real';
      audioSeed?: string;
      webrtcMode?: 'forward' | 'replace' | 'real' | 'disabled' | 'disable_udp';
      geoPermission?: 'ask' | 'allow' | 'block';
      geolocation?: { latitude: number; longitude: number; accuracy: number } | null;
      humanTyping?: {
        enabled?: boolean;
        pasteMode?: 'typing' | 'paste';
        minDelayMs?: number;
        maxDelayMs?: number;
        punctuationPauseMs?: number;
        typoCorrectionRate?: number;
      };
    };

    const script = `
      (() => {
        const cfg = ${JSON.stringify(cfg)};
        const hashSeed = (seedStr) => {
          let h = 2166136261;
          const s = String(seedStr || 'nexa');
          for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
          }
          return (h >>> 0);
        };

        try {
          Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
          if (cfg.platform) {
            Object.defineProperty(Navigator.prototype, 'platform', { get: () => cfg.platform });
          }
          if (Array.isArray(cfg.languages) && cfg.languages.length > 0) {
            Object.defineProperty(Navigator.prototype, 'language', { get: () => cfg.languages[0] });
            Object.defineProperty(Navigator.prototype, 'languages', { get: () => Object.freeze([...cfg.languages]) });
          }
          if (typeof cfg.hardwareConcurrency === 'number') {
            Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => cfg.hardwareConcurrency });
          }
          if (typeof cfg.deviceMemory === 'number') {
            Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => cfg.deviceMemory });
          }
          if (typeof cfg.maxTouchPoints === 'number') {
            Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => cfg.maxTouchPoints });
          }
          if (cfg.doNotTrack === '1' || cfg.doNotTrack === '0') {
            Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => cfg.doNotTrack });
          }
          if (typeof cfg.screenWidth === 'number' && typeof cfg.screenHeight === 'number') {
            Object.defineProperty(Screen.prototype, 'width', { get: () => cfg.screenWidth });
            Object.defineProperty(Screen.prototype, 'height', { get: () => cfg.screenHeight });
            Object.defineProperty(Screen.prototype, 'availWidth', { get: () => cfg.screenWidth });
            Object.defineProperty(Screen.prototype, 'availHeight', { get: () => Math.max(cfg.screenHeight - 40, 300) });
          }
          if (typeof cfg.devicePixelRatio === 'number') {
            Object.defineProperty(window, 'devicePixelRatio', { get: () => cfg.devicePixelRatio });
          }
          if (cfg.timezone && Intl && Intl.DateTimeFormat) {
            const origResolved = Intl.DateTimeFormat.prototype.resolvedOptions;
            Intl.DateTimeFormat.prototype.resolvedOptions = function () {
              const out = origResolved.call(this);
              out.timeZone = cfg.timezone;
              return out;
            };
          }

          if (cfg.webglVendor || cfg.webglRenderer) {
            const patchWebGL = (Proto) => {
              if (!Proto || !Proto.prototype || !Proto.prototype.getParameter) return;
              const origGetParameter = Proto.prototype.getParameter;
              Proto.prototype.getParameter = function (param) {
                if (param === 37445 && cfg.webglVendor) return cfg.webglVendor;
                if (param === 37446 && cfg.webglRenderer) return cfg.webglRenderer;
                return origGetParameter.call(this, param);
              };
            };
            patchWebGL(window.WebGLRenderingContext);
            patchWebGL(window.WebGL2RenderingContext);
          }

          if (cfg.canvasMode === 'noise') {
            const seed = hashSeed(cfg.canvasSeed);
            const rShift = ((seed & 3) || 1);
            const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
            CanvasRenderingContext2D.prototype.getImageData = function (sx, sy, sw, sh) {
              const img = origGetImageData.call(this, sx, sy, sw, sh);
              if (img && img.data && img.data.length >= 4) {
                img.data[0] = (img.data[0] ^ rShift) & 255;
              }
              return img;
            };
            const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
            HTMLCanvasElement.prototype.toDataURL = function () {
              try {
                const ctx = this.getContext('2d');
                if (ctx && this.width > 0 && this.height > 0) {
                  const pixel = origGetImageData.call(ctx, 0, 0, 1, 1);
                  pixel.data[0] = (pixel.data[0] ^ rShift) & 255;
                  ctx.putImageData(pixel, 0, 0);
                }
              } catch {}
              return origToDataURL.apply(this, arguments);
            };
          }

          if (cfg.audioMode === 'noise' && window.AudioBuffer) {
            const aSeed = hashSeed(cfg.audioSeed);
            const offset = ((aSeed % 9) + 1) * 1e-7;
            const origGetChannelData = AudioBuffer.prototype.getChannelData;
            AudioBuffer.prototype.getChannelData = function (channel) {
              const data = origGetChannelData.call(this, channel);
              if (data && data.length > 0) {
                data[0] = data[0] + offset;
              }
              return data;
            };
          }

          if (cfg.webrtcMode === 'disabled') {
            const blockedRtc = function () {
              throw new DOMException('WebRTC disabled by profile anti-leak policy', 'NotAllowedError');
            };
            Object.defineProperty(window, 'RTCPeerConnection', { value: blockedRtc, writable: false });
            if ('webkitRTCPeerConnection' in window) {
              Object.defineProperty(window, 'webkitRTCPeerConnection', { value: blockedRtc, writable: false });
            }
          }

          if (navigator.geolocation) {
            if (cfg.geoPermission === 'block') {
              const deny = (_s, errorCb) => {
                if (typeof errorCb === 'function') {
                  errorCb({ code: 1, message: 'Geolocation blocked by profile policy' });
                }
              };
              navigator.geolocation.getCurrentPosition = deny;
              navigator.geolocation.watchPosition = (s, e) => {
                deny(s, e);
                return 0;
              };
            } else if (cfg.geolocation) {
              const pos = {
                coords: {
                  latitude: cfg.geolocation.latitude,
                  longitude: cfg.geolocation.longitude,
                  accuracy: cfg.geolocation.accuracy || 35,
                  altitude: null,
                  altitudeAccuracy: null,
                  heading: null,
                  speed: null,
                },
                timestamp: Date.now(),
              };
              navigator.geolocation.getCurrentPosition = (success) => {
                if (typeof success === 'function') success(pos);
              };
              navigator.geolocation.watchPosition = (success) => {
                if (typeof success === 'function') success(pos);
                return 1;
              };
            }
          }
          if (cfg.humanTyping && cfg.humanTyping.enabled !== false && (cfg.humanTyping.pasteMode || 'typing') === 'typing') {
            const ht = cfg.humanTyping;
            const minD = Math.max(25, Number(ht.minDelayMs) || 65);
            const maxD = Math.max(minD + 15, Number(ht.maxDelayMs) || 155);
            const punctD = Math.max(0, Number(ht.punctuationPauseMs) || 200);
            const typoR = Math.min(0.1, Math.max(0, Number(ht.typoCorrectionRate) || 0));
            const adj = 'asdfghjklqwertyuiopzxcvbnm';
            const randMs = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
            const pause = (ms) => new Promise((r) => setTimeout(r, ms));
            const setInputVal = (el, nextVal) => {
              const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const desc = Object.getOwnPropertyDescriptor(proto, 'value');
              if (desc && desc.set) desc.set.call(el, nextVal);
              else el.value = nextVal;
            };
            const insertTextAtCursor = (el, ch) => {
              if (el.isContentEditable) {
                document.execCommand('insertText', false, ch);
                return;
              }
              const start = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
              const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : el.value.length;
              const nextVal = el.value.slice(0, start) + ch + el.value.slice(end);
              setInputVal(el, nextVal);
              try { el.setSelectionRange(start + ch.length, start + ch.length); } catch {}
              el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
            };
            const deleteBackAtCursor = (el) => {
              if (el.isContentEditable) {
                document.execCommand('delete', false);
                return;
              }
              const pos = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
              if (pos <= 0) return;
              const nextVal = el.value.slice(0, pos - 1) + el.value.slice(pos);
              setInputVal(el, nextVal);
              try { el.setSelectionRange(pos - 1, pos - 1); } catch {}
              el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
            };

            document.addEventListener('paste', async (ev) => {
              const target = ev.target;
              const isEditable = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
              if (!isEditable || target.readOnly || target.disabled) return;
              const text = ev.clipboardData && ev.clipboardData.getData('text/plain');
              if (!text) return;
              ev.preventDefault();
              ev.stopPropagation();
              for (const ch of text) {
                if (document.activeElement !== target && !target.contains(document.activeElement)) break;
                if (/[a-z]/i.test(ch) && Math.random() < typoR) {
                  const wrong = adj[Math.floor(Math.random() * adj.length)];
                  target.dispatchEvent(new KeyboardEvent('keydown', { key: wrong, bubbles: true }));
                  insertTextAtCursor(target, wrong);
                  target.dispatchEvent(new KeyboardEvent('keyup', { key: wrong, bubbles: true }));
                  await pause(randMs(minD + 40, maxD + 75));
                  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
                  deleteBackAtCursor(target);
                  target.dispatchEvent(new KeyboardEvent('keyup', { key: 'Backspace', bubbles: true }));
                  await pause(randMs(minD, maxD));
                }
                target.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
                insertTextAtCursor(target, ch);
                target.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
                const isBoundary = ch === ' ' || ch === '.' || ch === ',' || ch === '@' || ch === '\\n';
                await pause(randMs(minD, maxD) + (isBoundary ? punctD * 0.6 : 0));
              }
            }, true);
          }
        } catch {}
      })();
    `;
    void webFrame.executeJavaScript(script);
  } catch {
    // Ignore malformed profile payload
  }
}
