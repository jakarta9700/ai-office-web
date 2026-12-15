/* AI 비서실 대시보드 (Public · GitHub Pages)
 *
 * · Google 로그인 게이트: 세션 토큰은 sessionStorage에만 저장, 401이면 로그아웃 화면
 * · 탭 2개: 비서실 지시(대상 선택 → 1회 질문, 25초 폴링, 화면에 띄우면 즉시 ack)
 *           에이전트 채팅방(28초 피드 동기화, 말풍선, 정리·되돌리기는 화면에서만)
 * · 대상: 메타 뮤즈(web) · 피클 AI(pickle) · 제미나이(gemini) · 지피티(gpt).
 *   자동 회의는 2자(뮤즈·피클) / 3자(+제미나이) / 4자(+지피티).
 * · 프론트엔드에는 비밀값이 없습니다. config.js에는 API 주소와 Google 클라이언트 ID만.
 * · ?demo=1 로 열면 서버 없이 샘플 대화로 화면만 확인할 수 있습니다.
 */
(function () {
  'use strict';

  var CONFIG = window.AI_OFFICE_CONFIG || {};
  var API_BASE = String(CONFIG.API_BASE_URL || '').replace(/\/+$/, '');
  var CLIENT_ID = String(CONFIG.GOOGLE_CLIENT_ID || '');
  var DEMO = new URLSearchParams(window.location.search).get('demo') === '1';

  var SESSION_KEY = 'aiOfficeSession';
  var TAB_KEY = 'aiOfficeTab';
  var MODE_KEY = 'aiOfficeMode';
  var TURNS_KEY = 'aiOfficeMeetingTurns';
  var TARGET_KEY = 'aiOfficeTarget';
  var ROOM_TARGET_KEY = 'aiOfficeRoomTarget';
  var PARTY_KEY = 'aiOfficeParty';
  var OFFICE_IDS_KEY = 'aiOfficeSentIds';
  var ROOM_IDS_KEY = 'aiOfficeRoomIds';

  var OFFICE_POLL_MS = 25000;
  var ROOM_POLL_MS = 28000;
  var FEED_LIMIT = 100;

  var AI_LABEL = { web: '메타 뮤즈', 'agent-room': '메타 뮤즈', pickle: '피클 AI', gemini: '제미나이', gpt: '지피티' };
  var AI_SHORT = { web: '뮤', 'agent-room': '뮤', pickle: '피', gemini: '제', gpt: 'G' };
  var AI_CLASS = { web: 'muse', 'agent-room': 'muse', pickle: 'pickle', gemini: 'gemini', gpt: 'gpt' };
  var TURN_CHOICES = [4, 6, 8];
  var ROUND_TARGETS = ['muse', 'pickle', 'gemini', 'gpt'];
  var PARTIES = {
    duo: { sources: ['agent-room', 'pickle'], labels: ['메타 뮤즈', '피클 AI'], text: '메타 뮤즈 → 피클 AI' },
    trio: {
      sources: ['agent-room', 'pickle', 'gemini'],
      labels: ['메타 뮤즈', '피클 AI', '제미나이'],
      text: '메타 뮤즈 → 피클 AI → 제미나이'
    },
    quad: {
      sources: ['agent-room', 'pickle', 'gemini', 'gpt'],
      labels: ['메타 뮤즈', '피클 AI', '제미나이', '지피티'],
      text: '메타 뮤즈 → 피클 AI → 제미나이 → 지피티'
    }
  };

  var state = {
    session: null,
    tab: 'office',
    ready: false,
    office: { target: 'muse', items: [], sending: false, timer: null, ids: [] },
    room: {
      items: [], mode: 'single', turns: 4, target: 'muse', party: 'duo',
      sending: false, timer: null, ids: [], tidied: false
    }
  };

  // ───────────── 작은 도구 ─────────────
  function qs(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function readJSON(key, fallback) {
    try {
      var raw = window.sessionStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (err) { return fallback; }
  }

  function writeJSON(key, value) {
    try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* 무시 */ }
  }

  function removeKey(key) {
    try { window.sessionStorage.removeItem(key); } catch (err) { /* 무시 */ }
  }

  function timeText(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    var hh = String(date.getHours()).padStart(2, '0');
    var mm = String(date.getMinutes()).padStart(2, '0');
    return hh + ':' + mm;
  }

  function nowText() { return timeText(new Date().toISOString()); }

  /** 1턴 머리말 `[자동 회의 n/max] 주제:`를 떼고 주제 원문만 남깁니다. */
  function stripHeader(message) {
    var text = String(message || '');
    var match = /^\s*\[자동 회의\s*(\d+)\s*\/\s*(\d+)\]\s*주제:\s*([\s\S]*)$/.exec(text);
    if (!match) return { text: text, turn: null, max: null };
    var body = match[3].split('\n')[0].trim();
    return { text: body || match[3].trim(), turn: Number(match[1]), max: Number(match[2]) };
  }

  function toast(message, actionLabel, action) {
    var node = qs('toast');
    node.replaceChildren(el('span', '', message));
    if (actionLabel && action) {
      var btn = el('button', '', actionLabel);
      btn.type = 'button';
      btn.addEventListener('click', function () { hideToast(); action(); });
      node.appendChild(btn);
    }
    node.hidden = false;
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(hideToast, 4500);
  }

  function hideToast() { qs('toast').hidden = true; }

  // ───────────── 세션 ─────────────
  function saveSession(session) {
    state.session = session;
    writeJSON(SESSION_KEY, session);
  }

  function signOut(message) {
    state.session = null;
    state.ready = false;
    removeKey(SESSION_KEY);
    stopTimers();
    qs('app-view').hidden = true;
    qs('login-view').hidden = false;
    if (message) showLoginError(message);
    if (window.google && window.google.accounts && window.google.accounts.id && !DEMO) {
      try { window.google.accounts.id.disableAutoSelect(); } catch (err) { /* 무시 */ }
    }
  }

  function showLoginError(message) {
    var node = qs('login-error');
    node.textContent = message;
    node.hidden = !message;
  }

  // ───────────── API ─────────────
  function api(path, options) {
    var opts = options || {};
    var headers = { Accept: 'application/json' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.session && state.session.token) {
      headers.Authorization = 'Bearer ' + state.session.token;
    }
    return fetch(API_BASE + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    }).then(function (response) {
      if (response.status === 401) {
        signOut('세션이 만료됐어요. 다시 로그인해 주세요.');
        var authError = new Error('로그인이 필요해요');
        authError.code = 'unauthorized';
        throw authError;
      }
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var error = new Error(data && data.detail ? data.detail : '요청에 실패했어요 (' + response.status + ')');
          error.status = response.status;
          throw error;
        }
        return data;
      });
    });
  }

  // ───────────── 로그인 ─────────────
  function initGoogle(attempt) {
    if (DEMO) return;
    var tries = attempt || 0;
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      if (tries < 40) window.setTimeout(function () { initGoogle(tries + 1); }, 300);
      else showLoginError('Google 로그인 스크립트를 불러오지 못했어요. 새로 고침해 주세요.');
      return;
    }
    if (!CLIENT_ID || CLIENT_ID.indexOf('YOUR_') === 0 || CLIENT_ID.indexOf('YOUR_GOOGLE') !== -1) {
      showLoginError('config.js의 GOOGLE_CLIENT_ID를 채워 주세요.');
      return;
    }
    if (!API_BASE) {
      showLoginError('config.js의 API_BASE_URL을 채워 주세요.');
      return;
    }
    window.google.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: handleCredential,
      auto_select: false,
      ux_mode: 'popup'
    });
    window.google.accounts.id.renderButton(qs('gsi-button'), {
      type: 'standard',
      theme: 'filled_black',
      size: 'large',
      shape: 'pill',
      text: 'signin_with',
      locale: 'ko',
      width: 280
    });
  }

  function handleCredential(response) {
    showLoginError('');
    fetch(API_BASE + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          if (res.status === 403) throw new Error('허용 목록에 없는 계정이에요. 관리자에게 문의하세요.');
          if (res.status === 429) throw new Error('로그인 시도가 너무 잦아요. 잠시 후 다시 시도해 주세요.');
          throw new Error(data && data.detail ? data.detail : '로그인에 실패했어요.');
        }
        var expires = Date.parse(data.expires_at);
        saveSession({
          token: data.session_token,
          email: data.email,
          exp: isNaN(expires) ? Date.now() + 24 * 3600 * 1000 : expires
        });
        enterApp();
      });
    }).catch(function (err) {
      showLoginError(err.message || '릴레이 서버에 연결하지 못했어요.');
    });
  }

  function enterApp() {
    state.ready = true;
    qs('login-view').hidden = true;
    qs('app-view').hidden = false;
    qs('who').textContent = ((state.session && state.session.email) || '') + (DEMO ? ' · 데모 화면' : '');
    switchTab(state.tab);
  }

  // ───────────── 탭 ─────────────
  function switchTab(tab) {
    state.tab = tab;
    writeJSON(TAB_KEY, tab);
    ['office', 'room'].forEach(function (name) {
      var button = qs('tab-' + name);
      var panel = qs('panel-' + name);
      var active = name === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      panel.hidden = !active;
    });
    startPolling();
  }

  function stopTimers() {
    window.clearInterval(state.office.timer);
    window.clearInterval(state.room.timer);
    state.office.timer = null;
    state.room.timer = null;
  }

  function startPolling() {
    stopTimers();
    if (DEMO || !state.ready || !state.session) return;
    if (state.tab === 'office') {
      refreshOffice();
      state.office.timer = window.setInterval(refreshOffice, OFFICE_POLL_MS);
    } else {
      refreshRoom({ scroll: true });
      state.room.timer = window.setInterval(function () { refreshRoom({ scroll: false }); }, ROOM_POLL_MS);
    }
  }

  // ───────────── 탭 1 · 비서실 지시 ─────────────
  function targetLabel(target) {
    if (target === 'pickle') return '피클 AI';
    if (target === 'gemini') return '제미나이';
    if (target === 'gpt') return '지피티';
    return '메타 뮤즈';
  }

  function setTarget(target) {
    state.office.target = ROUND_TARGETS.indexOf(target) !== -1 ? target : 'muse';
    writeJSON(TARGET_KEY, state.office.target);
    Array.prototype.forEach.call(document.querySelectorAll('.target'), function (button) {
      var on = button.dataset.target === state.office.target;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    qs('office-input').placeholder = targetLabel(state.office.target) + '에게 한 번만 물어보기';
  }

  function officeIds() { return state.office.ids; }

  function addOfficeId(id) {
    if (!id) return;
    state.office.ids = state.office.ids.concat([id]).slice(-40);
    writeJSON(OFFICE_IDS_KEY, state.office.ids);
  }

  function refreshOffice() {
    if (DEMO) { renderOffice(); return Promise.resolve(); }
    return api('/api/agent-chat/feed?limit=' + FEED_LIMIT).then(function (data) {
      var ids = officeIds();
      state.office.items = (data.items || []).filter(function (item) {
        return ids.indexOf(item.id) !== -1;
      });
      renderOffice();
      var waiting = state.office.items.filter(function (item) { return item.status === 'pending'; }).length;
      qs('office-status').textContent = waiting
        ? '답변을 기다리는 중 ' + waiting + '건 · 25초마다 확인합니다'
        : '25초마다 답변을 확인합니다 · 최근 확인 ' + nowText();

      var toAck = state.office.items
        .filter(function (item) { return item.status === 'done' && !item.acked; })
        .map(function (item) { return item.id; });
      if (toAck.length) {
        api('/api/muse-chat/replies/ack', { method: 'POST', body: { ids: toAck } }).catch(function () { /* ack 실패는 조용히 */ });
      }
    }).catch(function () { /* 폴링 실패는 다음 주기에 */ });
  }

  function renderOffice() {
    var list = qs('office-list');
    var items = state.office.items.slice().sort(function (a, b) {
      return String(a.created_at) < String(b.created_at) ? 1 : -1;
    });
    if (!items.length) {
      list.replaceChildren(el('p', 'empty', '아직 보낸 지시가 없어요.\n대상을 고르고 한 번만 물어보세요.'));
      return;
    }
    var frag = document.createDocumentFragment();
    items.forEach(function (item) {
      var card = el('div', 'office-item');
      var head = el('div', 'office-head');
      head.appendChild(el('span', '', (AI_LABEL[item.source] || 'AI') + ' · ' + timeText(item.created_at)));
      var chip = el('span', 'chip ' + (item.status === 'done' ? 'done' : 'pending'),
        item.status === 'done' ? '답변 도착' : '대기 중');
      head.appendChild(chip);
      card.appendChild(head);
      card.appendChild(el('p', 'office-q', item.message));
      if (item.status === 'done' && item.reply) {
        card.appendChild(el('div', 'office-a ' + (AI_CLASS[item.source] || 'muse'), item.reply));
      }
      frag.appendChild(card);
    });
    list.replaceChildren(frag);
  }

  function sendOffice(event) {
    event.preventDefault();
    var input = qs('office-input');
    var text = input.value.trim();
    if (!text || state.office.sending) return;
    if (DEMO) { toast('데모 화면이라 실제로 보내지 않아요'); return; }

    state.office.sending = true;
    var button = qs('office-form').querySelector('button[type="submit"]');
    button.disabled = true;
    api('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, target: state.office.target, meeting_turns: 1 }
    }).then(function (data) {
      input.value = '';
      addOfficeId(data.item && data.item.id);
      return refreshOffice();
    }).catch(function (err) {
      toast(err.message || '보내지 못했어요');
    }).then(function () {
      state.office.sending = false;
      button.disabled = false;
    });
  }

  // ───────────── 탭 2 · 에이전트 채팅방 ─────────────
  function setMode(mode) {
    state.room.mode = mode === 'meeting' ? 'meeting' : 'single';
    writeJSON(MODE_KEY, state.room.mode);
    Array.prototype.forEach.call(document.querySelectorAll('.mode'), function (button) {
      var on = button.dataset.mode === state.room.mode;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    qs('single-targets').hidden = state.room.mode !== 'single';
    qs('meeting-options').hidden = state.room.mode !== 'meeting';
    updateComposeText();
  }

  function setRoomTarget(target) {
    state.room.target = ROUND_TARGETS.indexOf(target) !== -1 ? target : 'muse';
    writeJSON(ROOM_TARGET_KEY, state.room.target);
    Array.prototype.forEach.call(document.querySelectorAll('[data-room-target]'), function (button) {
      var on = button.dataset.roomTarget === state.room.target;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    updateComposeText();
  }

  function setParty(party) {
    state.room.party = PARTIES[party] ? party : 'duo';
    writeJSON(PARTY_KEY, state.room.party);
    Array.prototype.forEach.call(document.querySelectorAll('[data-party]'), function (button) {
      var on = button.dataset.party === state.room.party;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    updateComposeText();
  }

  function setTurns(turns) {
    var value = Number(turns);
    state.room.turns = TURN_CHOICES.indexOf(value) !== -1 ? value : 4;
    writeJSON(TURNS_KEY, state.room.turns);
    Array.prototype.forEach.call(document.querySelectorAll('[data-turns]'), function (button) {
      var on = Number(button.dataset.turns) === state.room.turns;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    updateComposeText();
  }

  function updateComposeText() {
    var input = qs('room-input');
    var hint = qs('compose-hint');
    if (state.room.mode === 'meeting') {
      var party = PARTIES[state.room.party] || PARTIES.duo;
      var turns = state.room.turns;
      input.placeholder = '회의 주제를 입력하세요';
      hint.textContent = party.text + ' 순으로 ' + turns + '턴 진행하고 마지막 답변으로 마무리해요';
    } else {
      input.placeholder = targetLabel(state.room.target) + '에게 한 번 묻기';
      hint.textContent = '1회 질문은 ' + targetLabel(state.room.target) + '에게 전달돼요 · 나머지에게는 비서실 지시 탭에서';
    }
  }

  function addRoomId(id) {
    if (!id) return;
    state.room.ids = state.room.ids.concat([id]).slice(-60);
    writeJSON(ROOM_IDS_KEY, state.room.ids);
  }

  function refreshRoom(options) {
    var opts = options || {};
    if (DEMO) { renderRoom(opts); return Promise.resolve(); }
    return api('/api/agent-chat/feed?limit=' + FEED_LIMIT).then(function (data) {
      var ids = state.room.ids;
      state.room.items = (data.items || []).filter(function (item) {
        return !!item.meeting_id || ids.indexOf(item.id) !== -1;
      }).slice(-60);
      renderRoom(opts);
      updateRoomStatus();
    }).catch(function () { /* 다음 주기 */ });
  }

  function updateRoomStatus() {
    var waiting = state.room.items.filter(function (item) { return item.status === 'pending'; }).length;
    qs('room-status').textContent = waiting
      ? '다음 답변을 기다려요 · ' + nowText() + ' 확인'
      : '28초마다 새로 고칩니다 · 최근 확인 ' + nowText();
  }

  function myBubble(item, turn, max) {
    var row = el('div', 'msg msg-mine');
    var body = el('div', 'msg-body');
    var plate = el('div', 'nameplate');
    if (turn) plate.appendChild(el('span', 'turn-tag', '회의 ' + turn + '/' + max));
    plate.appendChild(el('span', '', '나'));
    plate.appendChild(el('span', 'time', timeText(item.created_at)));
    body.appendChild(plate);
    var stripped = stripHeader(item.message);
    body.appendChild(el('div', 'bubble', stripped.text || item.message));
    row.appendChild(body);
    return row;
  }

  function aiBubble(item, turn, max) {
    var variant = AI_CLASS[item.source] || 'muse';
    var row = el('div', 'msg msg-ai ' + variant);
    row.appendChild(el('div', 'avatar ' + variant, AI_SHORT[item.source] || '뮤'));
    var body = el('div', 'msg-body');
    var plate = el('div', 'nameplate');
    plate.appendChild(el('span', '', AI_LABEL[item.source] || 'AI'));
    if (turn) plate.appendChild(el('span', 'turn-tag', turn + '/' + max));
    plate.appendChild(el('span', 'time', timeText(item.replied_at || item.created_at)));
    body.appendChild(plate);
    body.appendChild(el('div', 'bubble', item.reply || ''));
    row.appendChild(body);
    return row;
  }

  function relayBadge(item, turn, max) {
    var label = AI_LABEL[item.source] || 'AI';
    var tail = item.status === 'done' ? label + ' 답변 도착' : label + '에게 전달 중';
    var count = (item.participants && item.participants.length) || 2;
    var head = count > 2 ? count + '자 회의 ' : '회의 ';
    return el('div', 'relay-badge', '🤝 ' + head + turn + '/' + max + ' · ' + tail);
  }

  function renderRoom(options) {
    var chat = qs('chat');
    var opts = options || {};
    var items = state.room.items;

    if (!items.length) {
      chat.replaceChildren(el('p', 'empty',
        '아직 대화가 없어요.\n💬 1회 질문으로 한 번 묻거나, 🤝 자동 회의를 켜고 주제를 던져 보세요.'));
      return;
    }

    var frag = document.createDocumentFragment();
    items.forEach(function (item) {
      var isMeeting = !!item.meeting_id;
      var turn = item.turn_index || 1;
      var max = item.max_turns || 1;
      if (isMeeting && turn > 1) {
        frag.appendChild(relayBadge(item, turn, max));
      } else {
        frag.appendChild(myBubble(item, isMeeting ? turn : null, isMeeting ? max : null));
      }
      if (item.status === 'done' && item.reply) {
        frag.appendChild(aiBubble(item, isMeeting ? turn : null, isMeeting ? max : null));
      }
    });
    chat.replaceChildren(frag);
    chat.classList.toggle('is-tidied', !!state.room.tidied);
    if (opts.scroll) chat.scrollTop = chat.scrollHeight;
  }

  function sendRoom(event) {
    event.preventDefault();
    var input = qs('room-input');
    var text = input.value.trim();
    if (!text || state.room.sending) return;
    if (DEMO) { toast('데모 화면이라 실제로 보내지 않아요'); return; }

    state.room.sending = true;
    var button = qs('room-form').querySelector('button[type="submit"]');
    button.disabled = true;
    var isMeeting = state.room.mode === 'meeting';
    var payload = { message: text, meeting_turns: isMeeting ? state.room.turns : 1 };
    if (isMeeting) {
      payload.participants = (PARTIES[state.room.party] || PARTIES.duo).sources.slice();
    } else {
      payload.target = state.room.target;
    }

    api('/api/muse-chat/send', { method: 'POST', body: payload }).then(function (data) {
      input.value = '';
      addRoomId(data.item && data.item.id);
      return refreshRoom({ scroll: true });
    }).catch(function (err) {
      toast(err.message || '보내지 못했어요');
    }).then(function () {
      state.room.sending = false;
      button.disabled = false;
      input.focus();
    });
  }

  function tidyChat() {
    if (state.room.tidied) return;
    state.room.tidied = true;
    qs('chat').classList.add('is-tidied');
    toast('화면을 정리했어요', '되돌리기', function () {
      state.room.tidied = false;
      qs('chat').classList.remove('is-tidied');
    });
  }

  // ───────────── 데모(?demo=1) ─────────────
  function enterDemo() {
    var now = Date.now();
    function at(minutesAgo) { return new Date(now - minutesAgo * 60000).toISOString(); }

    state.session = { token: 'demo', email: 'koo@example.com', exp: now + 3600000 };
    state.room.ids = ['demo-single', 'demo-gpt'];
    state.office.ids = ['demo-office', 'demo-office-gpt'];
    var topic = '1월 신규 고객 유입 아이디어';
    var quad = ['agent-room', 'pickle', 'gemini', 'gpt'];
    state.room.items = [
      {
        id: 'demo-single', message: '이번 주 금요일 납품 일정 정리해줘', source: 'pickle', status: 'done',
        reply: '금요일 10:00 거래처 A 납품, 14:00 B 매장 입고로 정리했습니다.', created_at: at(34),
        replied_at: at(33), acked: true, meeting_id: null, topic: null, turn_index: 1, max_turns: 1, turns_left: 0,
        participants: null
      },
      {
        id: 'demo-gpt', message: '이번 달 고정비에서 줄일 수 있는 항목 점검해줘', source: 'gpt', status: 'done',
        reply: '고정비 6개 중 ① 안 쓰는 구독 2개(월 3.3만원) ② 주말 배송 1회 통합(월 4만원) 순으로 먼저 줄이면 됩니다.\n\n체크리스트: 해지일 확인 → 위약금 여부 → 다음 달 명세서에서 재확인.',
        created_at: at(27), replied_at: at(26), acked: true, meeting_id: null, topic: null,
        turn_index: 1, max_turns: 1, turns_left: 0, participants: null
      },
      {
        id: 'demo-m1',
        message: '[자동 회의 1/8] 주제: ' + topic + '\n\n회의를 여는 턴입니다.',
        source: 'agent-room', status: 'done',
        reply: '주제를 한 줄로 정의하면 "겨울 비수기 신규 손님 30명 만들기"입니다.\n\n1. 네이버 플레이스 사진·리뷰 정비\n2. 인스타 릴스 3편(작업 현장 비하인드)\n3. 단골 소개 이벤트(2인 방문 10%)\n4. 동네 카페·미용실과 교차 쿠폰',
        created_at: at(16), replied_at: at(15), acked: true,
        meeting_id: 'mtg_demo', topic: topic, turn_index: 1, max_turns: 8, turns_left: 7, participants: quad
      },
      {
        id: 'demo-m2',
        message: '[자동 회의 2/8] 주제: ' + topic + '\n\n메타 뮤즈의 직전 답변: ...',
        source: 'pickle', status: 'done',
        reply: '실행 관점에서 보면 릴스 3편이 가장 빠릅니다. 비용은 0원, 준비는 2시간이면 됩니다.\n\n걸림돌은 촬영·편집 시간이에요. 월요일 오전에 한 번에 3편을 찍어 두는 방식으로 잡으면 됩니다.',
        created_at: at(11), replied_at: at(10), acked: true,
        meeting_id: 'mtg_demo', topic: topic, turn_index: 2, max_turns: 8, turns_left: 6, participants: quad
      },
      {
        id: 'demo-m3',
        message: '[자동 회의 3/8] 주제: ' + topic + '\n\n피클 AI의 직전 답변: ...',
        source: 'gemini', status: 'done',
        reply: '같은 영상을 세 각도로 나눠 보는 건 어떨까요. ① 작업 전/후 ② 손님이 고른 이유 ③ 사장님의 10초 팁.\n\n시청자 관점에서는 ②가 저장·공유가 가장 많습니다.',
        created_at: at(7), replied_at: at(6), acked: true,
        meeting_id: 'mtg_demo', topic: topic, turn_index: 3, max_turns: 8, turns_left: 5, participants: quad
      },
      {
        id: 'demo-m4',
        message: '[자동 회의 4/8] 주제: ' + topic + '\n\n제미나이의 직전 답변: ...',
        source: 'gpt', status: 'done',
        reply: '세 각도를 실제로 찍으려면 준비물이 갈라집니다. 릴스 3편을 한 번에 돌리려면 촬영 목록을 먼저 고정하세요.\n\n체크리스트: ① 컷 3개 이상 확보 ② 자막 문구 사전 작성 ③ 업로드 요일 고정 ④ 2주 뒤 저장수 비교.',
        created_at: at(4), replied_at: at(3), acked: true,
        meeting_id: 'mtg_demo', topic: topic, turn_index: 4, max_turns: 8, turns_left: 4, participants: quad
      },
      {
        id: 'demo-m5',
        message: '[자동 회의 5/8] 주제: ' + topic + '\n\n지피티의 직전 답변: ...',
        source: 'agent-room', status: 'pending', reply: null,
        created_at: at(1), replied_at: null, acked: false,
        meeting_id: 'mtg_demo', topic: topic, turn_index: 5, max_turns: 8, turns_left: 3, participants: quad
      }
    ];
    state.office.items = [
      {
        id: 'demo-office', message: '이번 달 카드 매출 정리해서 알려줘', source: 'web', status: 'done',
        reply: '11월 카드 매출은 1,842,000원, 전월 대비 +6.2%입니다. 가장 많이 늘어난 요일은 토요일입니다.',
        created_at: at(120), replied_at: at(118), acked: false, meeting_id: null, topic: null,
        turn_index: 1, max_turns: 1, turns_left: 0, participants: null
      },
      {
        id: 'demo-office-gpt', message: '1월 세금 신고 전에 챙길 서류 체크해줘', source: 'gpt', status: 'done',
        reply: '① 매입세금계산서 누락 확인 ② 카드·현금영수증 합계 대사 ③ 인건비 지급 명세 ④ 임대료 계약서 사본 ⑤ 전자신고용 공동인증서 유효기간. 이 다섯만 먼저 막으면 됩니다.',
        created_at: at(58), replied_at: at(57), acked: false, meeting_id: null, topic: null,
        turn_index: 1, max_turns: 1, turns_left: 0, participants: null
      }
    ];
    enterApp();
    renderOffice();
    renderRoom({ scroll: true });
    updateRoomStatus();
  }

  // ───────────── 이벤트 ─────────────
  function bind() {
    qs('logout').addEventListener('click', function () {
      signOut('');
      showLoginError('');
    });

    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (button) {
      button.addEventListener('click', function () { switchTab(button.dataset.tab); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('.target'), function (button) {
      button.addEventListener('click', function () { setTarget(button.dataset.target); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-room-target]'), function (button) {
      button.addEventListener('click', function () { setRoomTarget(button.dataset.roomTarget); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-party]'), function (button) {
      button.addEventListener('click', function () { setParty(button.dataset.party); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('.mode'), function (button) {
      button.addEventListener('click', function () { setMode(button.dataset.mode); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-turns]'), function (button) {
      button.addEventListener('click', function () { setTurns(button.dataset.turns); });
    });

    qs('office-form').addEventListener('submit', sendOffice);
    qs('room-form').addEventListener('submit', sendRoom);
    qs('tidy').addEventListener('click', tidyChat);

    // 입력창 높이 자동
    ['office-input', 'room-input'].forEach(function (id) {
      var area = qs(id);
      area.addEventListener('input', function () {
        area.style.height = 'auto';
        area.style.height = Math.min(area.scrollHeight, 120) + 'px';
      });
    });

    // Enter 전송(Shift+Enter 줄바꿈) — 모바일은 그대로 두기
    ['room-input', 'office-input'].forEach(function (id) {
      var area = qs(id);
      area.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          area.form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
        }
      });
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible' || !state.ready) return;
      if (state.tab === 'office') refreshOffice();
      else refreshRoom({ scroll: false });
    });
  }

  function boot() {
    bind();
    state.tab = readJSON(TAB_KEY, 'office') === 'room' ? 'room' : 'office';
    state.office.ids = readJSON(OFFICE_IDS_KEY, []) || [];
    state.room.ids = readJSON(ROOM_IDS_KEY, []) || [];
    var savedTurns = Number(readJSON(TURNS_KEY, 4));
    state.room.turns = TURN_CHOICES.indexOf(savedTurns) !== -1 ? savedTurns : 4;
    setTarget(readJSON(TARGET_KEY, 'muse'));
    setRoomTarget(readJSON(ROOM_TARGET_KEY, 'muse'));
    setParty(readJSON(PARTY_KEY, 'duo'));
    setMode(readJSON(MODE_KEY, 'single'));
    setTurns(state.room.turns);

    if (DEMO) { enterDemo(); return; }

    switchTab(state.tab);
    initGoogle();

    var session = readJSON(SESSION_KEY, null);
    if (session && session.token && session.exp && Date.now() < session.exp) {
      state.session = session;
      enterApp();
    } else {
      if (session) removeKey(SESSION_KEY);
      qs('login-view').hidden = false;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
