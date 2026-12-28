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
    $('band').textContent = band(db) + ' (approximate)';
    $('bar').style.width = Math.max(0, Math.min(100, (db - 20) / 100 * 100)) + '%';
    $('bar').className = 'fill b' + (db < 55 ? 0 : db < 70 ? 1 : db < 85 ? 2 : db < 100 ? 3 : 4);
    $('dbfs').textContent = 'Input ' + fmt(db - opts.offset) + ' dBFS + offset ' + opts.offset + ' dB';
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
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $('status').innerHTML = '<span class="err">This browser has no microphone access. Try Safari or Chrome over https.</span>'; return; }
    var AC = window.AudioContext || window.webkitAudioContext; ctx = ctx || new AC(); if (ctx.resume) ctx.resume();
    $('status').textContent = 'Asking for the microphone…';
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (s) {
      stream = s; an = ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0;
      ctx.createMediaStreamSource(s).connect(an); spec = new Float32Array(an.frequencyBinCount); tables = {};
      resetStats(); lastT = 0; warmUntil = performance.now() + 500; timer = setInterval(tick, 50);
      $('start').textContent = 'Stop'; $('start').setAttribute('aria-pressed', 'true');
      $('status').textContent = 'Measuring. Readings are approximate.';
    }).catch(function (err) {
      var msg = (err && err.name === 'NotAllowedError') ? 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then tap Start again.' : 'Could not open the microphone (' + (err && err.name || 'error') + ').';
      $('status').innerHTML = '<span class="err">' + msg + '</span>';
    });
  }
  function stop() {
    clearInterval(timer); if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); stream = null;
    $('start').textContent = 'Start meter'; $('start').setAttribute('aria-pressed', 'false'); $('status').textContent = 'Stopped. The microphone is off.';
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
