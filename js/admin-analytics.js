'use strict';
/* SIRBA — Dashboard administrateur : statistiques réelles, graphique des
   visionnages (Africa/Niamey, jours à zéro conservés), TOP contenus et
   fiche utilisateur. Aucun chiffre inventé : chaque indicateur vient de
   Supabase (profiles, subscriptions, watch_sessions si la migration
   analytics est appliquée, sinon watch_events historique étiqueté). */
(function () {
  const A = window.SirbaAnalytics;
  if (!A) return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n) || 0));
  const fmt1 = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(Number(n) || 0);
  const dateFr = ts => ts ? new Date(ts).toLocaleDateString('fr-FR', { timeZone: A.TZ }) : '—';

  const state = {
    loaded: false, loading: false, error: null, source: null,
    users: [], subs: [], events: [], sessions: [],
    period: '30', customFrom: '', customTo: '',
    topType: 'episodes', topMetric: 'views', topAll: false,
    point: null, contentDetail: null, userDetail: null, userQuery: ''
  };

  async function load() {
    if (state.loading || typeof sb === 'undefined' || !sb) return;
    state.loading = true;
    try {
      const [profiles, subs, sessions, legacy] = await Promise.all([
        sb.from('profiles').select('id,email,name,role,suspended,created_at').order('created_at', { ascending: false }).limit(2000),
        sb.from('subscriptions').select('user_id,plan_id,starts_at,ends_at').order('ends_at', { ascending: false }).limit(2000),
        sb.from('watch_sessions').select('session_id,user_id,episode_id,started_at,watched_s,max_position_s,duration_s,qualified,completed').order('started_at', { ascending: false }).limit(5000),
        sb.from('watch_events').select('user_id,episode_id,seconds,created_at').order('created_at', { ascending: false }).limit(5000)
      ]);
      if (!profiles.error) state.users = profiles.data || [];
      if (!subs.error) state.subs = subs.data || [];
      if (!sessions.error && sessions.data) {
        state.source = 'sessions';
        state.sessions = sessions.data;
        state.events = sessions.data.map(s => ({
          at: s.started_at, seconds: s.watched_s, userId: s.user_id,
          episodeId: s.episode_id, sessionId: s.session_id, qualified: !!s.qualified,
          completed: !!s.completed, maxPosition: s.max_position_s, duration: s.duration_s
        }));
      } else {
        /* Migration analytics non appliquée : historique watch_events seul.
           Les « lectures » y sont des regroupements utilisateur+épisode+jour,
           étiquetés comme tels, jamais présentés comme des sessions exactes. */
        state.source = 'legacy';
        state.sessions = [];
        state.events = (legacy.data || []).map(w => ({
          at: w.created_at, seconds: w.seconds, userId: w.user_id,
          episodeId: w.episode_id, sessionId: null, qualified: false
        }));
      }
      state.loaded = true;
      state.error = profiles.error ? profiles.error.message : null;
    } catch (e) {
      state.error = e && e.message ? e.message : 'Chargement impossible';
    } finally {
      state.loading = false;
      if (typeof route === 'function' && location.hash.startsWith('#/admin')) route();
    }
  }

  const episodeIndex = () => {
    const map = new Map();
    (S.series || []).forEach(s => (s.e || []).forEach(e => map.set(e.id, { series: s, episode: e })));
    return map;
  };
  const activeSub = (userId, now) => state.subs.find(x => x.user_id === userId && Date.parse(x.starts_at) <= now && Date.parse(x.ends_at) > now) || null;

  function cards(now) {
    const t = A.totals(state.events);
    const premium = new Set(), weekly = new Set(), monthly = new Set(), expired = new Set();
    state.subs.forEach(x => {
      const active = Date.parse(x.starts_at) <= now && Date.parse(x.ends_at) > now;
      if (active) { premium.add(x.user_id); (x.plan_id === 'w' ? weekly : monthly).add(x.user_id); }
      else if (Date.parse(x.ends_at) <= now) expired.add(x.user_id);
    });
    expired.forEach(u => { if (premium.has(u)) expired.delete(u); });
    const since30 = now - 30 * 86400000;
    const activeUsers = new Set(state.events.filter(e => Date.parse(e.at) >= since30 && e.userId).map(e => e.userId));
    const episodes = (S.series || []).reduce((a, s) => a + (s.e || []).length, 0);
    const items = [
      ['Utilisateurs inscrits', fmt(state.users.length)],
      ['Utilisateurs actifs (30 j)', fmt(activeUsers.size)],
      ['Abonnés Premium actifs', fmt(premium.size)],
      ['Abonnements hebdomadaires', fmt(weekly.size)],
      ['Abonnements mensuels', fmt(monthly.size)],
      ['Abonnements expirés', fmt(expired.size)],
      ['Séries', fmt((S.series || []).length)],
      ['Épisodes', fmt(episodes)],
      ['Lectures commencées', fmt(t.started)],
      ['Visionnages qualifiés', state.source === 'sessions' ? fmt(t.qualified) : '—'],
      ['Spectateurs uniques', fmt(t.uniques)],
      ['Minutes regardées', fmt(t.minutes)],
      ['Heures regardées', fmt1(t.hours)]
    ];
    return `<div class="adx-cards">${items.map(([n, v]) => `<div class="adx-card"><span>${n}</span><strong>${v}</strong></div>`).join('')}</div>`;
  }

  function periodRows() {
    if (state.period === '12m') {
      const months = A.lastNMonths(12);
      return { rows: A.aggregateMonthly(state.events, months), label: k => A.monthLabel(k), monthly: true };
    }
    let from, to;
    if (state.period === 'custom' && state.customFrom && state.customTo) { from = state.customFrom; to = state.customTo; }
    else {
      const days = A.lastNDays(Number(state.period) || 30);
      from = days[0]; to = days[days.length - 1];
    }
    if (from > to) { const x = from; from = to; to = x; }
    return { rows: A.aggregateDaily(state.events, from, to), label: k => A.dayLabel(k), monthly: false };
  }

  function chart() {
    const { rows, label } = periodRows();
    const W = 720, H = 260, padL = 44, padR = 12, padT = 16, padB = 34;
    const maxV = Math.max(1, ...rows.map(r => r.views));
    const maxM = Math.max(1, ...rows.map(r => r.minutes));
    const x = i => padL + (rows.length <= 1 ? 0 : i * (W - padL - padR) / (rows.length - 1));
    const yV = v => H - padB - (v / maxV) * (H - padT - padB);
    const yM = v => H - padB - (v / maxM) * (H - padT - padB);
    const line = (fn, key) => rows.map((r, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + fn(r[key]).toFixed(1)).join(' ');
    const area = line(yV, 'views') + ` L${x(rows.length - 1).toFixed(1)} ${H - padB} L${x(0).toFixed(1)} ${H - padB} Z`;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const y = H - padB - f * (H - padT - padB);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" class="adx-grid"/><text x="${padL - 6}" y="${y + 4}" class="adx-axis" text-anchor="end">${fmt(maxV * f)}</text>`;
    }).join('');
    const step = Math.max(1, Math.ceil(rows.length / 8));
    const xlabels = rows.map((r, i) => (i % step === 0 || i === rows.length - 1)
      ? `<text x="${x(i)}" y="${H - 10}" class="adx-axis" text-anchor="middle">${esc(label(r.key))}</text>` : '').join('');
    const points = rows.map((r, i) => `<circle cx="${x(i)}" cy="${yV(r.views)}" r="10" class="adx-hit" data-a="adxpoint" data-i="${i}"><title>${esc(label(r.key))} — ${fmt(r.views)} vues, ${fmt(r.minutes)} min, ${fmt(r.uniques)} spectateurs</title></circle><circle cx="${x(i)}" cy="${yV(r.views)}" r="3.5" class="adx-dot"/>`).join('');
    const sel = state.point != null && rows[state.point] ? rows[state.point] : null;
    const filters = [['7', '7 jours'], ['30', '30 jours'], ['90', '90 jours'], ['12m', '12 mois'], ['custom', 'Personnalisée']]
      .map(([v, n]) => `<button class="chip c${state.period === v ? ' on' : ''}" data-a="adxperiod" data-v="${v}">${n}</button>`).join('');
    const custom = state.period === 'custom'
      ? `<div class="adx-custom"><label>Du <input type="date" id="adxFrom" value="${esc(state.customFrom)}"></label><label>Au <input type="date" id="adxTo" value="${esc(state.customTo)}"></label><button class="btn s" data-a="adxcustom">Appliquer</button></div>` : '';
    return `<section class="adx-panel"><div class="adx-head"><h3>Visionnages</h3><div class="chips">${filters}</div></div>${custom}
      <svg viewBox="0 0 ${W} ${H}" class="adx-chart" role="img" aria-label="Graphique des visionnages par jour">
        <defs><linearGradient id="adxGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#a855f7" stop-opacity=".55"/><stop offset="100%" stop-color="#ec4899" stop-opacity=".05"/>
        </linearGradient><linearGradient id="adxLine" x1="0" x2="1"><stop offset="0%" stop-color="#a855f7"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs>
        ${ticks}<path d="${area}" fill="url(#adxGrad)"/>
        <path d="${line(yM, 'minutes')}" class="adx-line-min"/>
        <path d="${line(yV, 'views')}" stroke="url(#adxLine)" class="adx-line-views"/>
        ${points}${xlabels}
      </svg>
      <p class="mu adx-legend"><span class="adx-sw v"></span> Vues <span class="adx-sw m"></span> Minutes regardées · fuseau Africa/Niamey · touchez un point pour le détail</p>
      ${sel ? `<div class="adx-point"><b>${esc(label(sel.key))}</b> · ${fmt(sel.views)} vues · ${fmt(sel.qualifiedViews)} qualifiées · ${fmt(sel.minutes)} minutes (${fmt1(sel.hours)} h) · ${fmt(sel.uniques)} spectateurs uniques</div>` : ''}
    </section>`;
  }

  function contentRows() {
    const idx = episodeIndex();
    const byEpisode = new Map(), bySeries = new Map();
    const bump = (map, id, base, ev) => {
      let r = map.get(id);
      if (!r) { r = { ...base, id, views: 0, uniquesSet: new Set(), seconds: 0, completionSum: 0, completionN: 0, _sess: new Set() }; map.set(id, r); }
      const sess = ev.sessionId || ('legacy:' + (ev.userId || 'anon') + ':' + ev.episodeId + ':' + A.dayKey(ev.at));
      r._sess.add(sess);
      if (ev.userId) r.uniquesSet.add(ev.userId);
      r.seconds += Math.max(0, Number(ev.seconds) || 0);
      const c = A.completionRate(ev.seconds, ev.duration);
      if (c != null && ev.sessionId) { r.completionSum += c; r.completionN++; }
    };
    state.events.forEach(ev => {
      const hit = idx.get(ev.episodeId);
      if (!hit) return;
      const { series: s, episode: e } = hit;
      bump(byEpisode, e.id, {
        title: s.t, subtitle: 'S' + (e.season || 1) + 'E' + e.n + ' · ' + (e.title || ''),
        poster: e.th || s.img || null, seriesId: s.id, episodeId: e.id
      }, ev);
      bump(bySeries, s.id, { title: s.t, subtitle: (s.e || []).length + ' épisodes', poster: s.img || null, seriesId: s.id }, ev);
    });
    const finish = map => [...map.values()].map(r => ({
      ...r, views: r._sess.size, uniques: r.uniquesSet.size,
      completion: r.completionN ? r.completionSum / r.completionN : null
    }));
    if (state.topType === 'series') return finish(bySeries);
    if (state.topType === 'all') return [...finish(bySeries), ...finish(byEpisode)];
    return finish(byEpisode);
  }

  function topContents() {
    const rows = A.rankContents(contentRows(), state.topMetric, state.topAll ? 0 : 10);
    const types = [['series', 'Séries'], ['episodes', 'Épisodes'], ['all', 'Toutes les vidéos']]
      .map(([v, n]) => `<button class="chip c${state.topType === v ? ' on' : ''}" data-a="adxtype" data-v="${v}">${n}</button>`).join('');
    const metrics = [['views', 'Plus vues'], ['seconds', 'Plus de minutes'], ['hours', 'Plus d’heures'], ['uniques', 'Plus de spectateurs'], ['completion', 'Meilleur taux de complétion']]
      .map(([v, n]) => `<button class="chip c${state.topMetric === v ? ' on' : ''}" data-a="adxmetric" data-v="${v}">${n}</button>`).join('');
    const list = rows.map(r => `<button class="adx-row" data-a="adxcontent" data-id="${esc(r.id)}">
      <span class="adx-rank">${r.rank}</span>
      ${r.poster ? `<img src="${esc(r.poster)}" alt="" loading="lazy">` : '<span class="adx-noposter">SIRBA</span>'}
      <span class="adx-row-main"><b>${esc(r.title)}</b><small>${esc(r.subtitle || '')}</small>
      <span class="adx-bar"><i style="width:${Math.round(r.bar * 100)}%"></i></span></span>
      <span class="adx-row-stats"><b>${fmt(r.views)}</b> vues<br>${fmt(r.uniques)} spect. · ${fmt(r.minutes)} min · ${fmt1(r.hours)} h<br>${r.completion == null ? 'complétion —' : 'complétion ' + Math.round(r.completion * 100) + ' %'}</span>
    </button>`).join('') || '<p class="mu">Aucun visionnage enregistré pour le moment.</p>';
    const detail = state.contentDetail ? contentDetail(state.contentDetail) : '';
    return `<section class="adx-panel"><div class="adx-head"><h3>TOP CONTENUS</h3></div>
      <div class="chips">${types}</div><div class="chips">${metrics}</div>
      <div class="adx-list">${list}</div>
      <button class="btn s o" data-a="adxall">${state.topAll ? 'Voir le top 10' : 'Voir tous les contenus'}</button>
      ${detail}</section>`;
  }

  function contentDetail(id) {
    const rows = contentRows();
    const r = rows.find(x => x.id === id);
    if (!r) return '';
    const evs = state.events.filter(ev => ev.episodeId === r.episodeId || (r.seriesId && !r.episodeId && (episodeIndex().get(ev.episodeId) || {}).series && episodeIndex().get(ev.episodeId).series.id === r.seriesId));
    const t = A.totals(evs);
    const last = evs.slice().sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    return `<div class="adx-detail"><h4>${esc(r.title)}</h4><p class="mu">${esc(r.subtitle || '')}</p>
      <p>${fmt(t.started)} lectures · ${fmt(t.uniques)} spectateurs uniques · ${fmt(t.minutes)} minutes · ${fmt1(t.hours)} heures
      ${r.completion == null ? '' : ' · complétion moyenne ' + Math.round(r.completion * 100) + ' %'}
      ${last ? ' · dernier visionnage le ' + dateFr(last.at) : ''}</p></div>`;
  }

  function usersList(now) {
    const q = state.userQuery.toLowerCase();
    const list = state.users.filter(u => !q || String(u.email || '').toLowerCase().includes(q) || String(u.name || '').toLowerCase().includes(q));
    const rows = list.slice(0, 100).map(u => {
      const sub = activeSub(u.id, now);
      return `<button class="adx-row" data-a="adxuser" data-id="${esc(u.id)}">
        <span class="adx-row-main"><b>${esc(u.name || u.email || u.id)}</b><small>${esc(u.email || '')} · inscrit le ${dateFr(u.created_at)}</small></span>
        <span class="chip${sub ? ' okc' : ''}">${u.suspended ? 'Suspendu' : sub ? 'Premium ' + (sub.plan_id === 'w' ? 'hebdo' : 'mensuel') : 'Gratuit'}</span>
      </button>`;
    }).join('') || '<p class="mu">Aucun utilisateur trouvé.</p>';
    return `<section class="adx-panel"><div class="adx-head"><h3>Utilisateurs (${fmt(state.users.length)})</h3></div>
      <div class="adx-custom"><input id="adxUserQ" type="search" placeholder="Rechercher un nom ou un e-mail" value="${esc(state.userQuery)}">
      <button class="btn s" data-a="adxusersearch">Rechercher</button></div>
      <div class="adx-list">${rows}</div>
      ${state.userDetail ? userDetail(state.userDetail, now) : ''}</section>`;
  }

  function userDetail(userId, now) {
    const u = state.users.find(x => x.id === userId);
    if (!u) return '';
    const subs = state.subs.filter(x => x.user_id === userId).sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at));
    const sub = activeSub(userId, now);
    const evs = state.events.filter(e => e.userId === userId);
    const t = A.totals(evs);
    const idx = episodeIndex();
    const recent = evs.slice().sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 10).map(ev => {
      const hit = idx.get(ev.episodeId);
      const name = hit ? hit.series.t + ' · S' + (hit.episode.season || 1) + 'E' + hit.episode.n : 'Épisode supprimé';
      return `<li>${esc(name)} — ${dateFr(ev.at)} · ${fmt((ev.seconds || 0) / 60)} min${ev.qualified ? ' · qualifié' : ''}</li>`;
    }).join('');
    const consulted = [...new Set(evs.map(ev => { const h = idx.get(ev.episodeId); return h ? h.series.t : null; }).filter(Boolean))];
    return `<div class="adx-detail"><h4>${esc(u.name || u.email || '')}</h4>
      <p class="mu">${esc(u.email || '')} · inscrit le ${dateFr(u.created_at)} · rôle ${esc(u.role || 'viewer')} · compte ${u.suspended ? 'suspendu' : 'actif'}</p>
      <p><b>${sub ? 'Premium actif' : 'Gratuit'}</b>${sub ? ' · ' + (sub.plan_id === 'w' ? 'hebdomadaire' : 'mensuel') + ' · du ' + dateFr(sub.starts_at) + ' au ' + dateFr(sub.ends_at) : ''}</p>
      ${subs.length ? `<p class="mu">Historique : ${subs.map(x => (x.plan_id === 'w' ? 'Hebdo' : 'Mensuel') + ' ' + dateFr(x.starts_at) + ' → ' + dateFr(x.ends_at)).join(' · ')}</p>` : '<p class="mu">Aucun abonnement enregistré.</p>'}
      <p>${fmt(t.started)} lectures commencées · ${state.source === 'sessions' ? fmt(t.qualified) + ' visionnages qualifiés · ' : ''}${fmt(t.minutes)} minutes · ${fmt1(t.hours)} heures</p>
      ${consulted.length ? `<p class="mu">Séries consultées : ${esc(consulted.join(', '))}</p>` : ''}
      ${recent ? `<ul class="adx-recent">${recent}</ul>` : '<p class="mu">Aucune lecture enregistrée.</p>'}
    </div>`;
  }

  function sourceNote() {
    if (state.source === 'sessions') return '<p class="mu">Source : sessions de lecture réelles (heartbeat). Un visionnage qualifié = au moins 30 secondes regardées ou 50 % de l’épisode.</p>';
    return '<p class="mu">Source : historique <b>watch_events</b> uniquement. La migration analytics (sessions + heartbeat) n’est pas encore appliquée : les lectures sont regroupées par utilisateur, épisode et jour, et les visionnages qualifiés ne sont pas mesurables sur l’historique. Le suivi fin commencera après activation, sans inventer le passé.</p>';
  }

  function render(tab) {
    if (!state.loaded && !state.loading) load();
    if (state.loading && !state.loaded) return '<div class="adx-panel"><p class="mu">Chargement des statistiques réelles…</p></div>';
    const now = Date.now();
    const err = state.error ? `<div class="box er">${esc(state.error)}</div>` : '';
    if (tab === 'u') return err + sourceNote() + usersList(now);
    if (tab === 't') return err + sourceNote() + chart() + topContents();
    return err + sourceNote() + cards(now) + chart() + topContents();
  }

  const rerender = () => { if (typeof route === 'function') route(); };
  if (typeof SV !== 'undefined' && SV.acts) {
    SV.acts.adxperiod = d => { state.period = d.v; state.point = null; rerender(); };
    SV.acts.adxcustom = () => {
      const f = document.getElementById('adxFrom'), t = document.getElementById('adxTo');
      state.customFrom = f ? f.value : ''; state.customTo = t ? t.value : '';
      state.point = null; rerender();
    };
    SV.acts.adxpoint = d => { state.point = Number(d.i); rerender(); };
    SV.acts.adxtype = d => { state.topType = d.v; state.contentDetail = null; rerender(); };
    SV.acts.adxmetric = d => { state.topMetric = d.v; rerender(); };
    SV.acts.adxall = () => { state.topAll = !state.topAll; rerender(); };
    SV.acts.adxcontent = d => { state.contentDetail = state.contentDetail === d.id ? null : d.id; rerender(); };
    SV.acts.adxuser = d => { state.userDetail = state.userDetail === d.id ? null : d.id; rerender(); };
    SV.acts.adxusersearch = () => {
      const q = document.getElementById('adxUserQ');
      state.userQuery = q ? q.value : ''; rerender();
    };
  }

  window.SirbaAdminAnalytics = { render, load, _state: state };
})();
