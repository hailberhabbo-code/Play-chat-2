// Cliente de Pong. El servidor calcula todo; aquí solo se dibuja y se envía la paleta.
// Para añadir otro juego: registra otra entrada en window.GAMES con { id, emoji, name, desc, create }.
(function () {
  'use strict';
  window.GAMES = window.GAMES || {};

  window.GAMES.pong = {
    id: 'pong',
    emoji: '🏓',
    name: 'Pong',
    desc: 'Primero en llegar a 5 puntos. Arrastra el dedo para mover tu paleta.',

    create(canvas, opts) {
      const cfg = opts.cfg;
      const W = cfg.w, H = cfg.h, PW = cfg.pw, PH = cfg.ph, BR = cfg.br, M = cfg.margin;
      const flip = opts.role === 'guest'; // el invitado ve la cancha girada para verse siempre abajo
      const myIdx = flip ? 1 : 0;
      const oppIdx = flip ? 0 : 1;
      const ctx = canvas.getContext('2d');
      canvas.width = W;
      canvas.height = H;

      const toViewX = (x) => (flip ? W - x : x);
      const toViewY = (y) => (flip ? H - y : y);
      const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

      let myX = W / 2;
      let sentX = null;
      let lastSend = 0;
      let st = { b: [W / 2, H / 2, 0, 0], p: [W / 2, W / 2], s: [0, 0], w: 1.5, t: performance.now() };
      let paused = false;
      let running = true;
      let raf = 0;
      let last = performance.now();
      const keys = { left: false, right: false };
      let audio = null;

      function beep(freq) {
        try {
          audio = audio || new (window.AudioContext || window.webkitAudioContext)();
          const o = audio.createOscillator();
          const g = audio.createGain();
          o.frequency.value = freq;
          g.gain.value = 0.05;
          o.connect(g);
          g.connect(audio.destination);
          o.start();
          o.stop(audio.currentTime + 0.06);
        } catch (e) { /* sin audio */ }
      }

      function fit() {
        const r = canvas.parentElement.getBoundingClientRect();
        const k = Math.min(r.width / W, r.height / H);
        canvas.style.width = Math.floor(W * k) + 'px';
        canvas.style.height = Math.floor(H * k) + 'px';
      }

      function pointer(e) {
        e.preventDefault();
        const r = canvas.getBoundingClientRect();
        myX = clamp((e.clientX - r.left) * (W / r.width), PW / 2, W - PW / 2);
      }
      function onDown(e) {
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignorar */ }
        pointer(e);
      }
      function onKey(down) {
        return (e) => {
          if (e.key === 'ArrowLeft' || e.key === 'a') keys.left = down;
          if (e.key === 'ArrowRight' || e.key === 'd') keys.right = down;
        };
      }
      const kd = onKey(true);
      const ku = onKey(false);

      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('pointermove', pointer);
      window.addEventListener('keydown', kd);
      window.addEventListener('keyup', ku);
      window.addEventListener('resize', fit);
      fit();

      function pill(x, y, w, h, color) {
        ctx.fillStyle = color;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, w, h, h / 2);
        else ctx.rect(x, y, w, h);
        ctx.fill();
      }

      function draw(now) {
        if (!running) return;
        raf = requestAnimationFrame(draw);
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;

        if (keys.left) myX = clamp(myX - 460 * dt, PW / 2, W - PW / 2);
        if (keys.right) myX = clamp(myX + 460 * dt, PW / 2, W - PW / 2);
        if (myX !== sentX && now - lastSend >= 33) {
          sentX = myX;
          lastSend = now;
          opts.sendPaddle(flip ? W - myX : myX);
        }

        // fondo y línea central
        ctx.fillStyle = '#0b1d1a';
        ctx.fillRect(0, 0, W, H);
        ctx.setLineDash([10, 10]);
        ctx.strokeStyle = 'rgba(255,255,255,.25)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, H / 2);
        ctx.lineTo(W, H / 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // marcadores
        ctx.fillStyle = 'rgba(255,255,255,.18)';
        ctx.font = 'bold 96px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(st.s[oppIdx]), W / 2, H * 0.25);
        ctx.fillText(String(st.s[myIdx]), W / 2, H * 0.75);

        // paletas
        pill(toViewX(st.p[oppIdx]) - PW / 2, M - PH / 2, PW, PH, '#ff8a80');
        pill(myX - PW / 2, H - M - PH / 2, PW, PH, '#25d366');

        // bola (extrapolada desde el último estado recibido)
        const age = paused || st.w > 0 ? 0 : Math.min((performance.now() - st.t) / 1000, 0.1);
        let bx = st.b[0] + st.b[2] * age;
        const by = st.b[1] + st.b[3] * age;
        if (bx < BR) bx = 2 * BR - bx;
        if (bx > W - BR) bx = 2 * (W - BR) - bx;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(toViewX(bx), toViewY(by), BR, 0, Math.PI * 2);
        ctx.fill();

        // mensajes
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 26px sans-serif';
        if (paused) {
          ctx.fillStyle = 'rgba(0,0,0,.6)';
          ctx.fillRect(0, H / 2 - 40, W, 80);
          ctx.fillStyle = '#ffffff';
          ctx.fillText('Rival desconectado…', W / 2, H / 2);
        } else if (st.w > 0) {
          ctx.fillText('¡Prepárate!', W / 2, H / 2 - 50);
        }
      }
      raf = requestAnimationFrame(draw);

      return {
        onState(m) {
          const prevVy = st.b[3];
          if (m.w === 0 && st.w === 0 && prevVy !== 0 && Math.sign(prevVy) !== Math.sign(m.b[3])) beep(520);
          if (m.s[0] !== st.s[0] || m.s[1] !== st.s[1]) beep(220);
          st = { b: m.b, p: m.p, s: m.s, w: m.w, t: performance.now() };
        },
        setPaused(v) {
          paused = !!v;
        },
        stop() {
          running = false;
          cancelAnimationFrame(raf);
        },
        destroy() {
          running = false;
          cancelAnimationFrame(raf);
          canvas.removeEventListener('pointerdown', onDown);
          canvas.removeEventListener('pointermove', pointer);
          window.removeEventListener('keydown', kd);
          window.removeEventListener('keyup', ku);
          window.removeEventListener('resize', fit);
        },
      };
    },
  };
})();
