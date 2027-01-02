// Crew Pocket Content Script - Mobile Keyboard-Optimized In-Page Messenger
(function() {
  if (window.__CREW_POCKET_INJECTED) return;
  window.__CREW_POCKET_INJECTED = true;
  let pendingClientMessageId = null;
  let deliveryConfirmed = false;
  let directMessageStatus = null;

  console.log('[Crew Pocket Bridge] Injected on:', location.href);

  function notifyBackground(type, payload, onResponse) {
    const message = {
      source: 'CREW_POCKET_CONTENT',
      type: type,
      url: location.href,
      timestamp: Date.now(),
      payload: payload
    };
    try {
      if (typeof onResponse === 'function') {
        chrome.runtime.sendMessage(message, (response) => {
          const error = chrome.runtime.lastError;
          onResponse(error ? { status: 'ERROR', error: error.message } : response);
        });
      } else {
        chrome.runtime.sendMessage(message);
      }
    } catch (err) {
      if (typeof onResponse === 'function') onResponse({ status: 'ERROR', error: err.message });
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const message = event.data;
    if (message?.source !== 'CREW_POCKET_API_RESPONSE_CAPTURE' || message.type !== 'RESULT' || !message.payload?.captureId) return;
    try {
      chrome.runtime.sendMessage({
        source: 'CREW_POCKET_CONTENT',
        type: 'API_RESPONSE_CAPTURED',
        timestamp: Date.now(),
        payload: message.payload
      }, () => { void chrome.runtime.lastError; });
    } catch (_) {}
  });

  // Keepalive heartbeat to keep background service worker connected
  setInterval(() => {
    notifyBackground('HEARTBEAT', {});
  }, 5000);

  // 1. Hook Console Logs
  const origError = console.error;
  const origWarn = console.warn;
  const origLog = console.log;
  let lastErrorMsg = null;

  console.error = function(...args) {
    lastErrorMsg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    notifyBackground('CONSOLE_LOG', { level: 'error', message: lastErrorMsg });
    origError.apply(console, args);
  };
  console.warn = function(...args) {
    notifyBackground('CONSOLE_LOG', { level: 'warn', message: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ') });
    origWarn.apply(console, args);
  };
  console.log = function(...args) {
    notifyBackground('CONSOLE_LOG', { level: 'info', message: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ') });
    origLog.apply(console, args);
  };

  // 2. SEO & DOM Extractor
  function extractFullPageData() {
    try {
      const getMeta = (nameOrProp) => {
        const el = document.querySelector(`meta[name="${nameOrProp}" i], meta[property="${nameOrProp}" i]`);
        return el ? el.getAttribute('content') : null;
      };

      const slideNodes = document.querySelectorAll('.swiper-slide, [class*="slide" i], [class*="banner" i], [class*="carousel" i], a[href*="activity"]');
      const slides = Array.from(slideNodes)
        .map(s => (s.innerText || '').trim().replace(/\s+/g, ' '))
        .filter(text => text.length > 5 && text.length < 200)
        .slice(0, 8);

      const optionNodes = document.querySelectorAll('button, a[role="button"], input[type="button"], nav a, header a');
      const options = Array.from(optionNodes).map(b => ({
        text: (b.innerText || b.value || b.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40)
      })).filter(b => b.text.length > 0);

      const seen = new Set();
      const uniqueOptions = options.filter(o => !seen.has(o.text) && seen.add(o.text));

      return {
        url: location.href,
        seo: {
          title: document.title || '無標題',
          description: getMeta('description') || getMeta('twitter:description') || '（未設定 Meta Description）',
          ogTitle: getMeta('og:title') || document.title,
          ogDesc: getMeta('og:description') || ''
        },
        slides: Array.from(new Set(slides)),
        options: uniqueOptions
      };
    } catch (err) {
      return { error: err.message, url: location.href };
    }
  }

  // 3. Inject In-Page Floating AI Messenger (Top-Aligned Modal to Avoid Keyboard Obstruction)
  function injectFloatingChat() {
    if (document.getElementById('crew-pocket-widget-root')) return;

    const host = document.createElement('div');
    host.id = 'crew-pocket-widget-root';
    host.style.cssText = 'position:fixed;z-index:2147483647;font-family:sans-serif;touch-action:none;user-select:none;';
    
    // Load saved position or default to bottom-right
    let savedPos = null;
    try {
      savedPos = JSON.parse(localStorage.getItem('crew_pocket_bubble_pos'));
    } catch(e) {}

    if (savedPos && typeof savedPos.left === 'number' && typeof savedPos.top === 'number') {
      const maxL = Math.max(8, window.innerWidth - 65);
      const maxT = Math.max(8, window.innerHeight - 65);
      const left = Math.min(Math.max(8, savedPos.left), maxL);
      const top = Math.min(Math.max(8, savedPos.top), maxT);
      host.style.left = left + 'px';
      host.style.top = top + 'px';
    } else {
      host.style.bottom = '24px';
      host.style.right = '20px';
    }

    document.documentElement.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        .bubble-btn {
          width: 52px;
          height: 52px;
          border-radius: 26px;
          background: linear-gradient(135deg, #1e1b4b, #0f172a);
          border: 2px solid #6366f1;
          box-shadow: 0 4px 18px rgba(99, 102, 241, 0.55), 0 0 12px rgba(56, 189, 248, 0.4);
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: grab;
          user-select: none;
          transition: transform 0.15s, box-shadow 0.15s;
          padding: 6px;
        }
        .bubble-btn:active { cursor: grabbing; transform: scale(0.92); }
        .bubble-logo {
          width: 34px;
          height: 34px;
          pointer-events: none;
          filter: drop-shadow(0 2px 4px rgba(0,0,0,0.5));
        }
        
        /* Modal Overlay - Top-Aligned to never be blocked by mobile keyboard */
        .modal-overlay {
          display: none;
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.7);
          backdrop-filter: blur(3px);
          z-index: 2147483647;
          align-items: flex-start;
          justify-content: center;
          padding: 16px;
          overflow-y: auto;
        }
        .modal-overlay.open { display: flex; }
        
        .chat-box {
          width: 100%;
          max-width: 350px;
          background: #090d16;
          border: 1.5px solid #6366f1;
          border-radius: 18px;
          padding: 14px;
          box-shadow: 0 15px 35px rgba(0, 0, 0, 0.9);
          color: #e2e8f0;
          font-size: 12px;
          margin-top: 12px;
        }
        .box-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 1px solid #1e293b;
          padding-bottom: 8px;
          margin-bottom: 10px;
          font-weight: bold;
          color: #818cf8;
          font-size: 13px;
          gap: 6px;
        }
        .header-left {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .close-btn {
          cursor: pointer;
          color: #94a3b8;
          font-size: 16px;
          padding: 2px 6px;
          border-radius: 6px;
          background: #1e293b;
        }
        .input-area {
          width: 100%;
          min-height: 70px;
          background: #020617;
          border: 1.5px solid #1e293b;
          border-radius: 10px;
          color: #f8fafc;
          padding: 10px;
          font-size: 13px;
          resize: none;
          margin-bottom: 10px;
          outline: none;
          line-height: 1.4;
        }
        .input-area:focus { border-color: #6366f1; }
        .send-btn {
          width: 100%;
          min-height: 42px;
          background: linear-gradient(135deg, #4f46e5, #0284c7);
          border: none;
          border-radius: 10px;
          color: white;
          font-weight: bold;
          cursor: pointer;
          font-size: 13px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
        }
        .send-btn:active { transform: scale(0.97); }
        .send-btn:disabled { opacity: 0.65; cursor: wait; }
        .status-tag {
          font-size: 11px;
          color: #34d399;
          margin-top: 8px;
          text-align: center;
          font-weight: 500;
        }
      </style>

      <div id="modalOverlay" class="modal-overlay">
        <div class="chat-box">
          <div class="box-header">
            <div class="header-left">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="18" height="18">
                <defs>
                  <linearGradient id="glow_hdr" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stop-color="#818cf8"/>
                    <stop offset="100%" stop-color="#38bdf8"/>
                  </linearGradient>
                </defs>
                <circle cx="256" cy="256" r="185" fill="none" stroke="url(#glow_hdr)" stroke-width="24" opacity="0.6"/>
                <path d="M256 120 L360 340 L256 300 L152 340 Z" fill="url(#glow_hdr)"/>
                <circle cx="256" cy="200" r="28" fill="#ffffff"/>
              </svg>
              <span>Crew Pocket 網頁傳訊</span>
            </div>
            <span id="closeBtn" class="close-btn">✕</span>
          </div>
          <textarea id="msgInput" class="input-area" placeholder="輸入你想傳給 Crew Pocket AI 的問題或指令..."></textarea>
          <button id="sendMsgBtn" class="send-btn">
            <span>🚀 傳送給 Crew Pocket AI</span>
          </button>
          <div id="sendStatus" class="status-tag"></div>
        </div>
      </div>

      <div id="bubbleBtn" class="bubble-btn" title="Crew Pocket AI (可拖曳移動位置)">
        <svg class="bubble-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
          <defs>
            <linearGradient id="glow_b" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#818cf8"/>
              <stop offset="100%" stop-color="#38bdf8"/>
            </linearGradient>
          </defs>
          <circle cx="256" cy="256" r="185" fill="none" stroke="url(#glow_b)" stroke-width="24" opacity="0.6"/>
          <path d="M256 120 L360 340 L256 300 L152 340 Z" fill="url(#glow_b)"/>
          <circle cx="256" cy="200" r="28" fill="#ffffff"/>
        </svg>
      </div>
    `;

    const bubbleBtn = shadow.getElementById('bubbleBtn');
    const modalOverlay = shadow.getElementById('modalOverlay');
    const closeBtn = shadow.getElementById('closeBtn');
    const sendBtn = shadow.getElementById('sendMsgBtn');
    const input = shadow.getElementById('msgInput');
    const status = shadow.getElementById('sendStatus');
    directMessageStatus = status;

    // 🖐️ Smooth Mobile Touch & Desktop Mouse Dragging
    let isDragging = false;
    let dragMoved = false;
    let startX = 0, startY = 0;
    let initialLeft = 0, initialTop = 0;

    function handleDragStart(e) {
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      startX = clientX;
      startY = clientY;

      const rect = host.getBoundingClientRect();
      initialLeft = rect.left;
      initialTop = rect.top;

      dragMoved = false;
      isDragging = true;
    }

    function handleDragMove(e) {
      if (!isDragging) return;
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      const dx = clientX - startX;
      const dy = clientY - startY;

      if (Math.hypot(dx, dy) > 6) {
        dragMoved = true;
        if (e.cancelable) e.preventDefault();

        let newL = initialLeft + dx;
        let newT = initialTop + dy;

        const maxL = window.innerWidth - 58;
        const maxT = window.innerHeight - 58;
        newL = Math.max(8, Math.min(newL, maxL));
        newT = Math.max(8, Math.min(newT, maxT));

        host.style.left = newL + 'px';
        host.style.top = newT + 'px';
        host.style.bottom = 'auto';
        host.style.right = 'auto';
      }
    }

    function handleDragEnd() {
      if (!isDragging) return;
      isDragging = false;
      if (dragMoved) {
        const rect = host.getBoundingClientRect();
        try {
          localStorage.setItem('crew_pocket_bubble_pos', JSON.stringify({ left: rect.left, top: rect.top }));
        } catch(e) {}
      }
    }

    bubbleBtn.addEventListener('touchstart', handleDragStart, { passive: true });
    window.addEventListener('touchmove', handleDragMove, { passive: false });
    window.addEventListener('touchend', handleDragEnd, { passive: true });

    bubbleBtn.addEventListener('mousedown', handleDragStart);
    window.addEventListener('mousemove', handleDragMove);
    window.addEventListener('mouseup', handleDragEnd);

    // Open chat modal only when tapped (not dragged)
    bubbleBtn.addEventListener('click', (e) => {
      if (dragMoved) {
        dragMoved = false;
        return;
      }
      modalOverlay.classList.add('open');
      setTimeout(() => input.focus(), 100);
    });

    closeBtn.addEventListener('click', () => {
      modalOverlay.classList.remove('open');
    });

    modalOverlay.addEventListener('click', (e) => {
      if (e.target === modalOverlay) modalOverlay.classList.remove('open');
    });

    sendBtn.addEventListener('click', () => {
      const text = input.value.trim();
      if (!text || sendBtn.disabled) return;

      const clientMessageId = window.crypto?.randomUUID
        ? window.crypto.randomUUID()
        : `crew_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
      pendingClientMessageId = clientMessageId;
      deliveryConfirmed = false;
      sendBtn.disabled = true;

      status.textContent = '正在保存到 extension 傳送佇列...';
      
      notifyBackground('USER_DIRECT_MESSAGE', {
        clientMessageId,
        text: text,
        url: location.href,
        title: document.title,
        lastError: lastErrorMsg,
        timestamp: Date.now()
      }, (response) => {
        if (pendingClientMessageId !== clientMessageId) return;
        sendBtn.disabled = false;
        if (response?.status !== 'QUEUED') {
          status.textContent = `❌ 訊息未排入佇列：${response?.error || 'extension 無回應，請重試'}`;
          return;
        }
        input.value = '';
        if (!deliveryConfirmed) status.textContent = '📬 已存入本機待送佇列，等待 Crew Pocket 確認收件…';
      });
    });
  }

  // 4. Command Dispatcher
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'USER_DIRECT_MESSAGE_STATUS') {
      if (request.clientMessageId === pendingClientMessageId) {
        if (request.status === 'DELIVERED') {
          deliveryConfirmed = true;
          if (directMessageStatus) {
            const roleName = String(request.roleName || '').trim();
            directMessageStatus.textContent = request.dispatchStatus === 'waiting-for-pocket'
              ? '📬 已送到 Pocket，等待 Pocket 接手'
              : `✅ 已排入 Pocket 工作佇列${roleName ? `（${roleName}）` : ''}，可留在瀏覽器`;
          }
        } else if (request.status === 'FAILED') {
          if (directMessageStatus) directMessageStatus.textContent = `❌ Crew Pocket 未能接收：${request.error || '請重試'}`;
        }
      }
      return false;
    }
    if (request.action === 'PING') {
      sendResponse({ status: 'OK', url: location.href, title: document.title });
      return true;
    }
    if (request.action === 'GET_PAGE_DATA' || request.action === 'GET_SEO_DATA' || request.action === 'GET_DOM_SUMMARY') {
      sendResponse({ status: 'SUCCESS', data: extractFullPageData() });
      return true;
    }
    if (request.action === 'HIGHLIGHT_ALL') {
      const elements = document.querySelectorAll('button, a, input, [role="button"]');
      elements.forEach(el => {
        el.style.outline = '2px solid #06b6d4';
        el.style.boxShadow = '0 0 10px rgba(6, 182, 212, 0.8)';
      });
      setTimeout(() => { elements.forEach(el => { el.style.outline = ''; el.style.boxShadow = ''; }); }, 4000);
      sendResponse({ status: 'SUCCESS', count: elements.length });
      return true;
    }

    // 🎯 1. Click Element (by CSS Selector or Text)
    if (request.action === 'CLICK') {
      let target = null;
      if (request.selector) {
        target = document.querySelector(request.selector);
      } else if (request.text) {
        const candidates = Array.from(document.querySelectorAll('button, a, input, [role="button"], span, div'));
        target = candidates.find(el => el.innerText && el.innerText.trim() === request.text.trim());
      }

      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.style.outline = '3px solid #38bdf8';
        target.style.boxShadow = '0 0 15px rgba(56, 189, 248, 0.9)';
        setTimeout(() => { target.style.outline = ''; target.style.boxShadow = ''; }, 1500);
        target.click();
        sendResponse({ status: 'SUCCESS', message: `已成功點擊: ${request.selector || request.text}` });
      } else {
        sendResponse({ status: 'ERROR', message: `未找到指定元素: ${request.selector || request.text}` });
      }
      return true;
    }

    // 🗑️ 2. Remove Element / Block from Page
    if (request.action === 'REMOVE') {
      const elements = document.querySelectorAll(request.selector);
      if (elements.length > 0) {
        elements.forEach(el => el.remove());
        sendResponse({ status: 'SUCCESS', count: elements.length, message: `已成功從頁面移除 ${elements.length} 個元素: ${request.selector}` });
      } else {
        sendResponse({ status: 'ERROR', message: `未找到欲移除的元素: ${request.selector}` });
      }
      return true;
    }

    // 👁️ 3. Hide Element
    if (request.action === 'HIDE') {
      const elements = document.querySelectorAll(request.selector);
      if (elements.length > 0) {
        elements.forEach(el => el.style.display = 'none');
        sendResponse({ status: 'SUCCESS', count: elements.length, message: `已成功隱藏 ${elements.length} 個元素: ${request.selector}` });
      } else {
        sendResponse({ status: 'ERROR', message: `未找到指定元素: ${request.selector}` });
      }
      return true;
    }

    // ⌨️ 4. Type Text into Input
    if (request.action === 'TYPE') {
      const input = document.querySelector(request.selector || 'input, textarea');
      const text = String(request.text || '').slice(0, 2000);
      if (input instanceof HTMLInputElement && input.type === 'password') {
        sendResponse({ status: 'ERROR', message: '為保護帳號資料，Agent 不可輸入密碼欄位' });
      } else if (input && !input.disabled && !input.readOnly && (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement || input.isContentEditable)) {
        input.focus();
        if (input.isContentEditable) {
          input.textContent = text;
        } else {
          const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, text);
        }
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        sendResponse({ status: 'SUCCESS', message: `已在指定欄位輸入 ${text.length} 個字元` });
      } else {
        sendResponse({ status: 'ERROR', message: `未找到可編輯欄位或欄位不可編輯: ${request.selector}` });
      }
      return true;
    }

    // 📜 5. Scroll Page
    if (request.action === 'SCROLL') {
      const y = request.y !== undefined ? request.y : (request.direction === 'bottom' ? document.body.scrollHeight : 0);
      window.scrollTo({ top: y, behavior: 'smooth' });
      sendResponse({ status: 'SUCCESS', message: `已滾動頁面至: ${y}` });
      return true;
    }

    // ⚡ 6. Execute Custom JavaScript on Page
    if (request.action === 'EVAL') {
      const code = typeof request.code === 'string' ? request.code : '';
      if (!code.trim() || code.length > 8 * 1024) {
        sendResponse({ status: 'ERROR', message: '除錯程式碼需為 1–8192 字元' });
        return false;
      }
      const redactText = (text) => String(text || '')
        .replace(/\bBearer\s+[^\s,"}]+/gi, 'Bearer [REDACTED]')
        .replace(/((?:access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|client[_-]?secret|app[_-]?secret|password|authorization|cookie|session)\s*[:=]\s*["']?)[^\s,"'&;}]+/gi, '$1[REDACTED]')
        .replace(/([?&](?:access_token|refresh_token|token|api[_-]?key|client_secret|app_secret|signature)=)[^&#\s"<>]+/gi, '$1[REDACTED]');
      const formatResult = (value) => {
        if (typeof value === 'string') return redactText(value).slice(0, 32 * 1024);
        if (value === undefined) return 'undefined';
        const seen = new WeakSet();
        try {
          const serialized = JSON.stringify(value, (key, item) => {
            if (/token|secret|password|authorization|cookie|csrf|api[_-]?key|signature|private[_-]?key|session|email|phone|mobile|user[_-]?id|account[_-]?id/i.test(key)) return '[REDACTED]';
            if (typeof item === 'bigint') return `${item}n`;
            if (typeof item === 'function') return `[Function${item.name ? `: ${item.name}` : ''}]`;
            if (typeof item === 'string' && item.length > 8000) return `${item.slice(0, 8000)}…[truncated]`;
            if (item && typeof item === 'object') {
              if (item instanceof Element) return { type: 'Element', tagName: item.tagName, id: item.id || '', className: String(item.className || '').slice(0, 160), text: String(item.innerText || '').slice(0, 500) };
              if (item instanceof Error) return { name: item.name, message: item.message, stack: String(item.stack || '').slice(0, 4000) };
              if (seen.has(item)) return '[Circular]';
              seen.add(item);
              if (Array.isArray(item) && item.length > 100) return [...item.slice(0, 100), `[${item.length - 100} more items]`];
              if (!Array.isArray(item) && Object.keys(item).length > 100) {
                const limited = Object.fromEntries(Object.entries(item).slice(0, 100));
                limited.__truncatedKeys = Object.keys(item).length - 100;
                return limited;
              }
            }
            return item;
          });
          return redactText(serialized === undefined ? value : serialized).slice(0, 32 * 1024);
        } catch (_) {
          return redactText(value).slice(0, 32 * 1024);
        }
      };
      try {
        let timeoutId;
        Promise.race([
          Promise.resolve().then(() => eval(code)),
          new Promise((_, reject) => {
            timeoutId = setTimeout(() => reject(new Error('頁面 JS 執行超過 5 秒')), 5000);
          })
        ]).then((result) => {
          sendResponse({ status: 'SUCCESS', result: formatResult(result), executionWorld: 'ISOLATED' });
        }).catch((err) => {
          sendResponse({ status: 'ERROR', message: String(err?.message || err).slice(0, 2000), stack: String(err?.stack || '').slice(0, 4000), executionWorld: 'ISOLATED' });
        }).finally(() => clearTimeout(timeoutId));
      } catch (err) {
        sendResponse({ status: 'ERROR', message: String(err?.message || err).slice(0, 2000), stack: String(err?.stack || '').slice(0, 4000), executionWorld: 'ISOLATED' });
      }
      return true;
    }

    return false;
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectFloatingChat);
  } else {
    injectFloatingChat();
  }

  setTimeout(() => { notifyBackground('PAGE_SNAPSHOT', extractFullPageData()); }, 1200);
})();
