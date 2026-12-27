const mb = document.getElementById('mirror-box'), mt = document.getElementById('mirror-text'), mo = document.getElementById('mirror-overlay');
  if (mb && mt && mo) {
    mb.style.backgroundImage = capa ? `url("${capa}")` : 'none';
    if (estado.blackout) { mo.style.opacity = '1'; mt.innerHTML = ''; }
    else if (estado.modo === 'slide' && estado.slides[estado.indice]) {
      const s = estado.slides[estado.indice];
      mo.style.opacity = '0.55';
      mt.style.color = s.tipo === 'refrao' ? corRef : corTxt;
      const corpo = estado.isMusic ? String(s.texto || '').toUpperCase() : String(s.texto || '');
      if (s.tipo === 'recado' && s.rotulo) {
        mt.innerHTML = `<div style="color:${corRef};font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;margin-bottom:4px;">${escHtml(s.rotulo)}</div><div>${escHtml(corpo)}</div>`;
      } else {
        mt.textContent = corpo;
      }
    } else { mo.style.opacity = '0'; mt.innerHTML = ''; }
  }

  const tb = document.getElementById('telao-body'), tt = document.getElementById('telao-text'), to = document.getElementById('telao-overlay');
  if (tb && tt && to) {
    tb.style.backgroundImage = capa ? `url("${capa}")` : 'none';
    tt.style.fontFamily = db.config?.fonteFamilia || "'Segoe UI', Inter, Arial, sans-serif";
    if (estado.blackout) { to.style.opacity = '1'; tt.innerHTML = ''; }
    else if (estado.modo === 'slide' && estado.slides[estado.indice]) {
      const s = estado.slides[estado.indice];
      to.style.opacity = String(1 - ((db.config?.visibilidadeFundoPct || 40) / 100));
      tt.style.color = s.tipo === 'refrao' ? corRef : corTxt;
      const corpo = estado.isMusic ? String(s.texto || '').toUpperCase() : String(s.texto || '');
      if (s.tipo === 'recado' && s.rotulo) {
        tt.innerHTML = `<div style="color:${corRef};font-size:0.55em;font-weight:800;letter-spacing:.08em;text-transform:uppercase;margin-bottom:0.5em;">${escHtml(s.rotulo)}</div><div>${escHtml(corpo)}</div>`;
      } else {
        tt.textContent = corpo;
      }
    } else { to.style.opacity = '0'; tt.innerHTML = ''; }
  }
