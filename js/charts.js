/* GradTrack AI - charts.js
   رسوم خفيفة بـ Canvas 2D: مخطط دائري لنسبة الإنجاز وتحريك أشرطة التقدم */
(function () {
  'use strict';

  function clampPct(pct) {
    var p = Number(pct);
    if (isNaN(p)) p = 0;
    return Math.max(0, Math.min(100, p));
  }

  function colorFor(pct) {
    if (pct >= 80) return '#10b981';
    if (pct >= 40) return '#38bdf8';
    if (pct > 0) return '#f59e0b';
    return '#f43f5e';
  }

  /* مخطط دائري (Donut) داخل عنصر <canvas> */
  function donut(canvas, pct) {
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    var size = parseInt(canvas.getAttribute('width'), 10) || 170;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    var p = clampPct(pct);
    var cx = size / 2;
    var cy = size / 2;
    var r = size / 2 - 12;
    var lineWidth = Math.max(10, Math.round(size * 0.09));

    /* المسار الخلفي */
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = lineWidth;
    ctx.stroke();

    /* قوس التقدم */
    if (p > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (p / 100) * Math.PI * 2);
      ctx.strokeStyle = colorFor(p);
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    /* النص الأوسط */
    ctx.fillStyle = '#f1f5f9';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 ' + Math.round(size * 0.17) + 'px system-ui, sans-serif';
    ctx.fillText(Math.round(p) + '%', cx, cy - size * 0.04);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 ' + Math.round(size * 0.075) + 'px system-ui, sans-serif';
    ctx.fillText('نسبة الإنجاز', cx, cy + size * 0.09);
  }

  function setBar(fillEl, pct) {
    if (!fillEl) return;
    fillEl.style.width = clampPct(pct) + '%';
  }

  /* يحرك كل أشرطة التقدم داخل الحاوية التي تحمل data-pct */
  function animateBars(root) {
    var scope = root || document;
    var fills = scope.querySelectorAll('.progress-fill[data-pct]');
    window.requestAnimationFrame(function () {
      window.setTimeout(function () {
        fills.forEach(function (el) { setBar(el, el.getAttribute('data-pct')); });
      }, 40);
    });
  }

  window.GTCharts = {
    donut: donut,
    setBar: setBar,
    animateBars: animateBars,
    clampPct: clampPct,
    colorFor: colorFor
  };
})();
