/* Online decibel meter. Approximate and uncalibrated: a browser can't know the sensitivity of your microphone.
   Level = weighted power from the AnalyserNode spectrum, Fast (125 ms) or Slow (1 s) time weighting,
   plus a user-adjustable offset from dBFS to an approximate dB value. Runs only in the browser. */
(function (root) {
  'use strict';
  var DEFAULT_OFFSET = 100, BLACKMAN_MS = 0.42 * 0.42 + 0.5 * 0.5 / 2 + 0.08 * 0.08 / 2; // mean of w^2

  // IEC 61672 A and C weightings in dB, normalised to 0 dB at 1 kHz.
  function aWeight(f) {
    var f2 = f * f, r = (148693636 * f2 * f2) / ((f2 + 424.36) * Math.sqrt((f2 + 11599.29) * (f2 + 544496.41)) * (f2 + 148693636));
    return 20 * Math.log10(r) + 2.0;
  }
  function cWeight(f) { var f2 = f * f, r = (148693636 * f2) / ((f2 + 424.36) * (f2 + 148693636)); return 20 * Math.log10(r) + 0.062; }
  function weight(kind, f) { return kind === 'A' ? aWeight(f) : kind === 'C' ? cWeight(f) : 0; }

  // Mean-square (relative to full scale) of a dB spectrum from AnalyserNode.getFloatFrequencyData
  // (Blackman window, magnitude / N). Bins below 10 Hz are ignored.
  function spectrumMs(db, sampleRate, fftSize, kind, table) {
    var bw = sampleRate / fftSize, s = 0;
    for (var k = Math.max(1, Math.ceil(10 / bw)); k < db.length; k++) {
      var v = db[k]; if (!(v > -200)) continue;
      s += Math.pow(10, (v + (table ? table[k] : weight(kind, k * bw))) / 10);
    }
    return 2 * s / BLACKMAN_MS;
  }
  function weightTable(kind, n, bw) { var t = new Float32Array(n); for (var k = 1; k < n; k++) t[k] = weight(kind, k * bw); t[0] = -200; return t; }
  function msToDb(ms) { return ms > 0 ? 10 * Math.log10(ms) : -Infinity; }
  // Exponential time weighting of mean-square values (Fast tau = 0.125 s, Slow tau = 1 s).
  function timeWeight(prev, ms, dt, tau) { if (prev == null) return ms; var a = 1 - Math.exp(-dt / tau); return prev + (ms - prev) * a; }
  function band(db) { return db < 55 ? 'Quiet' : db < 70 ? 'Moderate' : db < 85 ? 'Loud' : db < 100 ? 'Harmful over time' : 'Dangerous'; }
  function clampOffset(v) { v = Number(v); if (!isFinite(v)) return DEFAULT_OFFSET; return Math.round(Math.min(140, Math.max(60, v)) * 2) / 2; }

  var api = { aWeight: aWeight, cWeight: cWeight, weight: weight, spectrumMs: spectrumMs, weightTable: weightTable, msToDb: msToDb, timeWeight: timeWeight, band: band, clampOffset: clampOffset, DEFAULT_OFFSET: DEFAULT_OFFSET };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.Decibel = api;

  // ---------- UI ----------
  // UI strings keyed by <html lang>; English fallback. band() above stays English (shared with tests and the app's bands).
  var STR = {
    en: { bands: {}, approx: ' (approximate)', input: 'Input ', plus: ' dBFS + offset ', noMic: 'This browser has no microphone access. Try Safari or Chrome over https.', asking: 'Asking for the microphone…', stop: 'Stop', start: 'Start meter', measuring: 'Measuring. Readings are approximate.', blocked: 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then tap Start again.', failed: 'Could not open the microphone', stopped: 'Stopped. The microphone is off.' },
    de: { bands: { 'Quiet': 'Leise', 'Moderate': 'Mäßig', 'Loud': 'Laut', 'Harmful over time': 'Auf Dauer schädlich', 'Dangerous': 'Gefährlich' }, approx: ' (ungefähr)', input: 'Eingang ', plus: ' dBFS + Offset ', noMic: 'Dieser Browser hat keinen Mikrofonzugriff. Versuchen Sie Safari oder Chrome über https.', asking: 'Mikrofon wird angefragt…', stop: 'Stopp', start: 'Messung starten', measuring: 'Messung läuft. Die Werte sind ungefähr.', blocked: 'Der Mikrofonzugriff wurde blockiert. Erlauben Sie das Mikrofon für diese Seite in den Browser-Einstellungen und tippen Sie erneut auf Start.', failed: 'Das Mikrofon konnte nicht geöffnet werden', stopped: 'Gestoppt. Das Mikrofon ist aus.' },
    es: { bands: { 'Quiet': 'Silencioso', 'Moderate': 'Moderado', 'Loud': 'Fuerte', 'Harmful over time': 'Dañino con el tiempo', 'Dangerous': 'Peligroso' }, approx: ' (aproximado)', input: 'Entrada ', plus: ' dBFS + ajuste ', noMic: 'Este navegador no tiene acceso al micrófono. Pruebe Safari o Chrome con https.', asking: 'Pidiendo el micrófono…', stop: 'Detener', start: 'Iniciar medidor', measuring: 'Midiendo. Las lecturas son aproximadas.', blocked: 'Se bloqueó el acceso al micrófono. Permita el micrófono para este sitio en los ajustes del navegador y vuelva a pulsar Iniciar.', failed: 'No se pudo abrir el micrófono', stopped: 'Detenido. El micrófono está apagado.' },
    fr: { bands: { 'Quiet': 'Calme', 'Moderate': 'Modéré', 'Loud': 'Fort', 'Harmful over time': 'Nocif à la longue', 'Dangerous': 'Dangereux' }, approx: ' (approximatif)', input: 'Entrée ', plus: ' dBFS + décalage ', noMic: 'Ce navigateur n’a pas accès au micro. Essayez Safari ou Chrome en https.', asking: 'Demande d’accès au micro…', stop: 'Arrêter', start: 'Lancer la mesure', measuring: 'Mesure en cours. Les valeurs sont approximatives.', blocked: 'L’accès au micro a été bloqué. Autorisez le micro pour ce site dans les réglages du navigateur, puis touchez de nouveau Lancer.', failed: 'Impossible d’ouvrir le micro', stopped: 'Arrêté. Le micro est coupé.' },
    ja: { bands: { 'Quiet': '静か', 'Moderate': '普通', 'Loud': 'うるさい', 'Harmful over time': '長時間で有害', 'Dangerous': '危険' }, approx: '（目安）', input: '入力 ', plus: ' dBFS + オフセット ', noMic: 'このブラウザはマイクにアクセスできません。https で Safari か Chrome をお試しください。', asking: 'マイクの許可を求めています…', stop: '停止', start: '測定を開始', measuring: '測定中。数値は目安です。', blocked: 'マイクへのアクセスがブロックされました。ブラウザの設定でこのサイトのマイクを許可してから、もう一度「開始」をタップしてください。', failed: 'マイクを開けませんでした', stopped: '停止しました。マイクはオフです。' },
    ko: { bands: { 'Quiet': '조용함', 'Moderate': '보통', 'Loud': '시끄러움', 'Harmful over time': '오래 들으면 해로움', 'Dangerous': '위험' }, approx: ' (대략)', input: '입력 ', plus: ' dBFS + 오프셋 ', noMic: '이 브라우저는 마이크에 접근할 수 없습니다. https로 Safari나 Chrome을 사용해 보세요.', asking: '마이크 권한을 요청하는 중…', stop: '중지', start: '측정 시작', measuring: '측정 중. 측정값은 대략적인 값입니다.', blocked: '마이크 접근이 차단되었습니다. 브라우저 설정에서 이 사이트의 마이크를 허용한 뒤 다시 시작을 누르세요.', failed: '마이크를 열 수 없습니다', stopped: '중지됨. 마이크가 꺼졌습니다.' },
    'zh-Hans': { bands: { 'Quiet': '安静', 'Moderate': '适中', 'Loud': '吵闹', 'Harmful over time': '长时间有害', 'Dangerous': '危险' }, approx: '（近似值）', input: '输入 ', plus: ' dBFS + 偏移 ', noMic: '此浏览器无法使用麦克风。请通过 https 使用 Safari 或 Chrome。', asking: '正在请求麦克风权限…', stop: '停止', start: '开始测量', measuring: '正在测量，读数为近似值。', blocked: '麦克风权限被拒绝。请在浏览器设置中允许本网站使用麦克风，然后再点“开始”。', failed: '无法打开麦克风', stopped: '已停止，麦克风已关闭。' },
    'zh-Hant': { bands: { 'Quiet': '安靜', 'Moderate': '適中', 'Loud': '吵鬧', 'Harmful over time': '長時間有害', 'Dangerous': '危險' }, approx: '（近似值）', input: '輸入 ', plus: ' dBFS + 偏移 ', noMic: '此瀏覽器無法使用麥克風。請透過 https 使用 Safari 或 Chrome。', asking: '正在要求麥克風權限…', stop: '停止', start: '開始測量', measuring: '正在測量，讀數為近似值。', blocked: '麥克風權限遭到封鎖。請在瀏覽器設定中允許本網站使用麥克風，然後再點「開始」。', failed: '無法開啟麥克風', stopped: '已停止，麥克風已關閉。' }
  };
  var htmlLang = (document.documentElement.lang || 'en');
  var T = STR[htmlLang] || STR[htmlLang.split('-')[0]] || STR.en;
  function bandLabel(db) { var b = band(db); return T.bands[b] || b; }
  var $ = function (id) { return document.getElementById(id); };
  var ctx = null, stream = null, an = null, spec = null, tables = {}, timer = 0, lastT = 0, warmUntil = 0;
  var level = null, min = Infinity, max = -Infinity, leqSum = 0, leqN = 0;
  var opts = { w: 'A', resp: 'fast', offset: DEFAULT_OFFSET };
  try { var st = JSON.parse(localStorage.getItem('earshot.meter') || '{}'); if (/^[ACZ]$/.test(st.w)) opts.w = st.w; if (st.resp === 'slow') opts.resp = 'slow'; if (st.offset != null) opts.offset = clampOffset(st.offset); } catch (e) {}
  function save() { try { localStorage.setItem('earshot.meter', JSON.stringify(opts)); } catch (e) {} }
  function fmt(v) { return isFinite(v) ? Math.round(v) : '–'; }
  function resetStats() { min = Infinity; max = -Infinity; leqSum = 0; leqN = 0; level = null; render(null); }

  function render(db) {
    var unit = 'dB' + opts.w;
    $('lvl').textContent = db == null ? '–' : fmt(db);
    $('unit').textContent = unit;
    $('min').textContent = fmt(min); $('avg').textContent = leqN ? fmt(10 * Math.log10(leqSum / leqN)) : '–'; $('max').textContent = fmt(max);
    if (db == null) { $('band').textContent = ''; $('bar').style.width = '0%'; $('dbfs').textContent = ''; return; }
    $('band').textContent = bandLabel(db) + T.approx;
    $('bar').style.width = Math.max(0, Math.min(100, (db - 20) / 100 * 100)) + '%';
    $('bar').className = 'fill b' + (db < 55 ? 0 : db < 70 ? 1 : db < 85 ? 2 : db < 100 ? 3 : 4);
    $('dbfs').textContent = T.input + fmt(db - opts.offset) + T.plus + opts.offset + ' dB';
  }

  function tick() {
    var now = performance.now(), dt = lastT ? (now - lastT) / 1000 : 0.05; lastT = now;
    an.getFloatFrequencyData(spec);
    var key = opts.w; if (!tables[key]) tables[key] = weightTable(key, spec.length, ctx.sampleRate / an.fftSize);
    var ms = spectrumMs(spec, ctx.sampleRate, an.fftSize, key, tables[key]);
    level = timeWeight(level, ms, dt, opts.resp === 'slow' ? 1 : 0.125);
    var db = msToDb(level) + opts.offset;
    if (!isFinite(db)) return;
    if (now < warmUntil) { render(db); return; } // let the input settle before counting min/avg/max
    if (db < min) min = db; if (db > max) max = db;
    leqSum += Math.pow(10, db / 10); leqN++;
    render(db);
  }

  function start() {
    if (stream) { stop(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $('status').innerHTML = '<span class="err">' + T.noMic + '</span>'; return; }
    var AC = window.AudioContext || window.webkitAudioContext; ctx = ctx || new AC(); if (ctx.resume) ctx.resume();
    $('status').textContent = T.asking;
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (s) {
      stream = s; an = ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0;
      ctx.createMediaStreamSource(s).connect(an); spec = new Float32Array(an.frequencyBinCount); tables = {};
      resetStats(); lastT = 0; warmUntil = performance.now() + 500; timer = setInterval(tick, 50);
      $('start').textContent = T.stop; $('start').setAttribute('aria-pressed', 'true');
      $('status').textContent = T.measuring;
    }).catch(function (err) {
      var msg = (err && err.name === 'NotAllowedError') ? T.blocked : T.failed + ' (' + (err && err.name || 'error') + ').';
      $('status').innerHTML = '<span class="err">' + msg + '</span>';
    });
  }
  function stop() {
    clearInterval(timer); if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); stream = null;
    $('start').textContent = T.start; $('start').setAttribute('aria-pressed', 'false'); $('status').textContent = T.stopped;
  }
  function setOffset(v) { opts.offset = clampOffset(v); $('off').value = opts.offset; $('offn').value = opts.offset; save(); }

  document.addEventListener('DOMContentLoaded', function () {
    $('w-' + opts.w).checked = true; $('r-' + opts.resp).checked = true; setOffset(opts.offset); render(null);
    $('start').addEventListener('click', start);
    $('reset').addEventListener('click', resetStats);
    document.querySelectorAll('input[name=w]').forEach(function (r) { r.addEventListener('change', function () { opts.w = r.value; save(); resetStats(); }); });
    document.querySelectorAll('input[name=resp]').forEach(function (r) { r.addEventListener('change', function () { opts.resp = r.value; save(); }); });
    $('off').addEventListener('input', function (e) { setOffset(e.target.value); resetStats(); });
    $('offn').addEventListener('change', function (e) { setOffset(e.target.value); resetStats(); });
    $('offreset').addEventListener('click', function () { setOffset(DEFAULT_OFFSET); resetStats(); });
  });
})(this);
