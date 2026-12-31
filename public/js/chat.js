// Antigravity Web UI - Chat Messaging, SSE Streaming, and History Management

// Inline reply controls can only draft into the Role/conversation that produced them.
window.crewInteractiveContextMatches = function (context = {}) {
  if (context.roleId && context.roleId !== window.getCurrentRoleId?.()) return false;
  if (context.provider && context.provider !== currentProvider) return false;
  if (context.conversationId && context.conversationId !== currentConversationId) return false;
  return true;
};

// Configure marked.js to render all Markdown links with target="_blank" and rel="noopener noreferrer"
if (typeof marked !== 'undefined' && marked.use) {
  marked.use({
    renderer: {
      link(arg1, arg2, arg3) {
        let href, title, text;
        if (typeof arg1 === 'object' && arg1 !== null) {
          href = arg1.href || '';
          title = arg1.title || '';
          text = arg1.text || '';
        } else {
          href = arg1 || '';
          title = arg2 || '';
          text = arg3 || '';
        }
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
        return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"${titleAttr} class="text-indigo-400 hover:text-indigo-300 underline underline-offset-2 transition">${text}</a>`;
      }
    }
  });
}

// 🛡️ Auto-Wrap Unfenced HTML/SVG into standalone ```html code blocks
function autoFenceHtmlDocuments(text) {
  if (!text) return '';

  // 1. Temporarily replace all existing properly fenced code blocks
  const existingFences = [];
  let masked = text.replace(/```[\s\S]*?```/g, (match) => {
    existingFences.push(match);
    return `___EXISTING_FENCE_${existingFences.length - 1}___`;
  });

  // 2. Wrap standalone unfenced <!DOCTYPE ...> ... </html> or <html ... </html>
  masked = masked.replace(/(<!DOCTYPE\b[\s\S]*?(?:<\/html>|$)|<html\b[^>]*>[\s\S]*?(?:<\/html>|$))/gi, (match) => {
    const trimmed = match.trim();
    if (!trimmed) return match;
    return `\n\`\`\`html\n${trimmed}\n\`\`\`\n`;
  });

  // 3. Wrap standalone unfenced <svg ... </svg>
  masked = masked.replace(/(<svg\b[^>]*>[\s\S]*?(?:<\/svg>|$))/gi, (match) => {
    const trimmed = match.trim();
    if (!trimmed) return match;
    return `\n\`\`\`svg\n${trimmed}\n\`\`\`\n`;
  });

  // 4. Restore existing fenced code blocks
  masked = masked.replace(/___EXISTING_FENCE_(\d+)___/g, (match, index) => {
    return existingFences[index];
  });

  return masked;
}

// Transform local image paths into proxy URL and sanitize with DOMPurify
function formatMessageContent(content) {
  if (!content) return '';
  
  let formatted = content;

  // 🛡️ Auto-detect and separate unfenced HTML / SVG into their own ```html blocks
  formatted = autoFenceHtmlDocuments(formatted);

  // 🛡️ Streaming Markdown Guard: Auto-close open code blocks if odd number of triple backticks
  const tripleBackticks = formatted.match(/```/g);
  if (tripleBackticks && tripleBackticks.length % 2 !== 0) {
    formatted += '\n```';
  }

  const codeBlocks = [];
  let currentContent = formatted.replace(/```[\s\S]*?```/g, (match) => {
    codeBlocks.push(match);
    return `__CODE_BLOCK_${codeBlocks.length - 1}__`;
  });
  
  currentContent = currentContent.replace(/((\/data\/data\/|\/storage\/|\/sdcard\/)[^\s\)\"\'\<\>]+\.(png|jpg|jpeg|webp|svg|gif))/gi, (match) => {
    return `/api/image?path=${encodeURIComponent(match)}`;
  });
  
  formatted = currentContent.replace(/__CODE_BLOCK_(\d+)__/g, (match, index) => {
    return codeBlocks[index];
  });

  const rawHtml = typeof marked !== 'undefined' && typeof marked.parse === 'function' ? marked.parse(formatted) : formatted;
  if (typeof DOMPurify !== 'undefined') {
    return DOMPurify.sanitize(rawHtml, {
      ADD_ATTR: ['target', 'rel', 'class', 'style', 'data-enhanced', 'data-cmd', 'data-desc', 'data-fill'],
      ADD_TAGS: ['iframe', 'canvas', 'details', 'summary', 'svg', 'path', 'g', 'rect', 'circle', 'line'],
      USE_PROFILES: { html: true, svg: true }
    });
  }
  return rawHtml;
}

function imageProxyUrl(imagePath, thumbnail = false) {
  const url = new URL('/api/image', window.location.origin);
  url.searchParams.set('path', imagePath);
  if (thumbnail) url.searchParams.set('thumbnail', '1');
  return `${url.pathname}${url.search}`;
}

function prepareDeferredImages(root) {
  if (!root) return;
  root.querySelectorAll('img').forEach(img => {
    img.loading = 'lazy';
    img.decoding = 'async';
    img.fetchPriority = 'low';

    const fullSrc = img.dataset.fullSrc || img.getAttribute('src') || '';
    if (!img.dataset.fullSrc && fullSrc) {
      try {
        const sourceUrl = new URL(fullSrc, window.location.origin);
        if (sourceUrl.pathname === '/api/image' && sourceUrl.searchParams.get('path')) {
          sourceUrl.searchParams.set('thumbnail', '1');
          img.dataset.fullSrc = fullSrc;
          img.src = `${sourceUrl.pathname}${sourceUrl.search}`;
        }
      } catch (err) {
        // External or malformed image URLs retain their original source.
      }
    }

    if (img.dataset.lightboxBound) return;
    img.dataset.lightboxBound = 'true';
    img.addEventListener('click', () => showLightbox(img.dataset.fullSrc || img.currentSrc || img.src));
  });
}

// Helper: format tool info with rich metadata, category badges & icons
function getToolDetails(tool) {
  const name = tool.name || tool.tool_name || 'action';
  const normalizedName = String(name).toLowerCase();
  const args = tool.args || (tool.tool_info && tool.tool_info.parameters) || {};
  let icon = '⚙️';
  let label = '系統動作';
  let badgeColor = 'bg-slate-800 text-slate-300 border-slate-700';
  let desc = name;

  if (name === 'run_command' || /commandexecution|exec_command|shell_command|shellcommand/.test(normalizedName)) {
    icon = '💻';
    label = '終端指令';
    badgeColor = 'bg-amber-950/40 text-amber-300 border-amber-800/60';
    const rawCommand = args.CommandLine || args.command || args.cmd || '';
    const cmd = Array.isArray(rawCommand) ? rawCommand.join(' ') : String(rawCommand || '');
    desc = cmd ? `$ ${compactCommandText(cmd, 54)}` : '執行終端命令';
  } else if (name === 'view_file' || /read_file|readfile|file_read|imageview/.test(normalizedName)) {
    icon = '📄';
    label = '檢視檔案';
    badgeColor = 'bg-blue-950/40 text-blue-300 border-blue-800/60';
    const p = (args.AbsolutePath || '').split('/').pop();
    desc = p ? `讀取 ${p}` : '檢視檔案內容';
  } else if (name === 'replace_file_content' || /filechange|apply_patch|applypatch|edit_file|editfile/.test(normalizedName)) {
    icon = '📝';
    label = '編輯修改';
    badgeColor = 'bg-emerald-950/40 text-emerald-300 border-emerald-800/60';
    const change = Array.isArray(args.changes) ? args.changes[0] : null;
    const changePath = change && typeof change === 'object'
      ? (change.path || change.file || change.file_path || change.target)
      : '';
    const p = String(args.TargetFile || args.path || args.file || changePath || '').split('/').pop();
    desc = p ? `修改 ${p}` : '修改檔案';
  } else if (name === 'write_to_file') {
    icon = '💾';
    label = '寫入建立';
    badgeColor = 'bg-emerald-950/40 text-emerald-300 border-emerald-800/60';
    const p = (args.TargetFile || '').split('/').pop();
    desc = p ? `建立 ${p}` : '寫入檔案';
  } else if (name === 'grep_search') {
    icon = '🔍';
    label = '代碼搜尋';
    badgeColor = 'bg-purple-950/40 text-purple-300 border-purple-800/60';
    desc = args.Query ? `搜尋 "${args.Query}"` : '搜尋代碼庫';
  } else if (name === 'find_by_name') {
    icon = '📁';
    label = '搜尋檔案';
    badgeColor = 'bg-purple-950/40 text-purple-300 border-purple-800/60';
    desc = args.Pattern ? `查找 "${args.Pattern}"` : '依名稱查找檔案';
  } else if (name === 'search_web' || /websearch|web_search/.test(normalizedName)) {
    icon = '🌐';
    label = '網路檢索';
    badgeColor = 'bg-sky-950/40 text-sky-300 border-sky-800/60';
    desc = args.query ? `搜尋 "${args.query}"` : '搜尋網路公開資料';
  } else if (name === 'generate_image') {
    icon = '🎨';
    label = '生成圖片';
    badgeColor = 'bg-pink-950/40 text-pink-300 border-pink-800/60';
    desc = args.Prompt ? `繪製 "${args.Prompt.slice(0, 30)}..."` : 'AI 圖片生成';
  } else if (name === 'list_dir') {
    icon = '📂';
    label = '目錄清單';
    badgeColor = 'bg-slate-800/60 text-slate-300 border-slate-700/60';
    desc = '列出檔案目錄';
  } else if (name === 'invoke_subagent') {
    icon = '🤖';
    label = '調度代理';
    badgeColor = 'bg-indigo-950/40 text-indigo-300 border-indigo-800/60';
    desc = '調派子代理協同工作';
  }

  const durationStr = (tool.duration_seconds && Number(tool.duration_seconds) > 0)
    ? `${Number(tool.duration_seconds).toFixed(1)}s`
    : '';
  return { icon, label, badgeColor, desc, durationStr };
}


function compactProgressText(value, maxLength = 64) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function compactCommandText(value, maxLength = 64) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > maxLength ? `…${text.slice(-(maxLength - 1))}` : text;
}

function firstToolPath(args) {
  if (!args || typeof args !== 'object') return '';
  const direct = args.TargetFile || args.AbsolutePath || args.path || args.file_path || args.file || args.target;
  if (direct) return String(direct).split('/').pop();

  const changes = args.changes;
  if (Array.isArray(changes) && changes.length > 0) {
    const first = changes[0];
    if (typeof first === 'string') return first.split('/').pop();
    if (first && typeof first === 'object') {
      const path = first.path || first.file || first.file_path || first.target;
      if (path) return String(path).split('/').pop();
    }
  } else if (changes && typeof changes === 'object') {
    const firstKey = Object.keys(changes)[0];
    if (firstKey) return firstKey.split('/').pop();
  }
  return '';
}

function getPassiveToolProgress(tool) {
  const name = String(tool?.name || tool?.tool_name || 'action');
  const normalizedName = name.toLowerCase();
  const args = getToolGroupingArgs(tool || {});
  const path = firstToolPath(args);
  const query = compactProgressText(args.Query || args.query || args.Pattern || args.pattern || '', 46);
  const rawCommand = args.CommandLine || args.command || args.cmd || '';
  const command = compactCommandText(Array.isArray(rawCommand) ? rawCommand.join(' ') : rawCommand, 54);

  if (/run_command|commandexecution|exec_command|shell_command|shellcommand/.test(normalizedName)) {
    return { icon: '💻', text: command ? `執行指令 · ${command}` : '執行終端指令' };
  }
  if (/view_file|read_file|readfile|file_read|imageview/.test(normalizedName)) {
    return { icon: '📄', text: path ? `讀取檔案 · ${path}` : '讀取檔案內容' };
  }
  if (/replace_file_content|filechange|apply_patch|applypatch|edit_file|editfile/.test(normalizedName)) {
    return { icon: '📝', text: path ? `修改檔案 · ${path}` : '修改檔案內容' };
  }
  if (/write_to_file|writefile|create_file|createfile/.test(normalizedName)) {
    return { icon: '💾', text: path ? `寫入檔案 · ${path}` : '寫入檔案' };
  }
  if (/grep_search|code_search|codesearch|find_by_name|search_files|searchfiles/.test(normalizedName)) {
    return { icon: '🔍', text: query ? `搜尋程式碼 · ${query}` : '搜尋相關程式碼' };
  }
  if (/search_web|websearch|web_search/.test(normalizedName)) {
    return { icon: '🌐', text: query ? `搜尋網路 · ${query}` : '搜尋網路資料' };
  }
  if (/list_dir|listdir|directory/.test(normalizedName)) {
    return { icon: '📂', text: path ? `查看目錄 · ${path}` : '查看檔案目錄' };
  }
  if (/subagent|collabagent|agenttool/.test(normalizedName)) {
    return { icon: '🤖', text: '執行子代理工作' };
  }
  if (/mcp|dynamictool/.test(normalizedName)) {
    return { icon: '🔌', text: `執行外部工具 · ${compactProgressText(name, 42)}` };
  }

  const details = getToolDetails(tool || {});
  return {
    icon: details.icon || '⚙️',
    text: compactProgressText(details.desc || details.label || name, 64) || '執行系統操作'
  };
}

function toolProgressState(tool) {
  const state = getToolState(tool);
  if (['failed', 'error', 'cancelled', 'canceled', 'interrupted'].includes(state)) return 'failed';
  const info = tool?.tool_info || tool?.info || {};
  if (info.error || (Number.isInteger(info.exitCode) && info.exitCode !== 0)) return 'failed';
  if (isTerminalToolState(state)) return 'done';
  return 'running';
}

function getLiveExecutionStatus(tools, phase, now, lastEventAt, reportedTool = null) {
  const running = tools.filter(tool => toolProgressState(tool) === 'running');
  const active = running[running.length - 1];
  const detail = active ? getPassiveToolProgress(active).text : '';
  const quietSeconds = Math.max(0, Math.floor((now - lastEventAt) / 1000));
  if (quietSeconds >= 8) {
    return {
      stage: active ? '工具執行中' : 'AI 仍在處理',
      text: active ? `${detail} · ${quietSeconds} 秒沒有新進度` : `目前沒有新進度 · ${quietSeconds} 秒`,
      waiting: true
    };
  }
  if (active) return { stage: '工具執行', text: `${detail}${running.length > 1 ? ` · ${running.length} 項進行中` : ''}`, waiting: false };
  if (phase === 'writing') return { stage: '回覆輸出', text: '正在輸出回覆內容', waiting: false };
  if (phase === 'analysis') return { stage: '分析中', text: '正在分析下一步', waiting: false };
  if (phase === 'tool' && tools.length) {
    const latest = reportedTool || tools[tools.length - 1];
    return { stage: '工具回報', text: `${toolProgressState(latest) === 'failed' ? '操作未完成' : '操作完成'} · ${getPassiveToolProgress(latest).text}`, waiting: false };
  }
  return { stage: '準備中', text: '等待 Provider 開始回覆', waiting: false };
}

function buildLiveProgressPeekHtml(tools, activity, now, lastEventAt, note = '') {
  const running = [...tools].reverse().find(tool => toolProgressState(tool) === 'running');
  const runningActivity = running && activity.get(getToolGroupKey(running));
  const idleSeconds = Math.max(0, Math.floor((now - lastEventAt) / 1000));
  const operationSeconds = runningActivity ? Math.max(0, Math.floor((now - runningActivity.startedAt) / 1000)) : 0;
  const wait = running && operationSeconds >= 3
    ? `目前操作已執行 ${operationSeconds} 秒${idleSeconds >= 8 ? ` · ${idleSeconds} 秒沒有新進度` : ''}`
    : idleSeconds >= 8 ? `AI 仍在處理 · ${idleSeconds} 秒沒有新進度` : '';
  const recent = tools.map(tool => ({ tool, activity: activity.get(getToolGroupKey(tool)) }))
    .filter(entry => entry.activity?.finishedAt !== undefined && toolProgressState(entry.tool) !== 'running')
    .sort((a, b) => a.activity.finishedAt - b.activity.finishedAt)
    .slice(-2);
  return `${running && note ? `<div class="live-current-note">AI 說明：${escapeHtml(note)}</div>` : ''}
    ${wait ? `<div class="live-progress-wait">${escapeHtml(wait)}</div>` : ''}
    ${recent.length ? `<div class="live-recent-label">最近工具回報</div><ul class="live-recent-progress" aria-label="最近進展">${recent.map(({ tool }) => {
      const done = toolProgressState(tool) === 'done';
      const label = getPassiveToolProgress(tool).text;
      return `<li class="${done ? 'is-done' : 'is-failed'}"><span aria-hidden="true">${done ? '✓' : '!'}</span><span>${done ? '操作完成' : '操作未完成'} · ${escapeHtml(label)}</span></li>`;
    }).join('')}</ul>` : ''}`;
}

// Progress UI is deliberately passive: it never sends prompts, requests, or extra
// tool calls. It only translates SSE events that the current turn already emits.

function formatToolSummary(tool) {
  const d = getToolDetails(tool);
  return `${d.icon} ${d.label}: ${d.desc}`;
}

function getToolGroupingArgs(tool) {
  return tool.args || (tool.tool_info && tool.tool_info.parameters) || {};
}

function serializeToolGroupingArgs(value) {
  if (typeof value === 'string') return value.slice(0, 1600);
  try { return JSON.stringify(value).slice(0, 1600); }
  catch (_) { return String(value).slice(0, 1600); }
}

function getToolGroupKey(tool, fallbackIndex = 0) {
  const explicit = tool.tool_group_id || tool.toolGroupId || tool.tool_id || tool.toolId || tool.id;
  if (explicit) return `tool:${explicit}`;

  const name = tool.name || tool.tool_name || 'action';
  const args = serializeToolGroupingArgs(getToolGroupingArgs(tool));
  if (!args || args === '{}' || args === 'null') return `anonymous:${name}:${fallbackIndex}`;
  return `fallback:${name}:${args}`;
}

function getToolState(tool) {
  return String(tool && tool.state || '').toLowerCase();
}

function isTerminalToolState(state) {
  return ['completed', 'complete', 'success', 'succeeded', 'failed', 'error', 'cancelled', 'canceled', 'interrupted'].includes(state);
}

function isPollingTool(tool) {
  const name = String(tool.name || tool.tool_name || '').toLowerCase();
  const args = serializeToolGroupingArgs(getToolGroupingArgs(tool)).toLowerCase();
  return /write_stdin|poll|yield_time_ms|session_id/.test(`${name} ${args}`);
}

function mergeToolEventIntoMap(toolMap, orderedTools, rawTool, fallbackIndex = orderedTools.length) {
  if (!rawTool || typeof rawTool !== 'object') return null;

  const key = getToolGroupKey(rawTool, fallbackIndex);
  let current = toolMap.get(key);
  if (!current) {
    current = {
      ...rawTool,
      tool_group_id: rawTool.tool_group_id || key,
      attempts: Math.max(1, Number(rawTool.attempts) || 1),
      poll_count: Math.max(0, Number(rawTool.poll_count) || 0)
    };
    toolMap.set(key, current);
    orderedTools.push(current);
    return current;
  }

  const previousState = getToolState(current);
  const incomingState = getToolState(rawTool);
  if (incomingState === 'running' && isTerminalToolState(previousState)) {
    if (isPollingTool(rawTool)) current.poll_count += 1;
    else current.attempts += 1;
  }

  const previousGroupId = current.tool_group_id;
  Object.assign(current, rawTool);
  current.tool_group_id = rawTool.tool_group_id || previousGroupId || key;
  current.attempts = Math.max(1, Number(current.attempts) || 1);
  current.poll_count = Math.max(0, Number(current.poll_count) || 0);
  return current;
}

function coalesceToolEvents(tools) {
  const toolMap = new Map();
  const orderedTools = [];
  (Array.isArray(tools) ? tools : []).forEach((tool, index) => {
    mergeToolEventIntoMap(toolMap, orderedTools, tool, index);
  });
  return orderedTools;
}

function buildToolItemsHtml(tools) {
  return tools.map((t) => {
    const d = getToolDetails(t);
    const attempts = Number(t.attempts) || 1;
    const polls = Number(t.poll_count) || 0;
    const eventMeta = [];
    if (attempts > 1) eventMeta.push(`執行 ×${attempts}`);
    if (polls > 0) eventMeta.push(`等待 ${polls} 次`);
    return `
      <div class="py-1.5 border-b border-slate-800/60 last:border-b-0 flex items-center justify-between gap-2 text-xs">
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-medium shrink-0 ${d.badgeColor}">
            ${d.icon} ${d.label}
          </span>
          <span class="text-slate-300 font-mono text-[11px] truncate">${escapeHtml(d.desc)}</span>
        </div>
        <span class="text-[10px] text-slate-500 font-mono shrink-0 flex items-center gap-1">
          ${eventMeta.length ? `<span>${escapeHtml(eventMeta.join(' · '))}</span>` : ''}
          ${d.durationStr ? `<span>${d.durationStr}</span>` : ''}
        </span>
      </div>
    `;
  }).join('');
}


function buildExecutionStepRowsHtml(tools, hasThinking = false) {
  const groupedTools = coalesceToolEvents(tools);
  const rows = [];

  groupedTools.forEach(tool => {
    const detail = getToolDetails(tool);
    const state = toolProgressState(tool);
    const icon = state === 'failed' ? '!' : state === 'done' ? '✓' : '•';
    const color = state === 'failed' ? 'text-rose-400' : state === 'done' ? 'text-emerald-400' : 'text-slate-500';
    const attempts = Math.max(1, Number(tool.attempts) || 1);
    const polls = Math.max(0, Number(tool.poll_count) || 0);
    const meta = [];
    if (attempts > 1) meta.push(`×${attempts}`);
    if (polls > 0) meta.push(`等待 ${polls}`);
    if (detail.durationStr) meta.push(detail.durationStr);
    rows.push(`
      <div class="execution-step-row">
        <span class="execution-step-state ${color}">${icon}</span>
        <span class="execution-step-icon">${escapeHtml(detail.icon || '⚙️')}</span>
        <span class="execution-step-text">${escapeHtml(detail.desc || detail.label || '執行操作')}</span>
        ${meta.length ? `<span class="execution-step-meta">${escapeHtml(meta.join(' · '))}</span>` : ''}
      </div>
    `);
  });

  return rows.join('');
}

function buildExecutionDetailsHtml(tools, thinking = '', { lazy = false } = {}) {
  const groupedTools = coalesceToolEvents(tools);
  const hasExecution = groupedTools.length > 0;
  if (!hasExecution) return '';

  const stepCount = groupedTools.length;
  const bodyHtml = lazy ? '' : buildExecutionStepRowsHtml(groupedTools, Boolean(String(thinking || '').trim()));
  return `
    <details class="agent-execution-details history-execution-details ${lazy ? 'lazy-execution' : ''}" data-step-count="${stepCount}">
      <summary class="execution-summary">
        <span class="execution-summary-main">
          <span class="execution-status-icon text-slate-400">•</span>
          <span>執行紀錄 · ${stepCount} 項</span>
        </span>
        <span class="execution-summary-side">
          <span class="text-slate-500">執行詳情</span>
          <span class="execution-chevron">›</span>
        </span>
      </summary>
      <div class="execution-detail-body">${bodyHtml}</div>
    </details>
  `;
}

function formatExecutionDuration(durationMs) {
  if (durationMs === null || durationMs === undefined || durationMs === '') return '';
  const ms = Number(durationMs);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function confirmedTurnDuration(data) {
  const values = [data?.turn_result?.duration_ms, data?.duration_ms,
    data?.turn_timing?.to_provider_done_ms, data?.turn_timing?.to_done_ms];
  return values.find(value => typeof value === 'number' && Number.isFinite(value) && value >= 0) ?? null;
}

function executionFailureReason(turnResult) {
  if (executionResultState(turnResult) === 'completed') return '';
  return ['usage_limit_exceeded', 'usageLimitExceeded'].includes(turnResult?.error_code)
    ? '已達 Codex 用量上限，這輪工作未完成。' : String(turnResult?.error || '');
}

function executionFileName(filePath) {
  const value = String(filePath || '').replace(/\\/g, '/');
  return value.split('/').filter(Boolean).pop() || value;
}

function isStructuredExecutionResult(turnResult) {
  return Boolean(turnResult && turnResult.kind === 'execution');
}

function isExecutionHistoryTools(tools = []) {
  const grouped = coalesceToolEvents(tools);
  if (grouped.length >= 2) return true;
  return grouped.some(tool => {
    const name = String(tool?.name || tool?.tool_name || '').toLowerCase();
    return /run_command|commandexecution|exec_command|shell_command|shellcommand|replace_file_content|filechange|apply_patch|applypatch|edit_file|editfile|write_to_file|writefile|create_file|createfile/.test(name);
  });
}

function executionModeLabel(mode) {
  const labels = {
    INSPECT: '檢查',
    SURGICAL_EDIT: '修改',
    DEBUG: '除錯',
    BUILD: '建置'
  };
  return labels[String(mode || '').toUpperCase()] || '執行';
}

function buildExecutionResultHeadline(turnResult = null, tools = []) {
  const state = executionResultState(turnResult);
  if (state === 'failed') return '執行未完成';
  if (state === 'interrupted') return '執行已中斷';
  if (state === 'unknown') return '執行紀錄 · 終態未確認';
  if (coalesceToolEvents(tools).some(tool => toolProgressState(tool) === 'failed')) return '回覆完成 · 有操作失敗';

  const changedFiles = Array.isArray(turnResult?.changed_files) ? turnResult.changed_files.filter(Boolean) : [];
  if (changedFiles.length === 1) return `完成修改 · ${executionFileName(changedFiles[0])}`;
  if (changedFiles.length > 1) return `完成修改 · ${changedFiles.length} 個檔案`;

  const mode = turnResult?.execution_mode;
  if (mode) return `回覆完成 · ${executionModeLabel(mode)}任務`;

  const grouped = coalesceToolEvents(tools);
  return grouped.length > 0 ? '完成執行' : '完成';
}

function executionResultPreviewText(content) {
  let fence = null;
  const lines = [];
  for (const raw of String(content || '').split(/\r?\n/)) {
    const line = raw.trim();
    const marker = line.match(/^(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence || /^\s{4}|^\t/.test(raw) || /^#{1,6}\s|^<|^\|/.test(line)) continue;
    const text = line
      .replace(/^>\s*/, '').replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, '')
      .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`+([^`]+)`+/g, '$1').replace(/(\*\*|__|~~)/g, '')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/(^|\s)_([^_]+)_(?=$|[\s.,，。])/g, '$1$2').trim();
    if (!text || /^(?:完整回覆|詳細回覆|執行結果|執行紀錄|摘要|Summary|Results?|Tests?|Validation|[-=]+)[:：]?$/i.test(text)) continue;
    lines.push(text);
    if (lines.length === 2) break;
  }
  return lines.join(' · ');
}

// Missing terminal metadata is unknown, even when a historical tool has output.
function executionResultState(turnResult) {
  const state = String(turnResult?.status || '').toLowerCase();
  if (['failed', 'error'].includes(state)) return 'failed';
  if (['interrupted', 'cancelled', 'canceled', 'aborted'].includes(state)) return 'interrupted';
  return ['completed', 'complete', 'success', 'succeeded'].includes(state) ? 'completed' : 'unknown';
}

function buildExecutionResultBodyHtml(content, tools = [], thinking = '', turnResult = null) {
  const changedFiles = Array.isArray(turnResult?.changed_files) ? turnResult.changed_files.filter(Boolean) : [];
  const checks = Array.isArray(turnResult?.checks) ? turnResult.checks.filter(Boolean) : [];
  const structuredCommit = turnResult?.commit && typeof turnResult.commit === 'object'
    ? (turnResult.commit.short_hash || turnResult.commit.hash || '')
    : '';
  const groupedTools = coalesceToolEvents(tools);
  const summaryBits = [];
  if (turnResult?.execution_mode) summaryBits.push(executionModeLabel(turnResult.execution_mode));
  if (Number(turnResult?.executions) > 0) summaryBits.push(`${Number(turnResult.executions)} 次操作`);

  const changedFilesHtml = changedFiles.length ? `
    <section class="execution-result-section">
      <div class="execution-result-section-title execution-result-section-heading">修改檔案 · ${changedFiles.length}</div>
      <div class="execution-result-file-list">
        ${changedFiles.map(file => `<div class="execution-result-file"><span>↳</span><span class="truncate">${escapeHtml(file)}</span></div>`).join('')}
      </div>
    </section>
  ` : '';

  const checksHtml = checks.length ? `
    <section class="execution-result-section">
      <div class="execution-result-section-title execution-result-section-heading">驗證結果 · ${checks.length}</div>
      <div class="execution-result-check-list">
        ${checks.map(check => {
          const state = String(check.status || check.state || '').toLowerCase();
          const passed = ['passed', 'success', 'succeeded', 'completed'].includes(state);
          const failed = ['failed', 'error'].includes(state);
          const checkState = passed ? 'passed' : failed ? 'failed' : 'unknown';
          const icon = passed ? '✓' : failed ? '!' : '•';
          const label = check.label || check.name || check.type || 'Check';
          return `<div class="execution-result-check" data-check-state="${checkState}"><span>${icon}</span><span>${escapeHtml(label)}</span></div>`;
        }).join('')}
      </div>
    </section>
  ` : '';

  const executionHtml = groupedTools.length ? `
    <details class="execution-result-section">
      <summary class="execution-result-section-title">執行紀錄 · ${groupedTools.length} 項</summary>
      <div class="execution-detail-body execution-result-steps">${buildExecutionStepRowsHtml(groupedTools)}</div>
    </details>
  ` : '';

  const failureReason = executionFailureReason(turnResult);
  const failureHtml = failureReason && !String(content || '').includes(failureReason)
    ? `<p class="text-amber-300 text-xs">${escapeHtml(failureReason)}</p>` : '';
  const responseHtml = failureHtml + (!content || !String(content).trim()
    ? (executionResultState(turnResult) === 'completed' ? buildEmptyTurnFallbackHtml() : '<p class="text-slate-400 text-xs">沒有可顯示的完整回覆。</p>')
    : formatMessageContent(content));

  // Living UI uses only trusted turn_result fields. Keep the historical HTML
  // fallback for standalone embed/tests that load chat.js without living-ui.js.
  if (window.CrewLivingUI?.render) {
    return window.CrewLivingUI.render({
      turnResult, responseHtml, changedFilesHtml, checksHtml, executionHtml,
      summaryBits, structuredCommit, toolRows: groupedTools.length
    });
  }

  return `
    <section class="execution-result-section execution-result-response">
      <div class="msg-content min-w-0">${responseHtml}</div>
    </section>
    ${summaryBits.length || structuredCommit ? `<header class="execution-result-hero" aria-label="執行資料">
      <span class="execution-result-hero-meta">
        ${summaryBits.map(bit => `<span>${escapeHtml(bit)}</span>`).join('')}
        ${structuredCommit ? `<span class="execution-result-commit" title="Commit">${escapeHtml(String(structuredCommit).slice(0, 12))}</span>` : ''}
      </span>
    </header>` : ''}
    ${changedFilesHtml}
    ${checksHtml}
    ${executionHtml}
  `;
}

function buildExecutionResultCardHtml(content, tools = [], thinking = '', turnResult = null, { lazy = false, open = false } = {}) {
  const state = executionResultState(turnResult);
  const failed = state === 'failed' || state === 'interrupted';
  const duration = state === 'unknown' ? '' : formatExecutionDuration(turnResult?.duration_ms);
  const structuredCommit = turnResult?.commit && typeof turnResult.commit === 'object'
    ? (turnResult.commit.short_hash || turnResult.commit.hash || '')
    : '';
  const meta = [];
  if (structuredCommit) meta.push(String(structuredCommit).slice(0, 8));
  if (duration) meta.push(duration);
  const bodyHtml = lazy ? '' : buildExecutionResultBodyHtml(content, tools, thinking, turnResult);
  const preview = executionResultPreviewText(executionFailureReason(turnResult) || content).slice(0, 220);

  return `
    <details class="execution-result-card ${lazy ? 'lazy-result-card' : ''}" data-result-kind="execution" ${open ? 'open' : ''}>
      <summary class="execution-result-summary">
        <span class="execution-result-summary-main">
          <span class="execution-result-status ${failed ? 'is-failed' : state === 'completed' ? 'is-complete' : 'is-unknown'}">${failed ? '!' : state === 'completed' ? '✓' : '•'}</span>
          <span class="execution-result-title truncate">${escapeHtml(buildExecutionResultHeadline(turnResult, tools))}</span>
        </span>
        <span class="execution-result-summary-side">
          ${meta.length ? `<span class="execution-result-meta">${escapeHtml(meta.join(' · '))}</span>` : ''}
          <span class="execution-result-chevron">›</span>
        </span>
        ${preview ? `<span class="execution-result-peek">${escapeHtml(preview)}</span>` : ''}
      </summary>
      <div class="execution-result-body">${bodyHtml}</div>
    </details>
  `;
}

let activeExecutionStickyController = null;

function createExecutionStickyController(anchor, isActive = () => true) {
  if (!anchor || !messagesContainer?.parentElement) return null;
  if (activeExecutionStickyController?.dispose) activeExecutionStickyController.dispose();

  const host = messagesContainer.parentElement;
  const capsule = document.createElement('button');
  capsule.type = 'button';
  capsule.className = 'sticky-execution-capsule hidden';
  capsule.setAttribute('aria-label', '回到目前執行進度');
  host.appendChild(capsule);

  let enabled = false;
  let anchorVisible = true;
  let disposed = false;
  let lastLabel = '執行中';
  let lastElapsedMs = 0;
  let completionTimer = null;

  const roleName = () => compactProgressText(document.getElementById('workspace-label')?.textContent || 'Crew', 24);

  const render = (prefix = '●') => {
    if (disposed) return;
    const duration = formatExecutionDuration(lastElapsedMs);
    capsule.textContent = `${prefix} ${roleName()} · ${compactProgressText(lastLabel, 44)}${duration ? ` · ${duration}` : ''}`;
  };

  const syncVisibility = () => {
    if (disposed) return;
    const visible = enabled && anchor.isConnected && isActive() && !anchorVisible;
    capsule.classList.toggle('hidden', !visible);
    if (visible) render();
  };

  const observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(entries => {
        const entry = entries.find(item => item.target === anchor);
        if (!entry) return;
        anchorVisible = Boolean(entry.isIntersecting && entry.intersectionRatio > 0);
        syncVisibility();
      }, { root: messagesContainer, threshold: [0, 0.12] })
    : null;

  if (observer) observer.observe(anchor);

  capsule.addEventListener('click', () => {
    if (!anchor.isConnected) return;
    anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  const controller = {
    enable(label = '執行中') {
      if (disposed) return;
      enabled = true;
      lastLabel = label || lastLabel;
      render();
      syncVisibility();
    },
    update(label, elapsedMs) {
      if (disposed) return;
      if (label) lastLabel = label;
      if (Number.isFinite(Number(elapsedMs))) lastElapsedMs = Number(elapsedMs);
      if (!capsule.classList.contains('hidden')) render();
    },
    complete(durationMs, failed = false) {
      if (disposed) return;
      enabled = false;
      if (Number.isFinite(Number(durationMs))) lastElapsedMs = Number(durationMs);
      observer?.disconnect();
      if (!anchorVisible && anchor.isConnected && isActive()) {
        lastLabel = failed ? '未完成' : '完成';
        capsule.classList.toggle('is-failed', failed);
        capsule.classList.add('is-complete');
        capsule.classList.remove('hidden');
        render(failed ? '!' : '✓');
        completionTimer = window.setTimeout(() => controller.dispose(), 1900);
      } else {
        controller.dispose();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      if (completionTimer) window.clearTimeout(completionTimer);
      capsule.remove();
      if (activeExecutionStickyController === controller) activeExecutionStickyController = null;
    }
  };

  activeExecutionStickyController = controller;
  return controller;
}

// Render tools accordion HTML with rich cards
function buildToolsAccordionHtml(tools) {
  const groupedTools = coalesceToolEvents(tools);
  if (groupedTools.length === 0) return '';
  const itemsHtml = buildToolItemsHtml(groupedTools);
  const totalAttempts = groupedTools.reduce((sum, tool) => sum + Math.max(1, Number(tool.attempts) || 1), 0);
  const repeatedLabel = totalAttempts > groupedTools.length ? `（實際 ${totalAttempts} 次執行）` : '';

  return `
    <details class="my-2 bg-slate-950/70 border border-slate-800/90 rounded-xl overflow-hidden text-xs">
      <summary class="px-3 py-1.5 cursor-pointer flex items-center justify-between text-slate-400 hover:text-slate-200 font-mono select-none bg-slate-900/60">
        <div class="flex items-center gap-1.5">
          <span>⚙️ 執行了 ${groupedTools.length} 個操作${repeatedLabel}</span>
        </div>
        <span class="text-[10px] text-slate-500">展開 ▼</span>
      </summary>
      <div class="px-3 py-2 border-t border-slate-800/60 bg-slate-950/90 space-y-1">
        ${itemsHtml}
      </div>
    </details>
  `;
}

// Historical tool output can be enormous. Keep the collapsed summary instant and
// only construct individual cards when the user explicitly opens it.
function buildLazyToolsAccordionHtml(tools) {
  const groupedTools = coalesceToolEvents(tools);
  if (groupedTools.length === 0) return '';
  const totalAttempts = groupedTools.reduce((sum, tool) => sum + Math.max(1, Number(tool.attempts) || 1), 0);
  const repeatedLabel = totalAttempts > groupedTools.length ? `（實際 ${totalAttempts} 次執行）` : '';
  return `
    <details class="lazy-tools my-2 bg-slate-950/70 border border-slate-800/90 rounded-xl overflow-hidden text-xs">
      <summary class="px-3 py-1.5 cursor-pointer flex items-center justify-between text-slate-400 hover:text-slate-200 font-mono select-none bg-slate-900/60">
        <div class="flex items-center gap-1.5"><span>⚙️ 執行了 ${groupedTools.length} 個操作${repeatedLabel}</span></div>
        <span class="text-[10px] text-slate-500">展開 ▼</span>
      </summary>
      <div class="lazy-tools-body px-3 py-2 border-t border-slate-800/60 bg-slate-950/90 space-y-1"></div>
    </details>
  `;
}

// Render collapsible thinking block with Aurora flowing glow (Idea 5)
function buildThinkingBlockHtml(thinking, isStreamingThinking = false) {
  if (!thinking || !thinking.trim()) return '';
  const glowClass = isStreamingThinking ? 'thinking-active-glow border-purple-500/80 shadow-lg shadow-purple-950/40' : 'border-purple-900/40';
  const headerIcon = isStreamingThinking
    ? '<span class="w-2 h-2 rounded-full bg-purple-400 animate-ping shrink-0"></span><span class="text-purple-300 font-bold">💡 深度思考推理中...</span>'
    : '<span class="text-purple-300">💡 深度思考推理過程</span>';

  return `
    <details class="my-2 bg-slate-950/70 border ${glowClass} rounded-xl overflow-hidden text-xs transition-all duration-300" ${isStreamingThinking ? 'open' : ''}>
      <summary class="px-3 py-1.5 bg-purple-950/30 text-purple-300 font-mono text-[11px] cursor-pointer flex items-center justify-between select-none">
        <span class="flex items-center gap-1.5">${headerIcon}</span>
        <span class="text-[10px] text-purple-400 font-mono">${isStreamingThinking ? '即時' : '展開 ▼'}</span>
      </summary>
      <div class="p-3 text-slate-300 font-mono text-[11px] leading-relaxed whitespace-pre-wrap border-t border-purple-900/30 bg-slate-950/90">
        ${escapeHtml(thinking.trim())}
      </div>
    </details>
  `;
}

// Build Collapsible Memory Compact Checkpoint Divider
function buildCheckpointDividerHtml(summaryText, timestamp) {
  const container = document.createElement('div');
  container.className = 'my-5 not-prose flex flex-col items-center gap-2 select-none w-full max-w-2xl mx-auto px-1';
  
  const timeStr = timestamp ? new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const cleanedSummary = (summaryText || '')
    .replace(/^\{\{\s*CHECKPOINT\s*\d+\s*\}\}/i, '')
    .replace(/\*\*The prior conversation has been compacted via \/compact\.\*\*/i, '')
    .replace(/# Compacted Conversation Context/i, '')
    .trim();

  container.innerHTML = `
    <!-- Glowing Divider Capsule -->
    <div class="w-full flex items-center gap-3">
      <div class="flex-1 h-[1px] bg-gradient-to-r from-transparent via-cyan-700/50 to-cyan-500/80"></div>
      <div class="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-slate-950 via-cyan-950/80 to-slate-950 border border-cyan-500/60 shadow-lg shadow-cyan-950/60 flex items-center gap-2 text-cyan-300 font-mono text-[11px] font-bold shrink-0">
        <span class="w-2 h-2 rounded-full bg-cyan-400 animate-pulse shrink-0"></span>
        <span>📦 記憶提煉分界線 (Memory Checkpoint)</span>
      </div>
      <div class="flex-1 h-[1px] bg-gradient-to-l from-transparent via-cyan-700/50 to-cyan-500/80"></div>
    </div>

    <!-- Collapsible Summary Card -->
    <details class="w-full bg-slate-950/90 border border-cyan-800/50 rounded-2xl overflow-hidden text-xs shadow-xl transition-all duration-300 group">
      <summary class="px-3.5 py-2.5 cursor-pointer flex items-center justify-between text-cyan-300 hover:text-cyan-200 font-mono select-none bg-gradient-to-r from-cyan-950/60 via-slate-900 to-slate-900">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-sm">📋</span>
          <span class="font-semibold text-slate-200 truncate">查看本次提煉的核心記憶摘要</span>
          <span class="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono shrink-0">✓ 已完成精簡</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="text-[10px] text-slate-500 font-mono">${timeStr}</span>
          <span class="text-[10px] text-slate-400 font-mono group-open:rotate-180 transition-transform">▼</span>
        </div>
      </summary>
      <div class="p-4 border-t border-cyan-900/40 bg-slate-950 text-slate-200 leading-relaxed text-xs space-y-2 prose prose-invert max-w-none">
        ${formatMessageContent(cleanedSummary)}
      </div>
    </details>

    <div class="text-[10px] text-slate-500 font-mono text-center">
      💡 以上歷史對話已封存，後續提問將基於此份核心記憶極速展開
    </div>
  `;

  return container;
}

// 🧠 Context Health UI: provider total is authoritative when exact; Crew breakdown is heuristic.
let currentContextStats = null;
let currentContextHealth = null;
let currentAutoCompact = null;
let currentContextPlan = null;
let contextToastTimer = null;
const criticalContextToastSeen = new Set();

const CONTEXT_UI_LABELS = {
  conversation: 'Conversation',
  tool: 'Tools',
  code: 'Code',
  memory: 'Memory',
  role: 'Role',
  project: 'Project',
  task: 'Task',
  document: 'Documents',
  system: 'System',
  other: 'Other'
};

function formatContextTokens(value, approximate = false) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return '—';
  const prefix = approximate ? '~' : '';
  if (numeric >= 1000000) return `${prefix}${(numeric / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (numeric >= 1000) return `${prefix}${Math.round(numeric / 1000)}k`;
  return `${prefix}${Math.round(numeric)}`;
}

function deriveContextHealthFromStats(stats = {}) {
  const activeTokens = Number(stats.active_tokens);
  const contextWindow = Number(stats.context_window);
  const hasUsage = Number.isFinite(activeTokens) && activeTokens >= 0;
  const hasWindow = Number.isFinite(contextWindow) && contextWindow > 0;
  const usageRatio = hasUsage && hasWindow ? activeTokens / contextWindow : null;
  const status = usageRatio === null
    ? 'unknown'
    : usageRatio >= 0.90
      ? 'critical'
      : usageRatio >= 0.70
        ? 'warning'
        : 'healthy';

  return {
    status,
    ...(usageRatio === null ? {} : { usageRatio }),
    contributions: [],
    breakdown: {},
    warnings: [],
    unattributedTokens: 0,
    overAttributedTokens: 0,
    totalUsage: {
      value: hasUsage ? activeTokens : 0,
      exact: stats.active_tokens_exact === true,
      source: stats.active_tokens_source || (stats.active_tokens_exact === true ? 'provider' : 'heuristic')
    },
    breakdownEstimate: {
      exact: false,
      source: 'heuristic',
      attributedTokens: 0,
      unattributedTokens: 0,
      overAttributedTokens: 0
    },
    budget: {
      maxTokens: hasWindow ? contextWindow : null,
      availableInputTokens: hasWindow ? contextWindow : null
    },
    largestCompactableContribution: null
  };
}

function mergeLiveContextHealth(stats) {
  const live = deriveContextHealthFromStats(stats);
  if (!currentContextHealth) return live;
  return {
    ...currentContextHealth,
    status: live.status,
    ...(Object.prototype.hasOwnProperty.call(live, 'usageRatio') ? { usageRatio: live.usageRatio } : {}),
    totalUsage: live.totalUsage,
    budget: {
      ...currentContextHealth.budget,
      ...(live.budget?.maxTokens ? { maxTokens: live.budget.maxTokens, availableInputTokens: live.budget.maxTokens } : {})
    }
  };
}

function contextStatusMeta(status) {
  if (status === 'critical') return { label: 'Critical', dot: 'bg-rose-400', text: 'text-rose-300', progress: 'bg-rose-400' };
  if (status === 'warning') return { label: 'Warning', dot: 'bg-amber-400', text: 'text-amber-300', progress: 'bg-amber-400' };
  if (status === 'healthy') return { label: 'Healthy', dot: 'bg-emerald-400', text: 'text-emerald-300', progress: 'bg-emerald-400' };
  return { label: 'Usage available · limit unknown', dot: 'bg-slate-500', text: 'text-slate-400', progress: 'bg-slate-500' };
}

function showContextToast(message, { critical = false } = {}) {
  const toast = document.getElementById('context-health-toast');
  if (!toast) return;
  toast.textContent = message;
  toast.className = `fixed bottom-20 left-1/2 z-[90] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 rounded-2xl border px-3 py-2.5 text-[11px] shadow-2xl backdrop-blur ${critical ? 'border-rose-500/30 bg-rose-950/95 text-rose-100' : 'border-slate-700 bg-slate-900/95 text-slate-200'}`;
  clearTimeout(contextToastTimer);
  contextToastTimer = setTimeout(() => toast.classList.add('hidden'), 4200);
}

function updateHeaderCompactAction(health) {
  const button = document.getElementById('header-compact-btn');
  if (!button) return;
  const status = health?.status || 'unknown';
  const show = Boolean(currentConversationId) &&
    Boolean(providerConfig().capabilities?.compact) &&
    !isStreaming &&
    (status === 'warning' || status === 'critical' ||
      (currentAutoCompact?.canCompact && ['suggest', 'auto'].includes(currentAutoCompact.recommendation)));
  button.classList.toggle('hidden', !show);
  if (!show) return;

  const critical = status === 'critical';
  button.textContent = critical ? 'Compact now' : 'Compact';
  button.className = `shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-bold transition active:scale-95 ${critical
    ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'}`;
}

function maybeNotifyCriticalContext(health) {
  if (health?.status !== 'critical' || !currentConversationId) return;
  const key = `${currentProvider}:${currentConversationId}`;
  if (criticalContextToastSeen.has(key)) return;
  criticalContextToastSeen.add(key);
  showContextToast('Context is getting full. You can compact safely without losing Role memory.', { critical: true });
}

function updateContextPill(stats, health = null, autoCompact = undefined) {
  if (autoCompact !== undefined) currentAutoCompact = autoCompact;
  if (!stats && !health && autoCompact === undefined) currentAutoCompact = null;
  // Null means an actual conversation switch or post-compaction refresh.
  // Do not show another Role's last cache metrics on the next conversation.
  currentContextStats = stats || null;
  if (health) currentContextHealth = health;
  else if (stats) currentContextHealth = mergeLiveContextHealth(stats);
  else currentContextHealth = null;

  const resolved = currentContextHealth || deriveContextHealthFromStats(currentContextStats || {});
  const pill = document.getElementById('context-pill');
  const indicator = document.getElementById('context-indicator');
  const textEl = document.getElementById('context-tokens-text');
  const progressTrack = document.getElementById('context-progress-track');
  const progressBar = document.getElementById('context-progress-bar');
  const total = resolved.totalUsage || { value: 0, exact: false, source: 'heuristic' };
  const meta = contextStatusMeta(resolved.status);
  const display = formatContextTokens(total.value, total.exact !== true);
  const maxTokens = Number(resolved.budget?.maxTokens);
  const hasBudget = Number.isFinite(maxTokens) && maxTokens > 0;
  const percent = hasBudget
    ? Math.max(0, Math.min(100, Math.round((Number(total.value) || 0) / maxTokens * 100)))
    : null;
  const progressClass = resolved.status === 'critical'
    ? 'bg-rose-400'
    : resolved.status === 'warning'
      ? 'bg-amber-400'
      : resolved.status === 'healthy'
        ? 'bg-emerald-400'
        : 'bg-slate-500';

  if (textEl) {
    textEl.textContent = percent === null
      ? display
      : `${total.exact === true ? '' : '~'}${percent}%`;
    textEl.className = `shrink-0 font-mono text-[8px] font-bold ${meta.text}`;
  }
  if (indicator) indicator.className = `h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`;
  if (progressTrack) progressTrack.classList.toggle('hidden', percent === null);
  if (progressBar) {
    progressBar.style.width = percent === null ? '0%' : `${percent}%`;
    progressBar.className = `block h-full rounded-full transition-[width] duration-200 ${progressClass}`;
  }

  if (pill) {
    pill.dataset.contextLoad = resolved.status || 'unknown';
    pill.title = hasBudget
      ? `${meta.label} Context · ${display} / ${formatContextTokens(maxTokens)} · ${percent}%`
      : `${total.exact ? 'Context' : 'Estimated Context'} · ${display} · Context limit unknown`;
  }

  updateHeaderCompactAction(resolved);
  maybeNotifyCriticalContext(resolved);
}

function contributionDisplayName(contribution = {}) {
  if (contribution.id === 'role-core') return 'Role identity';
  if (contribution.id === 'project-core') return 'Project context';
  if (contribution.id === 'task-current') return 'Current task';
  if (contribution.id === 'conversation-recent') return 'Recent conversation';
  if (contribution.id === 'tools-recent') return 'Recent tool output';
  if (contribution.id === 'code-recent') return 'Recent code';
  return contribution.label || CONTEXT_UI_LABELS[contribution.type] || contribution.type || 'Context';
}

function warningDisplayText(code) {
  const map = {
    NEAR_CONTEXT_LIMIT: 'Context 已接近模型可用上限。',
    CONVERSATION_LARGE: '對話歷史開始變大。',
    TOOL_OUTPUT_LARGE: '舊的工具輸出佔用較多空間，可以安全精簡。',
    MEMORY_OVERFETCH: '這輪載入的長期記憶偏多，需要時可以重新擷取。',
    LOW_PRIORITY_CONTEXT_LARGE: '可精簡的低優先內容偏多。',
    UNKNOWN_MODEL_BUDGET: '目前可看到 Context 用量，但 Provider 沒有提供 Context 上限。'
  };
  return map[code] || 'Context 有可改善的空間。';
}

function renderContextBreakdown(health) {
  const container = document.getElementById('context-breakdown');
  if (!container) return;
  const grouped = health?.breakdown || {};
  const rows = [];
  const add = (type, label) => {
    const value = Number(grouped[type]?.estimatedTokens) || 0;
    if (value > 0) rows.push({ type, label, value });
  };
  add('conversation', 'Conversation');
  add('tool', 'Tools（呼叫與回傳）');
  add('code', 'Code');
  add('memory', 'Memory');
  add('role', 'Role');
  add('project', 'Project');
  add('task', 'Task');
  add('document', 'Documents');

  add('system', '可讀取的系統指令');
  add('other', '注入資訊 / 其他');
  add('skill', 'Skills');
  add('work', 'Current work');
  const unattributed = Number(health?.unattributedTokens) || 0;
  if (unattributed > 0) rows.push({ type: 'unattributed', label: '未歸因差額（非系統用量）', value: unattributed });

  rows.sort((a, b) => b.value - a.value);
  if (!rows.length) {
    container.innerHTML = '<div class="text-[10px] text-slate-600">尚無 attribution 資料。</div>';
    return;
  }

  const total = Math.max(1, Number(health?.totalUsage?.value) || rows.reduce((sum, row) => sum + row.value, 0));
  const maxValue = Math.max(...rows.map(row => row.value), 1);
  container.innerHTML = rows.map(row => {
    const share = Math.round((row.value / total) * 100);
    const width = Math.max(4, Math.min(100, (row.value / maxValue) * 100));
    return `<div>
      <div class="mb-1 flex items-center gap-2 text-[10px]">
        <span class="min-w-0 flex-1 truncate text-slate-400">${row.label}</span>
        <span class="font-mono text-slate-300">~${formatContextTokens(row.value)}</span>
        <span class="w-8 text-right font-mono text-slate-600">${share}%</span>
      </div>
      <div class="h-1 overflow-hidden rounded-full bg-slate-800"><div class="h-full rounded-full bg-slate-500" style="width:${width}%"></div></div>
    </div>`;
  }).join('');
  container.insertAdjacentHTML('beforeend', '<p class="mt-2 text-[10px] text-slate-500">分類為字元估算；未歸因差額包含不可讀取內容及估算誤差，不能視為系統指令的精確用量。</p>');
}

function renderContextContributionLists(health) {
  const pinned = document.getElementById('context-pinned-list');
  const compactable = document.getElementById('context-compactable-list');
  const contributions = Array.isArray(health?.contributions) ? health.contributions : [];
  const keep = contributions.filter(item => item.pinned || item.compactable === false || item.priority === 'required');
  const canCompact = contributions.filter(item => item.compactable && !item.pinned && item.priority !== 'required');

  const render = (items, prefix) => {
    if (!items.length) return '<div>—</div>';
    const seen = new Set();
    return items.filter(item => {
      const name = contributionDisplayName(item);
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    }).map(item => `<div>${prefix} ${escapeHtml(contributionDisplayName(item))}</div>`).join('');
  };
  if (pinned) pinned.innerHTML = render(keep, '✓');
  if (compactable) compactable.innerHTML = render(canCompact, '·');
}

function renderContextWarnings(health) {
  const section = document.getElementById('context-warnings-section');
  const container = document.getElementById('context-warnings');
  if (!section || !container) return;
  const warnings = (health?.warnings || []).filter(item => item?.code);
  section.classList.toggle('hidden', warnings.length === 0);
  container.innerHTML = warnings.map(item => `<div>• ${escapeHtml(warningDisplayText(item.code))}</div>`).join('');
}


const AUTO_COMPACT_REASON_TEXT = Object.freeze({
  CONTEXT_PRESSURE_HIGH: 'Context 的使用量偏高。',
  STALE_CONTEXT_HIGH: '較早的對話與探索紀錄佔用許多空間。',
  TOOL_OUTPUT_HIGH: '原始工具輸出佔用較多 Context。',
  REPETITION_HIGH: '最近出現重複的工具檢查。',
  TASK_STAGE_TRANSITION: '上一個工作階段剛完成，適合整理探索內容。'
});

function renderAutoCompactSuggestion() {
  const section = document.getElementById('context-auto-suggestion');
  const container = document.getElementById('context-auto-reasons');
  if (!section || !container) return;
  const assessment = currentAutoCompact;
  const visible = Boolean(assessment?.canCompact &&
    ['suggest', 'auto'].includes(assessment?.recommendation));
  section.classList.toggle('hidden', !visible);
  if (!visible) {
    container.replaceChildren();
    return;
  }
  const lines = (assessment.reasons || []).filter(code => AUTO_COMPACT_REASON_TEXT[code]);
  container.replaceChildren();
  for (const code of lines) {
    const line = document.createElement('div');
    line.textContent = '• ' + AUTO_COMPACT_REASON_TEXT[code];
    container.appendChild(line);
  }
  if (assessment.cooldownActive) {
    const note = document.createElement('div');
    note.textContent = '自動精簡正在冷卻中；仍可手動使用 Safe Compact。';
    container.appendChild(note);
  }
}

function renderContextAdvanced(health) {
  const source = document.getElementById('context-advanced-source');
  const unattributed = document.getElementById('context-advanced-unattributed');
  const largest = document.getElementById('context-advanced-largest');
  const warningCodes = document.getElementById('context-advanced-warning-codes');
  const autoDebug = document.getElementById('context-advanced-auto');
  if (source) source.textContent = `total: ${health?.totalUsage?.exact ? 'exact' : 'estimated'} · ${health?.totalUsage?.source || 'unknown'}; breakdown: estimated · ${health?.breakdownEstimate?.scope || 'history'}${health?.breakdownEstimate?.complete === false ? ' · partial' : ''}`;
  if (unattributed) unattributed.textContent = `unattributed: ~${formatContextTokens(health?.unattributedTokens || 0)} · over-attributed: ~${formatContextTokens(health?.overAttributedTokens || 0)}`;
  if (largest) largest.textContent = `largest compactable: ${health?.largestCompactableContribution ? contributionDisplayName(health.largestCompactableContribution) : '—'}`;
  if (warningCodes) warningCodes.textContent = `warnings: ${(health?.warnings || []).map(item => item.code).join(', ') || '—'}`;
  if (autoDebug) autoDebug.textContent = currentAutoCompact
    ? `auto compact: ${currentAutoCompact.recommendation} · score ${currentAutoCompact.score} · safe ${currentAutoCompact.safeNow}`
    : 'auto compact: —';
}

function renderCodexCacheStats() {
  const section = document.getElementById('codex-cache-section');
  if (!section) return;
  const usage = currentContextStats || {};
  const isCodex = currentProvider === 'codex';
  const hasTurn = Number.isSafeInteger(usage.turn_input_tokens) && usage.turn_input_tokens > 0;
  const scope = hasTurn ? 'turn' : 'last';
  const input = usage[`${scope}_input_tokens`];
  const cached = usage[`${scope}_cached_input_tokens`];
  const uncached = usage[`${scope}_uncached_input_tokens`];
  const writes = usage[`${scope}_cache_write_input_tokens`];
  const rate = usage[`${scope}_cache_read_rate`];
  const present = isCodex && (Number.isSafeInteger(input) || Number.isSafeInteger(usage.total_input_tokens));
  section.classList.toggle('hidden', !present);
  if (!present) return;

  const format = value => Number.isSafeInteger(value) && value >= 0 ? formatContextTokens(value) : '—';
  const label = document.getElementById('codex-cache-scope');
  if (label) label.textContent = hasTurn ? 'Current turn · all model calls' : 'Latest model call · whole-turn baseline unavailable';
  const rateEl = document.getElementById('codex-cache-rate');
  if (rateEl) rateEl.textContent = typeof rate === 'number' && Number.isFinite(rate)
    ? `${(rate * 100).toFixed(1)}% read`
    : '—';
  for (const [id, value] of [
    ['codex-cache-input', input],
    ['codex-cache-read', cached],
    ['codex-cache-uncached', uncached],
    ['codex-cache-write', writes]
  ]) {
    const element = document.getElementById(id);
    if (element) element.textContent = format(value);
  }
  const thread = document.getElementById('codex-cache-thread');
  if (thread) {
    const totalRate = usage.total_cache_read_rate;
    thread.textContent = `Thread total: ${format(usage.total_input_tokens)} input · ${format(usage.total_cached_input_tokens)} cached · ${typeof totalRate === 'number' && Number.isFinite(totalRate) ? (totalRate * 100).toFixed(1) + '%' : '—'} read`;
  }
}

function renderContextModal() {
  const health = currentContextHealth || deriveContextHealthFromStats(currentContextStats || {});
  const meta = contextStatusMeta(health.status);
  const total = health.totalUsage || { value: 0, exact: false };
  const maxTokens = Number(health.budget?.maxTokens);
  const usage = document.getElementById('context-modal-usage');
  const limit = document.getElementById('context-modal-limit');
  const status = document.getElementById('context-modal-status');
  const percent = document.getElementById('context-modal-percent');
  const progressWrap = document.getElementById('context-modal-progress-wrap');
  const progress = document.getElementById('context-modal-progress');
  const compactBtn = document.getElementById('modal-trigger-compact-btn');

  if (status) {
    status.textContent = meta.label;
    status.className = `text-xs font-bold ${meta.text}`;
  }
  if (usage) usage.textContent = formatContextTokens(total.value, total.exact !== true);
  const hasBudget = Number.isFinite(maxTokens) && maxTokens > 0;
  if (limit) limit.textContent = hasBudget ? `/ ${formatContextTokens(maxTokens)}` : 'Context limit unknown';
  if (percent) percent.textContent = hasBudget && Number.isFinite(Number(health.usageRatio))
    ? `${Math.round(Number(health.usageRatio) * 100)}%`
    : '—';
  if (progressWrap) progressWrap.classList.toggle('hidden', !hasBudget);
  if (progress && hasBudget) {
    progress.style.width = `${Math.max(0, Math.min(100, Math.round(Number(health.usageRatio || 0) * 100)))}%`;
    progress.className = `h-full rounded-full transition-all duration-300 ${meta.progress}`;
  }

  renderCodexCacheStats();
  renderContextBreakdown(health);
  renderContextContributionLists(health);
  renderContextWarnings(health);
  renderAutoCompactSuggestion();
  renderContextAdvanced(health);

  const canOfferCompact = Boolean(currentConversationId) &&
    Boolean(providerConfig().capabilities?.compact) &&
    !isStreaming &&
    (['warning', 'critical'].includes(health.status) ||
      (currentAutoCompact?.canCompact && ['suggest', 'auto'].includes(currentAutoCompact.recommendation)));
  if (compactBtn) compactBtn.classList.toggle('hidden', !canOfferCompact);
}

function showContextModal() {
  const modal = document.getElementById('context-modal');
  if (!modal) return;
  renderContextModal();
  modal.classList.remove('pointer-events-none');
  modal.classList.add('opacity-100');
}

function hideContextModal() {
  const modal = document.getElementById('context-modal');
  if (!modal) return;
  modal.classList.remove('opacity-100');
  modal.classList.add('pointer-events-none');
}

function setContextPreviewOpen(open) {
  const modal = document.getElementById('context-compact-preview-modal');
  if (!modal) return;
  modal.classList.toggle('pointer-events-none', !open);
  modal.classList.toggle('opacity-100', open);
}

function renderCompactionPlan(plan) {
  const keep = document.getElementById('context-preview-keep');
  const compact = document.getElementById('context-preview-compact');
  const reretrieve = document.getElementById('context-preview-reretrieve');
  const before = document.getElementById('context-preview-before');
  const after = document.getElementById('context-preview-after');
  const savings = document.getElementById('context-preview-savings');

  const item = (entry, prefix = '✓') => `<div class="flex items-center justify-between gap-3"><span class="min-w-0 truncate">${prefix} ${escapeHtml(contributionDisplayName(entry))}</span><span class="shrink-0 font-mono text-[10px] text-slate-500">~${formatContextTokens(entry.estimatedBeforeTokens)}</span></div>`;
  if (keep) keep.innerHTML = plan.keep?.length ? plan.keep.map(entry => item(entry, '✓')).join('') : '<div class="text-slate-600">—</div>';
  const compactItems = [...(plan.summarize || []), ...(plan.drop || [])];
  if (compact) compact.innerHTML = compactItems.length
    ? compactItems.map(entry => item(entry, entry.action === 'drop' ? '−' : '↘')).join('')
    : '<div class="text-slate-600">—</div>';
  if (reretrieve) reretrieve.innerHTML = plan.reretrieve?.length
    ? plan.reretrieve.map(entry => item(entry, '↻')).join('')
    : '<div class="text-slate-600">—</div>';

  if (before) before.textContent = formatContextTokens(plan.estimatedBeforeTokens, !plan.beforeExact);
  const native = plan.execution === 'provider_native';
  if (after) after.textContent = native ? '執行後確認' : formatContextTokens(plan.estimatedAfterTokens, true);
  if (savings) savings.textContent = native ? '無法預測' : `~${formatContextTokens(plan.estimatedSavingsTokens)}`;
}

async function openSafeContextCompactionPreview() {
  if (!currentConversationId || isStreaming) return;
  try {
    const query = new URLSearchParams({
      provider: currentProvider,
      id: currentConversationId
    });
    const response = await fetch(`/api/context/compaction-plan?${query.toString()}`, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.error || '無法建立 compaction plan');
    currentContextPlan = data.plan;
    currentContextHealth = data.health || currentContextHealth;
    updateContextPill(currentContextStats, currentContextHealth, data.auto_compact || null);

    if (!data.can_compact) throw new Error('目前 Provider 不支援 Context compaction');
    if (!data.plan?.hasActionableWork) {
      showContextToast('目前沒有可安全精簡的舊 Context；最近工作內容會保留。');
      return;
    }

    renderCompactionPlan(data.plan);
    hideContextModal();
    setContextPreviewOpen(true);
  } catch (error) {
    showContextToast(error.message || '無法建立 compaction preview');
  }
}

const pendingCompactRequests = new Map();

async function requestContextCompaction(endpoint, body, onProgress = () => {}) {
  const key = `${body.provider}:${body.conversation_id}`;
  let pending = pendingCompactRequests.get(key);
  const readJson = async (url, options = {}, timeoutMs = 5000) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      return { response, data: await response.json() };
    } finally {
      clearTimeout(timeout);
    }
  };
  const uncertain = message => Object.assign(new Error(message), { compactPending: true });
  if (!pending) {
    pending = {
      requestId: globalThis.crypto?.randomUUID?.() || `compact-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      startedAt: Date.now()
    };
    pendingCompactRequests.set(key, pending);
    // Dispatch once. A lost HTTP response is recovered by this same request ID;
    // clicking Compact again must not replay an operation with an unknown result.
    pending.start = readJson(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, async: true, request_id: pending.requestId })
    }, 30000).catch(() => null);
  }
  const showProgress = () => onProgress(Math.floor((Date.now() - pending.startedAt) / 1000));
  showProgress();
  const progressTimer = setInterval(showProgress, 1000);
  let terminal = false;
  try {
    const initial = await pending.start;
    if (initial && (!initial.response.ok || !initial.data.success)) {
      terminal = true;
      throw new Error(initial.data.error || 'Context compaction failed');
    }
    if (initial && !initial.data.pending) {
      terminal = true;
      return initial.data; // Compatibility with a Runtime awaiting its restart.
    }
    const query = new URLSearchParams({ request_id: pending.requestId, provider: body.provider });
    const deadline = Date.now() + 10 * 60 * 1000;
    let unavailable = 0;
    while (Date.now() < deadline) {
      let status;
      try { status = await readJson(`/api/turn-status?${query}`, { cache: 'no-store' }); }
      catch (_) { /* Network loss is not evidence that compact failed. */ }
      const record = status?.data;
      if (!status?.response.ok || record?.request_id !== pending.requestId ||
          record?.provider !== body.provider || record?.conversation_id !== body.conversation_id || record?.kind !== 'compact') {
        if (++unavailable >= 3) throw uncertain(status?.response.status === 404
          ? 'Runtime 已無這次操作的狀態紀錄；請重新載入對話歷史確認壓縮結果。'
          : '暫時無法確認壓縮結果；請稍後再次按 Compact 查詢。');
      } else {
        unavailable = 0;
        if (record.terminal) {
          if (record.result?.request_id !== pending.requestId || !['completed', 'failed', 'interrupted'].includes(record.status)) {
            throw uncertain('未取得明確壓縮結果；請稍後再次按 Compact 查詢。');
          }
          terminal = true;
          if (record.status !== 'completed' || !record.result.success) {
            throw new Error(record.result.error || `Context compaction ${record.status}`);
          }
          return record.result;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
    throw uncertain('壓縮尚未回報完成，仍保留執行狀態；稍後再次按 Compact 可查詢同一次操作。');
  } finally {
    clearInterval(progressTimer);
    if (terminal && pendingCompactRequests.get(key) === pending) pendingCompactRequests.delete(key);
  }
}

async function executeSafeContextCompaction() {
  if (!currentConversationId || !currentContextPlan || isStreaming) return;
  const button = document.getElementById('confirm-context-compact-btn');
  const targetConversationId = currentConversationId;
  const targetProvider = currentProvider;
  const originalText = button?.textContent || 'Compact';
  if (button) {
    button.disabled = true;
    button.textContent = 'Compacting…';
    button.classList.add('opacity-60');
  }

  try {
    const data = await requestContextCompaction('/api/context/compact', {
      provider: targetProvider,
      conversation_id: targetConversationId,
      confirmed: true,
      locale: typeof getCrewLocale === 'function' ? getCrewLocale() : 'zh-TW'
    }, elapsed => {
      if (button) button.textContent = `Compacting… ${elapsed}s`;
    });

    setContextPreviewOpen(false);
    if (currentConversationId !== targetConversationId || currentProvider !== targetProvider) return;

    const beforeHealth = data.before_health;
    const afterHealth = data.after_health;
    currentContextHealth = afterHealth || currentContextHealth;
    updateContextPill(null, currentContextHealth, null);

    const beforeText = formatContextTokens(beforeHealth?.totalUsage?.value || currentContextPlan.estimatedBeforeTokens, beforeHealth?.totalUsage?.exact !== true);
    const afterText = formatContextTokens(afterHealth?.totalUsage?.value ?? currentContextPlan.estimatedAfterTokens, afterHealth?.totalUsage?.exact !== true);
    const pendingUsage = data.context_verification?.status === 'pending' ||
      !Number.isFinite(Number(afterHealth?.totalUsage?.value)) || Number(afterHealth?.totalUsage?.value) <= 0;
    const saved = pendingUsage ? 0 : Math.max(0,
      Number(beforeHealth?.totalUsage?.value || currentContextPlan.estimatedBeforeTokens) -
      Number(afterHealth?.totalUsage?.value ?? currentContextPlan.estimatedAfterTokens)
    );
    let message = pendingUsage ? 'Context 已精簡；實際用量等待下一輪 Provider 回報。'
      : `Context compacted · ${beforeText} → ${afterText}`;
    if (saved > 0) message += ` · Saved ~${formatContextTokens(saved)}`;
    if (afterHealth?.status === 'warning' || afterHealth?.status === 'critical') {
      const largest = afterHealth?.largestCompactableContribution;
      message += largest ? ` · 仍偏大：${contributionDisplayName(largest)}` : ' · Context 仍偏大';
    }
    showContextToast(message, { critical: afterHealth?.status === 'critical' });

    // Re-read provider history so both total usage and heuristic attribution
    // reflect the actual post-compaction active context.
    if (typeof loadConversationHistory === 'function') {
      await loadConversationHistory(targetConversationId, { preserveComposer: true });
    }
  } catch (error) {
    showContextToast(error.message || 'Context compaction failed', { critical: true });
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalText;
      button.classList.remove('opacity-60');
    }
  }
}

window.showContextModal = showContextModal;
window.hideContextModal = hideContextModal;
window.openSafeContextCompactionPreview = openSafeContextCompactionPreview;
window.executeSafeContextCompaction = executeSafeContextCompaction;
window.setContextPreviewOpen = setContextPreviewOpen;

// A deterministic escape hatch for very long Codex threads. It deliberately
// creates a new thread with only a compact handoff; the original stays intact
// in the drawer and can be reopened at any time.
async function startLowContextContinuation(triggerButton = null) {
  if (currentProvider !== 'codex' || !currentConversationId || isStreaming) return;
  const sourceConversationId = currentConversationId;
  const sourceTitle = headerTitle?.textContent?.trim() || '原對話';
  const button = triggerButton || document.getElementById('modal-trigger-compact-max-btn');
  const originalButtonText = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.classList.add('opacity-60');
    button.innerHTML = '<span>正在建立交接摘要…</span>';
  }
  hideContextModal();

  try {
    const response = await fetch('/api/codex/continuation-summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversation_id: sourceConversationId,
        locale: typeof getCrewLocale === 'function' ? getCrewLocale() : 'zh-TW'
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success || !data.summary) throw new Error(data.error || '建立交接摘要失敗');

    if (newChatBtn) newChatBtn.click();
    const handoffPrompt = `【前一段對話續接摘要】\n來源：${sourceTitle}\n\n${data.summary}\n\n【接續規則】以上是已封存對話的必要脈絡。請直接以此接續後續工作；不要重新摘要、不要假設舊對話仍在目前 Context。`;
    promptInput.value = handoffPrompt;
    promptInput.style.height = 'auto';
    await sendMessage();

    if (currentConversationId && typeof renameConversationSilently === 'function') {
      await renameConversationSilently(currentConversationId, `續接 · ${shortenConversationTitle(sourceTitle, 18)}`);
    }
  } catch (error) {
    if (currentConversationId === sourceConversationId) {
      appendMessage('assistant', `⚠️ 無法建立低 Context 續接對話：${error.message}`);
    } else {
      alert(`⚠️ 無法建立低 Context 續接對話：${error.message}`);
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.classList.remove('opacity-60');
      button.innerHTML = originalButtonText;
    }
  }
}

function shortenConversationTitle(text, maxLength = 18) {
  const firstLine = String(text || '')
    .replace(/^【[^】]{1,30}】\s*/, '')
    .split(/(?:\r?\n|[。！？!?])/)[0]
    .trim();
  if (!firstLine) return '新對話';
  return firstLine.length > maxLength ? `${firstLine.slice(0, maxLength)}…` : firstLine;
}

// 💡 Empty Turn Recovery Card (For when AI completed tool calls but returned empty text)
function buildEmptyTurnFallbackHtml(promptHint = '') {
  const safeHint = typeof escapeHtml === 'function' ? escapeHtml(promptHint || '') : (promptHint || '');
  return `
    <div class="empty-turn-fallback-card p-3 rounded-2xl bg-indigo-950/40 border border-indigo-500/40 text-xs text-slate-200 space-y-2.5 my-1.5 animate-fadeIn select-none">
      <div class="flex items-center justify-between border-b border-indigo-500/20 pb-1.5">
        <div class="flex items-center gap-1.5 font-bold text-indigo-300">
          <span class="text-sm">💡</span>
          <span>已完成背景工具調研，尚未輸出文字</span>
        </div>
        <span class="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-mono">狀態就緒</span>
      </div>
      <p class="text-slate-300 leading-relaxed text-[11px]">
        AI 剛才已完成程式碼與檔案調研。點擊下方按鈕可立即指示 AI 接續執行後續動作與回覆。
      </p>
      <div class="pt-0.5 flex items-center gap-2">
        <button type="button" class="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white font-semibold flex items-center gap-1.5 shadow-md shadow-indigo-900/40 cursor-pointer text-xs transition" onclick="triggerResumeTurn('${safeHint}', this)">
          <span>⚡</span>
          <span>一鍵讓 AI 繼續完成</span>
        </button>
      </div>
    </div>
  `;
}

function triggerResumeTurn(customPrompt, btnElement = null) {
  if (typeof window.haptic === 'function') window.haptic('light');
  const btn = btnElement || (window.event ? window.event.currentTarget : null);
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="inline-block w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin"></span><span>正在指示 AI 繼續...</span>';
  }
  const msgText = customPrompt || '請繼續根據剛才查詢的內容與進度，完成後續任務與修改。';
  if (typeof sendMessage === 'function') {
    sendMessage({ text: msgText });
  }
}
window.buildEmptyTurnFallbackHtml = buildEmptyTurnFallbackHtml;
window.triggerResumeTurn = triggerResumeTurn;

function formatMessageTimestamp(timestamp = Date.now()) {
  if (typeof timestamp === 'string' && /^\d{1,2}:\d{2}/.test(timestamp)) return timestamp;
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-TW', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(date);
}

// Append Message to UI
function appendMessage(role, content, timestamp, tools = [], thinking = '', isBtw = false, renderOptions = {}) {
  const isUser = role === 'user';
  const targetContainer = renderOptions.container || messagesContainer;
  const messageTime = formatMessageTimestamp(timestamp);

  // 🌟 1. If this is a persisted Call Memo from Live Voice Session, render the full interactive Memo Card!
  if (!isUser && content && typeof content === 'string' && content.includes('<!-- CALL_MEMO_DATA:')) {
    const match = content.match(/<!-- CALL_MEMO_DATA:([\s\S]*?) -->/);
    if (match) {
      try {
        const memoData = JSON.parse(match[1]);
        if (typeof window.buildCallSummaryCardHtml === 'function') {
          const card = window.buildCallSummaryCardHtml(
            memoData.transcript || memoData.turns || [],
            memoData.duration_sec || memoData.durationSec || 0,
            memoData.voice_name || memoData.voiceName || 'Gemini',
            memoData.snapshots || [],
            `history-memo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            memoData.summary || []
          );
          const memoWrap = document.createElement('div');
          memoWrap.className = 'w-full max-w-2xl mx-auto min-w-0';
          memoWrap.appendChild(card);
          if (messageTime) {
            const timeLabel = document.createElement('div');
            timeLabel.className = 'mt-1 text-right text-[10px] text-slate-500 font-mono select-none';
            timeLabel.textContent = `🕒 ${messageTime}`;
            memoWrap.appendChild(timeLabel);
          }
          targetContainer.appendChild(memoWrap);
          if (typeof enhanceCodeBlocks === 'function') enhanceCodeBlocks(memoWrap);
          if (typeof scrollToBottom === 'function') scrollToBottom(true);
          return;
        }
      } catch (e) {
        console.warn('[Call Memo Parse Failed]', e);
      }
    }
  }

  // 🌟 2. Suppress raw prompt user bubble for Live Voice in history reload (already embedded in Memo Card)
  if (isUser && content && typeof content === 'string' && (content.includes('[🎙️ Live 語音]') || content.includes('<USER_REQUEST>\n[🎙️ Live 語音]'))) {
    return;
  }

  const msgDiv = document.createElement('div');
  msgDiv.className = `flex w-full max-w-2xl mx-auto min-w-0 ${isUser ? 'justify-end' : 'justify-start'}`;

  const isUserBtw = isUser && (isBtw || /^\s*\/btw\b/i.test(content || ''));

  const turnResult = renderOptions.turnResult || null;
  const shouldCollapseExecution = !isUser && !isBtw && (
    isStructuredExecutionResult(turnResult) ||
    (renderOptions.historyExecutionFallback && isExecutionHistoryTools(tools))
  );
  const executionHtml = !isUser && !shouldCollapseExecution
    ? buildExecutionDetailsHtml(tools, thinking, { lazy: Boolean(renderOptions.lazyTools) })
    : '';

  let bubbleClass = '';
  if (isUser) {
    bubbleClass = isUserBtw
      ? 'bg-gradient-to-r from-teal-700 to-indigo-600 text-white rounded-2xl px-3 py-2.5 text-xs sm:text-sm shadow-md w-fit max-w-[88%] sm:max-w-[82%] break-words border border-teal-400/30'
      : 'bg-indigo-600 text-white rounded-2xl px-3 py-2.5 text-xs sm:text-sm shadow-md w-fit max-w-[88%] sm:max-w-[82%] break-words';
  } else {
    bubbleClass = isBtw
      ? 'btw-card bg-gradient-to-b from-slate-900 via-slate-900 to-teal-950/40 border border-teal-500/50 text-slate-200 rounded-2xl p-3 sm:p-3.5 text-xs sm:text-sm shadow-lg shadow-teal-950/30 w-full min-w-0 prose'
      : 'assistant-article bg-slate-900 text-slate-200 w-full min-w-0 prose';
  }

  let bodyHtml = '';
  if (isUser) {
    const userTurnIndex = Number.isInteger(renderOptions.userTurnIndex)
      ? renderOptions.userTurnIndex
      : document.querySelectorAll('#messages-container > div[data-role="user"]').length;
    msgDiv.setAttribute('data-role', 'user');
    msgDiv.setAttribute('data-turn-index', userTurnIndex);

    // User bubbles must show only the authored request, never Codex
    // Execution Intent or runtime metadata persisted in older sessions.
    let userText = window.cleanCrewUserContent(content || '');
    let imgHtml = '';
    const match = userText.match(/\[Uploaded Image:\s*([^\]]+)\]/);
    if (match) {
      const imgP = match[1].trim();
      imgHtml = `<img src="${imageProxyUrl(imgP, true)}" data-full-src="${imageProxyUrl(imgP)}" loading="lazy" decoding="async" fetchpriority="low" class="max-h-48 sm:max-h-56 max-w-full rounded-xl object-contain border border-indigo-400/40 cursor-pointer shadow-md mb-2 bg-black/20 block" alt="Uploaded Photo">`;
      userText = userText.replace(/\[Uploaded Image:\s*([^\]]+)\]/, '').trim();
    }
    // Runtime turn/steer directives are wrapped in ADDITIONAL_METADATA. Once
    // stripped, do not leave an empty user bubble in the visible transcript.
    if (!userText && !imgHtml) return;
    msgDiv.setAttribute('data-raw-text', userText);

    const editRewindBtn = providerConfig().capabilities?.rewind ? `
      <button type="button" class="edit-rewind-btn opacity-65 hover:opacity-100 hover:text-white rounded transition active:scale-95 flex items-center justify-center cursor-pointer min-w-5 min-h-5" title="編輯此問題並回溯對話" aria-label="編輯並回溯">
        <svg class="w-3 h-3 text-indigo-100" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
      </button>
    ` : '';

    const userMeta = editRewindBtn
      ? `<div class="mt-1 flex justify-end opacity-70">${editRewindBtn}</div>`
      : '';

    bodyHtml = `
      ${imgHtml}
      <div class="whitespace-pre-wrap leading-relaxed break-words">${escapeHtml(userText)}</div>
      ${userMeta}
    `;
  } else if (shouldCollapseExecution) {
    bodyHtml = buildExecutionResultCardHtml(content, tools, thinking, turnResult, {
      lazy: Boolean(renderOptions.lazyTools) && !renderOptions.expandResult,
      open: Boolean(renderOptions.expandResult)
    });
  } else {
    const isBlankContent = !content || !String(content).trim();
    const formattedHtml = isBlankContent
      ? buildEmptyTurnFallbackHtml()
      : formatMessageContent(content);

    bodyHtml = `
      ${executionHtml}
      <div class="btw-content msg-content min-w-0">${formattedHtml}</div>
    `;
  }

  msgDiv.innerHTML = `<div class="${bubbleClass}">${bodyHtml}</div>`;
  targetContainer.appendChild(msgDiv);

  if (shouldCollapseExecution && renderOptions.lazyTools) {
    const lazyResult = msgDiv.querySelector('.lazy-result-card');
    if (lazyResult) {
      lazyResult.addEventListener('toggle', () => {
        if (!lazyResult.open || lazyResult.dataset.rendered) return;
        const body = lazyResult.querySelector('.execution-result-body');
        if (body) body.innerHTML = buildExecutionResultBodyHtml(content, tools, thinking, turnResult);
        lazyResult.dataset.rendered = 'true';
        prepareDeferredImages(lazyResult);
        if (typeof enhanceCodeBlocks === 'function') enhanceCodeBlocks(lazyResult);
      });
    }
  }

  if (renderOptions.lazyTools && !isUser && (tools?.length || String(thinking || '').trim())) {
    const lazyExecution = msgDiv.querySelector('.lazy-execution');
    if (lazyExecution) {
      lazyExecution.addEventListener('toggle', () => {
        if (!lazyExecution.open || lazyExecution.dataset.rendered) return;
        const body = lazyExecution.querySelector('.execution-detail-body');
        if (body) body.innerHTML = buildExecutionStepRowsHtml(tools, Boolean(String(thinking || '').trim()));
        lazyExecution.dataset.rendered = 'true';
      });
    }
  }

  if (isBtw && !isUser) {
    const toggleBtn = msgDiv.querySelector('.btw-toggle-btn');
    const btwCard = msgDiv.querySelector('.btw-card');
    if (toggleBtn && btwCard) {
      toggleBtn.addEventListener('click', () => {
        const isCollapsed = btwCard.classList.toggle('collapsed');
        toggleBtn.textContent = isCollapsed ? '展開 ▼' : '收合 ▲';
      });
    }
  }

  // ⏪ Edit & Rewind Action for User Message (Idea A)
  const editBtn = msgDiv.querySelector('.edit-rewind-btn');
  if (editBtn) {
    editBtn.addEventListener('click', async () => {
      if (isStreaming) {
        alert('請先等待當前回覆完成或點擊中斷生成！');
        return;
      }
      const rawText = msgDiv.getAttribute('data-raw-text') || '';
      const turnIndex = parseInt(msgDiv.getAttribute('data-turn-index'), 10);

      // Populate input with original user question
      if (promptInput) {
        promptInput.value = rawText;
        promptInput.style.height = 'auto';
        promptInput.style.height = Math.min(promptInput.scrollHeight, 120) + 'px';
        promptInput.focus();
      }

      if (navigator.vibrate) navigator.vibrate([20, 30]);

      // Collect all sibling message elements starting from this msgDiv to the end
      const allMsgs = Array.from(messagesContainer.children);
      const startIdx = allMsgs.indexOf(msgDiv);
      if (startIdx !== -1) {
        const toRemove = allMsgs.slice(startIdx);
        toRemove.forEach(el => {
          el.style.transition = 'all 0.2s ease-out';
          el.style.opacity = '0';
          el.style.transform = 'translateY(10px) scale(0.98)';
        });
        setTimeout(() => {
          toRemove.forEach(el => el.remove());
        }, 220);
      }

      // If persistent conversation, call /api/rewind
      if (currentConversationId && !isNaN(turnIndex)) {
        try {
          await fetch('/api/rewind', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: currentProvider,
              conversation_id: currentConversationId,
              user_turn_index: turnIndex
            })
          });
        } catch (e) {
          console.error('[Rewind error]', e);
        }
      }
    });
  }

  prepareDeferredImages(msgDiv);

  if (!isUser && !isBtw && typeof attachVisualAnswerAction === 'function') {
    attachVisualAnswerAction(msgDiv, content, {
      roleId: typeof currentStreamRoleId === 'function' ? currentStreamRoleId() : null,
      provider: currentProvider,
      conversationId: currentConversationId,
      failed: shouldCollapseExecution && Boolean(turnResult) && executionResultState(turnResult) !== 'completed'
    });
  }

  if (!renderOptions.deferEnhancement && typeof enhanceCodeBlocks === 'function') enhanceCodeBlocks(msgDiv);
  if (!renderOptions.deferScroll) scrollToBottom();
  return msgDiv;
}

// Delete Conversation Action (Instant Silent Deletion with Animation)
async function deleteConversationDirect(convId, wrapperElement, conversationProvider = currentProvider) {
  if (navigator.vibrate) navigator.vibrate([30, 20]);

  // Animate slide out to the left and vertical collapse
  if (wrapperElement) {
    const contentEl = wrapperElement.querySelector('.swipe-item-content');
    if (contentEl) {
      contentEl.style.transition = 'transform 0.22s ease-out';
      contentEl.style.transform = 'translateX(-105%)';
    }
    setTimeout(() => {
      wrapperElement.style.transition = 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)';
      wrapperElement.style.maxHeight = '0px';
      wrapperElement.style.opacity = '0';
      wrapperElement.style.marginBottom = '0px';
      wrapperElement.style.paddingTop = '0px';
      wrapperElement.style.paddingBottom = '0px';
    }, 120);
  }

  try {
    const res = await fetch(`/api/conversation?id=${convId}&provider=${encodeURIComponent(conversationProvider)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      if (currentConversationId === convId && currentProvider === conversationProvider) {
        currentConversationId = null;
        localStorage.setItem(activeConversationStorageKey(), '__new__');
        if (headerTitle) headerTitle.textContent = '新工作';
        messagesContainer.innerHTML = '';
        const activeRoleName = typeof roleMeta === 'function' ? roleMeta()?.name : '';
        appendMessage('assistant', activeRoleName
          ? `🧠 ${activeRoleName} 的這段工作紀錄已刪除。可以直接開始新的工作 Context。`
          : '這段工作紀錄已刪除。可以直接開始新的工作 Context。');
      }
      setTimeout(() => {
        if (wrapperElement && wrapperElement.parentNode) wrapperElement.remove();
        loadConversations({ force: true }).catch(() => {});
      }, 380);
    }
  } catch (err) {
    console.error('Delete failed:', err);
  }
}

// ✏️ Conversation title helpers
async function saveConversationTitle(convId, title, conversationProvider = currentProvider) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('標題不能為空白');

  const res = await fetch('/api/rename-conversation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: conversationProvider, conversation_id: convId, title: cleanTitle })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.error || '重新命名失敗');

  if (currentConversationId === convId && headerTitle) headerTitle.textContent = cleanTitle;
  if (typeof loadConversations === 'function') loadConversations();
  if (navigator.vibrate) navigator.vibrate(25);
  return cleanTitle;
}

async function renameConversationDirect(convId, currentTitle, conversationProvider = currentProvider) {
  const defaultVal = currentTitle && !currentTitle.startsWith('對話 ') ? currentTitle : '';
  const newTitle = window.prompt('請輸入自定義對話標題：', defaultVal);
  if (newTitle === null) return;
  try {
    await saveConversationTitle(convId, newTitle, conversationProvider);
  } catch (err) {
    alert('重新命名失敗：' + err.message);
  }
}

window.saveConversationTitle = saveConversationTitle;

// Used by system-created conversations. Unlike manual rename it never opens a
// prompt, and updates the visible title immediately after the server accepts it.
async function renameConversationSilently(convId, title, conversationProvider = currentProvider) {
  const cleanTitle = shortenConversationTitle(title, 24);
  const res = await fetch('/api/rename-conversation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: conversationProvider, conversation_id: convId, title: cleanTitle })
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.error || '重新命名失敗');
  if (currentConversationId === convId && headerTitle) headerTitle.textContent = cleanTitle;
  if (typeof loadConversations === 'function') loadConversations();
  return cleanTitle;
}

let historyRenderVersion = 0;
let historyLoadOverlay = null;
let historyPageState = null;
let historyLoadEarlierObserver = null;
let backgroundHistoryPoll = null;

function stopBackgroundHistoryPoll() {
  if (!backgroundHistoryPoll) return;
  clearTimeout(backgroundHistoryPoll.nextTimer);
  clearInterval(backgroundHistoryPoll.clockTimer);
  backgroundHistoryPoll.controller?.abort();
  backgroundHistoryPoll = null;
}

async function monitorBackgroundHistory({ convId, provider, isCurrentHistory, historyRequestedAt }) {
  if (!isCurrentHistory()) return;
  stopBackgroundHistoryPoll();
  const poll = { nextTimer: null, clockTimer: null, controller: null, snapshot: null,
    requestId: null, seenBusy: false, unavailable: false, unconfirmed: false, checkedAt: null };
  backgroundHistoryPoll = poll;
  let card = null;
  const isActive = () => backgroundHistoryPoll === poll && isCurrentHistory();
  const clock = value => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const render = () => {
    if (!isCurrentHistory()) return;
    if (!card) {
      card = document.createElement('div');
      card.id = 'resumed-live-card';
      card.className = 'w-full max-w-2xl mx-auto min-w-0';
      card.innerHTML = `
        <div class="bg-slate-900 border border-indigo-500/50 text-slate-200 rounded-2xl p-3.5 text-xs sm:text-sm shadow-md">
          <div class="flex items-center gap-2 text-indigo-300 font-medium">
            <span data-background-dot class="w-2 h-2 rounded-full bg-indigo-400 shrink-0"></span>
            <span data-background-title aria-live="polite"></span>
          </div>
          <p data-background-time class="mt-2 text-xs text-slate-300"></p>
          <p data-background-note class="mt-1 text-xs text-slate-400"></p>
          <button type="button" data-background-refresh class="hidden mt-2 min-h-[44px] px-3 rounded-lg border border-slate-600 text-xs text-slate-200">重新載入紀錄</button>
        </div>`;
      card.querySelector('[data-background-refresh]').addEventListener('click', () => {
        if (isCurrentHistory()) void loadConversationHistory(convId, { preserveComposer: true });
      });
      messagesContainer.appendChild(card);
      scrollToBottom(true);
    }
    const activity = poll.snapshot?.activity;
    const now = Date.now();
    const startedAt = Number(activity?.started_at) || 0;
    const lastActivity = Number(activity?.last_activity_at) || 0;
    const quietMs = lastActivity || startedAt ? Math.max(0, now - (lastActivity || startedAt)) : null;
    const phases = {
      preparing: '準備工作中', waiting: '等待 AI 回報', thinking: '正在處理內容',
      responding: '正在撰寫回覆', tool: '正在執行工具', tool_result: '正在處理工具結果',
      compacting: '正在精簡上下文', retrying: '暫時中斷，正在重試',
      awaiting_result: '等待結果確認', finishing: '正在保存結果'
    };
    const work = activity?.kind === 'crew_reply' ? 'Crew 自動回覆中'
      : activity?.kind === 'compact' ? (activity.source === 'auto_compact' ? '自動精簡上下文中' : '正在精簡上下文')
        : '背景工作執行中';
    const phase = phases[activity?.phase];
    card.querySelector('[data-background-title]').textContent = poll.unavailable ? '暫時無法取得工作狀態'
      : poll.unconfirmed ? '目前未執行；結果尚未確認'
        : `${work}${phase && phase !== work ? ` · ${phase}` : ''}`;
    const timing = [];
    if (startedAt) timing.push(`已經過 ${formatExecutionDuration(Math.max(0, (activity.ended_at || now) - startedAt))}`);
    if (lastActivity) timing.push(`最後活動 ${clock(lastActivity)}（${formatExecutionDuration(quietMs)}前）`);
    card.querySelector('[data-background-time]').textContent = timing.join(' · ') || '起始時間與最後活動時間尚無資料';
    const note = poll.unavailable
      ? `${poll.checkedAt ? `上次查詢成功 ${clock(poll.checkedAt)}。` : ''}正在重新查詢，尚無法確認工作是否結束。`
      : poll.unconfirmed ? '未取得這次工作的完成結果，請重新載入紀錄確認。'
        : quietMs !== null && quietMs >= 90000 ? `已 ${formatExecutionDuration(quietMs)}${lastActivity ? '沒有新回報' : '尚未收到進度回報'}，仍等待工作結果。`
          : !lastActivity ? '目前只取得執行狀態，尚無進度回報。' : '完成後會自動更新對話紀錄。';
    card.querySelector('[data-background-note]').textContent = note;
    card.querySelector('[data-background-dot]').classList.toggle('animate-pulse', !poll.unavailable && !poll.unconfirmed && (quietMs === null || quietMs < 90000));
    card.querySelector('[data-background-refresh]').classList.toggle('hidden', !poll.unavailable && !poll.unconfirmed);
  };
  const readStatus = async url => {
    const controller = new AbortController();
    poll.controller = controller;
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error(`Status unavailable (${response.status})`);
      return await response.json();
    } finally {
      clearTimeout(timeout);
      if (poll.controller === controller) poll.controller = null;
    }
  };
  const reload = () => {
    stopBackgroundHistoryPoll();
    if (!poll.snapshot?.isBusy) setStreamingState(false);
    void loadConversationHistory(convId, { preserveComposer: true }).then(() => {
      if (!poll.snapshot?.isBusy && currentConversationId === convId && currentProvider === provider && !isStreaming) flushQueuedBtwMessage();
    });
  };
  const check = async () => {
    if (!isActive()) {
      if (backgroundHistoryPoll === poll) stopBackgroundHistoryPoll();
      return;
    }
    try {
      const query = new URLSearchParams({ id: convId, provider });
      const data = await readStatus(`/api/session-status?${query}`);
      if (!isActive()) return;
      if (data.conversation_id !== convId || data.provider !== provider || typeof data.isBusy !== 'boolean') throw new Error('Status mismatch');
      poll.snapshot = data;
      poll.unavailable = false;
      poll.checkedAt = Date.now();
      const activity = data.activity;
      if (poll.requestId && activity?.request_id && activity.request_id !== poll.requestId) {
        reload(); // A new request owns the conversation; show its own history/state.
        return;
      }
      if (data.isBusy) {
        poll.seenBusy = true;
        if (activity && !activity.terminal) poll.requestId = activity.request_id;
        setStreamingState(true);
        render();
      } else if (poll.seenBusy || (activity?.terminal && activity.ended_at >= historyRequestedAt)) {
        let terminal = activity;
        if (poll.requestId && !(terminal?.request_id === poll.requestId && terminal.terminal)) {
          try {
            const exactQuery = new URLSearchParams({ request_id: poll.requestId, provider });
            terminal = await readStatus(`/api/turn-status?${exactQuery}`);
            if (terminal.provider !== provider || terminal.conversation_id !== convId) terminal = null;
          } catch (_) { terminal = null; }
          if (!isActive()) return;
        }
        if (poll.requestId && !(terminal?.request_id === poll.requestId && terminal.terminal && ['completed', 'failed', 'interrupted'].includes(terminal.status))) {
          // Idle after a restart/lost record is not proof of completion.
          poll.unconfirmed = true;
          stopBackgroundHistoryPoll();
          setStreamingState(false);
          render();
          return;
        }
        reload(); // Legacy busy-only responses refresh history without claiming success.
      } else {
        stopBackgroundHistoryPoll();
        setStreamingState(false);
        card?.remove();
      }
    } catch (_) {
      if (!isActive()) return;
      poll.unavailable = true;
      render();
    } finally {
      if (backgroundHistoryPoll === poll && !isCurrentHistory()) stopBackgroundHistoryPoll();
      else if (isActive()) poll.nextTimer = setTimeout(check, poll.unavailable || document.hidden ? 10000 : 3000);
    }
  };
  poll.clockTimer = setInterval(() => { if (isActive() && card) render(); }, 1000);
  await check();
}

function showHistoryLoadOverlay() {
  // Crew World has its own persistent 3D stage and Role command dock.
  // Loading a different Role's original history must not cover/blur the map.
  // The World launcher displays a small, delayed inline progress indicator,
  // while it keeps sending guarded until the requested Role is confirmed.
  if (document.body?.classList?.contains('crew-world-active')) {
    if (historyLoadOverlay) historyLoadOverlay.remove();
    historyLoadOverlay = null;
    return null;
  }
  if (historyLoadOverlay) historyLoadOverlay.remove();
  const overlay = document.createElement('div');
  overlay.className = 'fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/98 backdrop-blur-md opacity-0 transition-opacity duration-150';
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');
  overlay.innerHTML = `
    <div class="flex flex-col items-center gap-3 text-slate-200">
      <div class="w-9 h-9 rounded-full border-2 border-indigo-400/30 border-t-indigo-300 animate-spin"></div>
      <span class="text-sm font-medium">正在切換對話…</span>
    </div>
  `;
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.remove('opacity-0'));
  historyLoadOverlay = overlay;
  return overlay;
}

function hideHistoryLoadOverlay(overlay) {
  if (!overlay || overlay !== historyLoadOverlay) return;
  // Keep the cover in place through the scroll and one rendered frame so the
  // user never sees the transcript jump from its first message to the bottom.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (overlay !== historyLoadOverlay) return;
    overlay.classList.add('opacity-0');
    setTimeout(() => {
      if (overlay === historyLoadOverlay) historyLoadOverlay = null;
      overlay.remove();
    }, 160);
  }));
}

const HISTORY_INITIAL_MESSAGES = 12;

function findHistoryPageStart(messages, endIndex, count = HISTORY_INITIAL_MESSAGES) {
  let startIndex = Math.max(0, endIndex - count);
  // Prefer starting on a user turn so a reply is never shown without its question.
  while (startIndex > 0 && messages[startIndex].role !== 'user') startIndex -= 1;
  return startIndex;
}

function addLoadEarlierSentinel(state) {
  if (!state || state.startIndex <= 0 || state.renderVersion !== historyRenderVersion) return;
  if (historyLoadEarlierObserver) historyLoadEarlierObserver.disconnect();
  const sentinel = document.createElement('div');
  sentinel.className = 'history-load-earlier-sentinel w-full max-w-2xl mx-auto h-8 flex items-center justify-center text-[10px] text-slate-500';
  sentinel.textContent = '向上滑動以載入更早訊息';
  messagesContainer.prepend(sentinel);

  let loading = false;
  const loadEarlier = async () => {
    if (loading || state.renderVersion !== historyRenderVersion || currentConversationId !== state.convId) return;
    loading = true;
    sentinel.textContent = '正在載入更早訊息…';
    if (historyLoadEarlierObserver) historyLoadEarlierObserver.disconnect();

    const previousStart = state.startIndex;
    const nextStart = findHistoryPageStart(state.messages, previousStart);
    const fragment = document.createDocumentFragment();
    const rendered = await renderHistoryMessages(state.messages, state.convId, state.renderVersion, {
      startIndex: nextStart,
      endIndex: previousStart,
      container: fragment,
      scrollOnComplete: false
    });
    if (!rendered || state.renderVersion !== historyRenderVersion || currentConversationId !== state.convId) return;

    const previousHeight = messagesContainer.scrollHeight;
    const previousTop = messagesContainer.scrollTop;
    sentinel.remove();
    messagesContainer.prepend(fragment);
    messagesContainer.scrollTop = previousTop + (messagesContainer.scrollHeight - previousHeight);
    state.startIndex = nextStart;
    const heightBeforeSentinel = messagesContainer.scrollHeight;
    const topBeforeSentinel = messagesContainer.scrollTop;
    addLoadEarlierSentinel(state);
    messagesContainer.scrollTop = topBeforeSentinel + (messagesContainer.scrollHeight - heightBeforeSentinel);
  };

  if (typeof IntersectionObserver === 'undefined') return;
  historyLoadEarlierObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) loadEarlier();
  }, { root: messagesContainer, rootMargin: '160px 0px 0px 0px', threshold: 0 });
  historyLoadEarlierObserver.observe(sentinel);
}

function renderHistoryMessages(messages, convId, renderVersion, options = {}) {
  const startIndex = options.startIndex || 0;
  const endIndex = options.endIndex ?? messages.length;
  const targetContainer = options.container || messagesContainer;
  const scrollOnComplete = options.scrollOnComplete !== false;
  const batchSize = 4;
  let nextUserTurn = messages.slice(0, startIndex).filter(message => message.role === 'user').length;
  const entries = messages.slice(startIndex, endIndex).map((message, index) => ({
    message,
    userTurnIndex: message.role === 'user' ? nextUserTurn++ : null,
    absoluteIndex: startIndex + index
  }));
  const latestAssistantIndex = messages.findLastIndex(message => message.role === 'assistant');
  let index = 0;

  return new Promise(resolve => {
    const schedule = window.requestAnimationFrame || (callback => setTimeout(callback, 0));
    const renderBatch = () => {
      if (renderVersion !== historyRenderVersion || currentConversationId !== convId) {
        resolve(false);
        return;
      }

      const end = Math.min(index + batchSize, entries.length);
      for (; index < end; index += 1) {
        const { message, userTurnIndex, absoluteIndex } = entries[index];
        if (message.role === 'checkpoint') {
          const divider = buildCheckpointDividerHtml(message.content, message.timestamp);
          targetContainer.appendChild(divider);
          if (typeof enhanceCodeBlocks === 'function') enhanceCodeBlocks(divider);
          continue;
        }
        const isBtw = message.role === 'assistant' && absoluteIndex > 0 && /^\s*\/btw\b/i.test(messages[absoluteIndex - 1].content || '');
        appendMessage(message.role, message.content, message.timestamp, message.tools || [], message.thinking || '', isBtw, {
          lazyTools: message.role === 'assistant',
          expandResult: absoluteIndex === latestAssistantIndex,
          historyExecutionFallback: message.role === 'assistant',
          turnResult: message.turn_result || null,
          deferScroll: true,
          userTurnIndex,
          container: targetContainer
        });
      }

      if (index < entries.length) {
        schedule(renderBatch);
      } else {
        if (scrollOnComplete) scrollToBottom(true);
        resolve(true);
      }
    };
    schedule(renderBatch);
  });
}

const conversationTabsElement = document.getElementById('conversation-tabs');
const conversationTabNewButton = document.getElementById('conversation-tab-new');
const conversationTabHistoryButton = document.getElementById('conversation-tab-history');
const MAX_OPEN_CONVERSATION_TABS = 8;
let initialConversationDraftRestored = false;

function conversationTabsStorageKey(roleId = currentStreamRoleId()) {
  return `crew_open_conversation_tabs:${encodeURIComponent(String(roleId || 'role-general'))}`;
}

function conversationDraftsStorageKey(roleId = currentStreamRoleId()) {
  return `crew_conversation_drafts:${encodeURIComponent(String(roleId || 'role-general'))}`;
}

function conversationUnreadStorageKey(roleId = currentStreamRoleId()) {
  return `crew_conversation_unread:${encodeURIComponent(String(roleId || 'role-general'))}`;
}

function readUnreadConversations(roleId = currentStreamRoleId()) {
  try {
    const value = JSON.parse(localStorage.getItem(conversationUnreadStorageKey(roleId)) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (_) { return {}; }
}

function setConversationUnread(provider, conversationId, unread, roleId = currentStreamRoleId()) {
  if (!conversationId) return;
  const statuses = readUnreadConversations(roleId);
  const key = conversationDraftKey(provider, conversationId);
  if (unread) statuses[key] = Date.now();
  else delete statuses[key];
  localStorage.setItem(conversationUnreadStorageKey(roleId), JSON.stringify(statuses));
}

function conversationDraftKey(provider, conversationId) {
  return `${String(provider || '')}:${conversationId || '__new__'}`;
}

function readConversationDrafts(roleId = currentStreamRoleId()) {
  try {
    const value = JSON.parse(localStorage.getItem(conversationDraftsStorageKey(roleId)) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (_) { return {}; }
}

function saveCurrentConversationDraft() {
  if (!promptInput) return;
  const roleId = currentStreamRoleId();
  const drafts = readConversationDrafts(roleId);
  const key = conversationDraftKey(currentProvider, currentConversationId);
  const text = String(promptInput.value || '');
  if (!text && !uploadedImagePath) delete drafts[key];
  else drafts[key] = { text, imagePath: uploadedImagePath || null, updatedAt: Date.now() };
  localStorage.setItem(conversationDraftsStorageKey(roleId), JSON.stringify(drafts));
}

function restoreConversationDraft(provider, conversationId) {
  if (!promptInput) return;
  const draft = readConversationDrafts()[conversationDraftKey(provider, conversationId)];
  promptInput.value = String(draft?.text || '');
  promptInput.style.height = 'auto';
  promptInput.dispatchEvent(new Event('input', { bubbles: true }));
  if (draft?.imagePath && typeof window.attachExistingImagePath === 'function') {
    const imageUrl = new URL(`/api/image?path=${encodeURIComponent(draft.imagePath)}`, window.location.origin).href;
    window.attachExistingImagePath(draft.imagePath, imageUrl);
  } else {
    uploadedImagePath = null;
    if (imagePreviewContainer) imagePreviewContainer.classList.add('hidden');
  }
  updateSendButtonMode?.();
}

promptInput?.addEventListener('input', saveCurrentConversationDraft);

function readOpenConversationTabs(roleId = currentStreamRoleId()) {
  try {
    const parsed = JSON.parse(localStorage.getItem(conversationTabsStorageKey(roleId)) || '[]');
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(tab => tab && typeof tab.provider === 'string' &&
      (tab.id === null || typeof tab.id === 'string'));
    return valid.length > MAX_OPEN_CONVERSATION_TABS
      ? [valid[0], ...valid.slice(-(MAX_OPEN_CONVERSATION_TABS - 1))]
      : valid;
  } catch (_) { return []; }
}

function saveOpenConversationTabs(tabs, roleId = currentStreamRoleId()) {
  const unique = [];
  const seen = new Set();
  for (const tab of tabs || []) {
    if (!tab || typeof tab.provider !== 'string' ||
        (tab.id !== null && typeof tab.id !== 'string')) continue;
    const key = `${tab.provider}:${tab.id || '__new__'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ provider: tab.provider, id: tab.id || null,
      title: String(tab.title || (tab.id ? '對話' : '新對話')).slice(0, 120) });
  }
  const bounded = unique.length > MAX_OPEN_CONVERSATION_TABS
    ? [unique[0], ...unique.slice(-(MAX_OPEN_CONVERSATION_TABS - 1))]
    : unique;
  localStorage.setItem(conversationTabsStorageKey(roleId), JSON.stringify(bounded));
}

function rememberConversationTab(provider = currentProvider, id = currentConversationId, title = headerTitle?.textContent, replacePendingNew = false) {
  const tabs = readOpenConversationTabs();
  const key = `${provider}:${id || '__new__'}`;
  let existing = tabs.findIndex(tab => `${tab.provider}:${tab.id || '__new__'}` === key);
  if (existing < 0 && id && replacePendingNew) {
    existing = tabs.findIndex(tab => tab.provider === provider && !tab.id);
  }
  const tab = { provider, id: id || null, title: String(title || (id ? '對話' : '新對話')).slice(0, 120) };
  if (existing >= 0) tabs[existing] = tab;
  else tabs.push(tab);
  saveOpenConversationTabs(tabs);
  return tab;
}

function renderConversationTabs() {
  if (!conversationTabsElement) return;
  const roleId = currentStreamRoleId();
  const activeTab = rememberConversationTab(currentProvider, currentConversationId, headerTitle?.textContent);
  const activeKey = `${activeTab.provider}:${activeTab.id || '__new__'}`;
  const visibleTabs = readOpenConversationTabs(roleId);
  const drafts = readConversationDrafts(roleId);
  const unread = readUnreadConversations(roleId);
  conversationTabsElement.replaceChildren();

  visibleTabs.forEach((tab, index) => {
    const key = `${tab.provider}:${tab.id || '__new__'}`;
    const wrapper = document.createElement('div');
    wrapper.className = 'conversation-tab-wrap';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'conversation-tab';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(key === activeKey));
    button.dataset.provider = tab.provider;
    button.dataset.conversationId = tab.id || '';
    button.title = tab.title;
    const label = document.createElement('span');
    label.className = 'conversation-tab-label';
    const kind = document.createElement('span');
    kind.className = 'conversation-tab-kind';
    kind.textContent = index === 0 ? '主' : '副';
    kind.setAttribute('aria-hidden', 'true');
    label.textContent = tab.title || (tab.id ? '對話' : '新對話');
    button.appendChild(kind);
    button.appendChild(label);
    const activeStream = getActiveRoleStreamForConversation(roleId, tab.provider, tab.id);
    if (activeStream && activeStream.provider === tab.provider &&
        (activeStream.conversationId || null) === (tab.id || null)) {
      const activity = document.createElement('span');
      activity.className = 'h-1.5 w-1.5 shrink-0 rounded-full bg-teal-300 animate-pulse';
      activity.setAttribute('aria-label', '回覆中');
      button.appendChild(activity);
    } else if (unread[conversationDraftKey(tab.provider, tab.id)]) {
      const status = document.createElement('span');
      status.className = 'conversation-tab-status conversation-tab-unread';
      status.textContent = '新回覆';
      button.appendChild(status);
    } else if (drafts[conversationDraftKey(tab.provider, tab.id)] &&
        (drafts[conversationDraftKey(tab.provider, tab.id)].text || drafts[conversationDraftKey(tab.provider, tab.id)].imagePath)) {
      const status = document.createElement('span');
      status.className = 'conversation-tab-status';
      status.textContent = '草稿';
      button.appendChild(status);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'conversation-tab-close';
    close.setAttribute('aria-label', `關閉${tab.title || '對話'}分頁，不刪除紀錄`);
    close.textContent = '×';
    close.addEventListener('click', event => {
      event.stopPropagation();
      closeConversationTab(tab);
    });
    button.addEventListener('click', () => activateConversationTab(tab));
    wrapper.append(button, close);
    conversationTabsElement.appendChild(wrapper);
  });
  if (conversationTabNewButton) {
    conversationTabNewButton.disabled = false;
    conversationTabNewButton.title = hasActiveRoleStream(roleId)
      ? '先開副對話並保留草稿；目前回覆結束後即可送出' : '開啟副對話';
    conversationTabNewButton.setAttribute('aria-label', '開啟副對話');
  }
  if (conversationTabHistoryButton) {
    conversationTabHistoryButton.onclick = () => window.showRoleHistoryView?.(roleId);
  }
  if (!initialConversationDraftRestored && promptInput && !promptInput.value && !uploadedImagePath) {
    restoreConversationDraft(currentProvider, currentConversationId);
    initialConversationDraftRestored = true;
  }
}

async function activateConversationTab(tab, { skipRemember = false } = {}) {
  if (!tab) return false;
  if (!tab.id) return openNewConversationTab({ reuseCurrent: true, provider: tab.provider, skipRemember });
  if (tab.provider === currentProvider && tab.id === currentConversationId) return true;
  setConversationUnread(tab.provider, tab.id, false);
  saveCurrentConversationDraft();
  if (!skipRemember) rememberConversationTab();
  const roleId = currentStreamRoleId();
  if (tab.provider !== currentProvider) {
    const changed = await window.selectProvider?.(tab.provider, {
      preserveActiveStream: true, activateConversation: false, restoreConversation: false,
      expectedRoleId: roleId, preserveRoleId: roleId
    });
    if (!changed) return false;
  }
  const opened = await window.openCrewConversation?.(tab.provider, tab.id, { expectedRoleId: roleId });
  if (opened) {
    restoreConversationDraft(tab.provider, tab.id);
    renderConversationTabs();
  }
  return Boolean(opened);
}

async function openNewConversationTab({ reuseCurrent = false, provider = currentProvider, skipRemember = false } = {}) {
  const roleId = currentStreamRoleId();
  saveCurrentConversationDraft();
  if (!skipRemember) rememberConversationTab();
  if (provider !== currentProvider) {
    const changed = await window.selectProvider?.(provider, {
      preserveActiveStream: true, activateConversation: false, restoreConversation: false,
      expectedRoleId: roleId, preserveRoleId: roleId
    });
    if (!changed) return false;
  }
  const tabs = readOpenConversationTabs(roleId);
  const existing = tabs.find(tab => tab.provider === provider && !tab.id);
  if (!existing || !reuseCurrent) tabs.push({ provider, id: null, title: '新對話' });
  saveOpenConversationTabs(tabs, roleId);
  currentConversationId = null;
  localStorage.setItem(activeConversationStorageKey(), '__new__');
  if (messagesContainer) {
    messagesContainer.innerHTML = '';
    appendMessage('assistant', '今天想先做什麼？');
  }
  if (headerTitle) headerTitle.textContent = '新對話';
  if (typeof updateContextPill === 'function') updateContextPill(null);
  restoreConversationDraft(provider, null);
  renderConversationTabs();
  promptInput?.focus();
  return true;
}

function closeConversationTab(tab) {
  const roleId = currentStreamRoleId();
  const running = getActiveRoleStreamForConversation(roleId, tab.provider, tab.id);
  if (running && running.provider === tab.provider &&
      (running.conversationId || null) === (tab.id || null)) {
    window.showContextToast?.('這條對話仍在回覆；完成後再關閉它的分頁。');
    return;
  }
  const tabs = readOpenConversationTabs(roleId);
  const key = `${tab.provider}:${tab.id || '__new__'}`;
  const nextTabs = tabs.filter(item => `${item.provider}:${item.id || '__new__'}` !== key);
  if (tab.provider === currentProvider && (tab.id || null) === (currentConversationId || null)) {
    saveCurrentConversationDraft();
    const next = nextTabs.at(-1);
    if (!next && hasActiveRoleStream(roleId)) {
      window.showContextToast?.('其他對話仍在回覆，先保留目前分頁。');
      return;
    }
    saveOpenConversationTabs(nextTabs, roleId);
    if (next) {
      activateConversationTab(next, { skipRemember: true }).then(() => {
        saveOpenConversationTabs(nextTabs, roleId);
        renderConversationTabs();
      });
    }
    else openNewConversationTab({ reuseCurrent: true, skipRemember: true });
    return;
  }
  saveOpenConversationTabs(nextTabs, roleId);
  renderConversationTabs();
}

conversationTabNewButton?.addEventListener('click', () => openNewConversationTab());
conversationTabHistoryButton?.addEventListener('click', () => window.showRoleHistoryView?.(currentStreamRoleId()));
window.renderConversationTabs = renderConversationTabs;

// Load History for a Conversation
let roleActivationTask = Promise.resolve();
async function loadConversationHistory(convId, { preserveComposer = false, preserveCrewHome = false, activate = false, expectedRoleId = null } = {}) {
  if (typeof window.isLiveSessionActive === 'function' && window.isLiveSessionActive()) {
    alert('🎙️ 目前仍在語音通話中，請先按紅色掛斷，完成備忘錄保存後再切換歷史對話。');
    return false;
  }
  // A previous load of this same conversation may still be polling a
  // background response. It must not append into a newer history render.
  stopBackgroundHistoryPoll();
  const renderVersion = ++historyRenderVersion;
  const historyProvider = currentProvider;
  const previousConversationId = currentConversationId;
  rememberConversationTab(historyProvider, previousConversationId, headerTitle?.textContent);
  if (previousConversationId !== convId) {
    const previousStream = getActiveRoleStreamForConversation(
      currentStreamRoleId(), historyProvider, previousConversationId
    );
    if (previousStream && messagesContainer?.childNodes?.length) {
      const key = conversationStreamKey(currentStreamRoleId(), historyProvider, previousConversationId);
      const fragment = document.createDocumentFragment();
      while (messagesContainer.firstChild) fragment.appendChild(messagesContainer.firstChild);
      liveConversationViewCache.set(key, { fragment, title: headerTitle?.textContent || '對話' });
    }
  }
  const historyRequestedAt = Date.now();
  const isCurrentHistory = () => renderVersion === historyRenderVersion
    && currentConversationId === convId && currentProvider === historyProvider;
  const historyQuery = `id=${encodeURIComponent(convId)}&provider=${encodeURIComponent(historyProvider)}`;
  const loadOverlay = showHistoryLoadOverlay();
  historyPageState = null;
  // Do not abort another conversation's stream. Its detached DOM can finish
  // safely in the background and its persisted history will be available when
  // the user returns; the guards inside sendMessage prevent cross-rendering.

  currentConversationId = convId;
  localStorage.setItem(activeConversationStorageKey(), convId);
  revokeAllBlobUrls();
  messagesContainer.innerHTML = '<div class="p-5 text-center text-xs text-slate-400 animate-pulse">正在載入對話紀錄…</div>';
  if (!preserveCrewHome) toggleDrawer(false);

  // 🎯 Instantly sync workspace & role from cachedConversations if available so there is 0ms window for cross-session pollution!
  if (Array.isArray(cachedConversations)) {
    const cached = cachedConversations.find(c => c.id === convId && c.provider === historyProvider);
    if (cached && (!expectedRoleId || cached.roleId === expectedRoleId)) {
      if (cached.roleId && typeof window.setConversationRoleDirect === 'function') {
        window.setConversationRoleDirect(cached.roleId, null, cached.workspace);
      } else if (cached.crewMemberId && typeof window.setConversationCrewMemberDirect === 'function') {
        window.setConversationCrewMemberDirect(cached.crewMemberId, cached.workspace);
      } else if (cached.workspace && typeof window.setConversationWorkspaceDirect === 'function') {
        window.setConversationWorkspaceDirect(cached.workspace);
      }
    }
  }

  // 🔄 Reset input box and Send/Stop button to initial idle state
  if (!preserveComposer) {
    if (promptInput) {
      promptInput.value = '';
      promptInput.style.height = 'auto';
    }
    uploadedImagePath = null;
    if (cameraInput) cameraInput.value = '';
    if (typeof attachInput !== 'undefined' && attachInput) attachInput.value = '';
    if (imagePreviewContainer) imagePreviewContainer.classList.add('hidden');
  }
  setStreamingState(false);

  try {
    const res = await fetch(`/api/history?${historyQuery}`);
    const data = await res.json();
    if (!isCurrentHistory()) return false;
    if (!res.ok) throw new Error(data.error || '無法載入對話紀錄');
    if (expectedRoleId && data.conversation_settings?.roleId &&
        data.conversation_settings.roleId !== expectedRoleId) {
      throw new Error('此對話實際屬於其他 Role；請從全部工作紀錄開啟。');
    }
    // Only explicit navigation changes the Role's routing. Background reloads
    // and silent recovery must never activate a conversation.
    if (activate && data.conversation_settings?.roleId) {
      roleActivationTask = roleActivationTask.catch(() => {}).then(async () => {
        if (!isCurrentHistory()) return false;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        try {
          const activation = await fetch('/api/role-runtime', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
            body: JSON.stringify({ action: 'activate', role_id: data.conversation_settings.roleId,
              provider: historyProvider, conversation_id: convId })
          });
          if (!activation.ok) {
            const detail = await activation.json().catch(() => ({}));
            console.warn('[Role navigation]', detail.error || 'Role activation unavailable');
          }
        } finally { clearTimeout(timeout); }
      });
      await roleActivationTask;
      if (!isCurrentHistory()) return false;
    }

    // Conversations own their model choice. Restore it before rendering so the
    // header and the next message always agree with this thread.
    if (typeof window.applyConversationSettings === 'function') {
      window.applyConversationSettings(data.conversation_settings || { provider: currentProvider, workspace: '/data/data/com.termux/files/home' });
    }
    
    // 🧠 Provider total + Crew heuristic attribution.
    if (data.context_health || data.context_stats) {
      updateContextPill(data.context_stats || null, data.context_health || null, data.auto_compact || null);
    } else {
      updateContextPill(null, null);
    }

    // ⏳ Re-evaluate queue capsule visibility for this specific conversation
    renderQueuedMessageCapsule();

    if (data.messages && data.messages.length > 0) {
      const firstUserMsg = data.messages.find(m => m.role === 'user');
      if (headerTitle) {
        if (data.title) {
          headerTitle.textContent = data.title;
        } else {
          headerTitle.textContent = (firstUserMsg && firstUserMsg.content) ? firstUserMsg.content.slice(0, 18) : '對話紀錄';
        }
      }
      messagesContainer.innerHTML = '';
      const pageState = {
        messages: data.messages,
        convId,
        renderVersion,
        startIndex: findHistoryPageStart(data.messages, data.messages.length)
      };
      historyPageState = pageState;
      const rendered = await renderHistoryMessages(data.messages, convId, renderVersion, {
        startIndex: pageState.startIndex
      });
      if (!rendered) return false;
      addLoadEarlierSentinel(pageState);
      scrollToBottom(true);
    } else {
      if (headerTitle) headerTitle.textContent = data.title || '新對話';
      appendMessage('assistant', '你好！已為你開啟此對話。有什麼可以幫你的？');
    }

    hideHistoryLoadOverlay(loadOverlay);

    const activeStream = getActiveRoleStreamForConversation(currentStreamRoleId(), historyProvider, convId);
    const liveViewKey = conversationStreamKey(currentStreamRoleId(), historyProvider, convId);
    const cachedLiveView = liveConversationViewCache.get(liveViewKey);
    if (activeStream && cachedLiveView) {
      messagesContainer.replaceChildren(cachedLiveView.fragment);
      if (headerTitle) headerTitle.textContent = cachedLiveView.title;
      liveConversationViewCache.delete(liveViewKey);
      scrollToBottom(true);
    }

    void monitorBackgroundHistory({ convId, provider: historyProvider, isCurrentHistory, historyRequestedAt });
    renderConversationTabs();
    return true;

  } catch (err) {
    console.error(err);
    if (!isCurrentHistory()) return false;
    currentConversationId = previousConversationId;
    if (previousConversationId) localStorage.setItem(activeConversationStorageKey(), previousConversationId);
    else localStorage.setItem(activeConversationStorageKey(), '__new__');
    messagesContainer.innerHTML = `<div class="p-4 text-center text-xs text-rose-400">載入歷史對話失敗：${escapeHtml(err.message)}</div>`;
    return false;
  } finally {
    // Startup/provider changes can make this load stale and return early.
    // Always release its overlay so the WebView cannot stay covered forever.
    hideHistoryLoadOverlay(loadOverlay);
  }
}

// The drawer is normally closed while a turn is running. Defer its two
// provider-wide filesystem scans until the user opens it, and share concurrent
// callers so completion/title updates cannot start duplicate scans.
let conversationListRequest = null;
let conversationProviderErrors = [];

function isConversationDrawerVisible() {
  // Crew Home is no longer a Drawer. Scan provider histories only while the
  // roster or the explicit history sheet is visible (or when force is requested).
  return document.body?.dataset?.primaryTab === 'crew' ||
    Boolean(document.getElementById('role-history-modal') &&
      !document.getElementById('role-history-modal').classList.contains('hidden'));
}

async function loadConversations({ force = false } = {}) {
  if (!convList) return [];
  if (!force && !isConversationDrawerVisible()) {
    return cachedConversations;
  }
  if (conversationListRequest) return conversationListRequest;

  conversationListRequest = (async () => {
    try {
      const providerIds = availableProviders.filter(provider => provider.capabilities?.history !== false).map(provider => provider.id);
      const results = await Promise.all(providerIds.map(async provider => {
        try {
          const response = await fetch('/api/conversations?provider=' + encodeURIComponent(provider));
          if (!response.ok) throw new Error('HTTP ' + response.status);
          const data = await response.json();
          if (!Array.isArray(data.conversations)) throw new Error('Invalid conversation list');
          return { provider, conversations: data.conversations.map(conversation => ({ ...conversation, provider })) };
        } catch (error) {
          console.warn('[Role History] Failed to read ' + provider, error.message);
          return { provider, error: error.message, conversations: null };
        }
      }));
      conversationProviderErrors = results.filter(item => item.conversations === null).map(item => item.provider);
      const failed = new Set(conversationProviderErrors);
      const retained = cachedConversations.filter(conversation => failed.has(conversation.provider));
      const fetched = results.flatMap(item => item.conversations || []);
      cachedConversations = [...fetched, ...retained].sort(compareConversationsStable);
      renderConversationItems(cachedConversations);
      window.renderRoleNavigation?.();
      return cachedConversations;
    } catch (err) {
      console.error('Failed to load conversations:', err);
      conversationProviderErrors = availableProviders.map(provider => provider.id);
      renderConversationItems(cachedConversations);
      return cachedConversations;
    } finally {
      conversationListRequest = null;
    }
  })();
  return conversationListRequest;
}

let cachedConversations = [];
const UNASSIGNED_WORKSPACE = '__crew-pocket-unassigned-workspace__';

function compareConversationsStable(a, b) {
  const updatedDiff = Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
  return updatedDiff
    || (a.title || '').localeCompare(b.title || '', 'zh-TW')
    || String(a.id || '').localeCompare(String(b.id || ''));
}

function getRoleConversations(roleId, conversations = cachedConversations) {
  const targetRoleId = String(roleId || DEFAULT_ROLE_ID);
  return (conversations || [])
    .filter(conversation => targetRoleId === '__all__' ||
      String(conversation.roleId || DEFAULT_ROLE_ID) === targetRoleId)
    .slice()
    .sort(compareConversationsStable);
}

window.getLatestConversationForRole = function(roleId) {
  return getRoleConversations(roleId)[0] || null;
};

window.getCachedConversations = function() {
  return cachedConversations.slice();
};
window.getConversationHistoryLoadErrors = () => conversationProviderErrors.slice();

function conversationWorkspaceLabel(workspace) {
  if (!workspace || workspace === UNASSIGNED_WORKSPACE) return '未指定';
  if (workspace === '/data/data/com.termux/files/home') return 'Home';
  return String(workspace).split('/').filter(Boolean).pop() || '未指定';
}

window.renderCrewHistoryFromCache = function() {
  renderConversationItems(cachedConversations);
};

function renderConversationItems(conversations) {
  if (!convList) return;
  convList.innerHTML = '';

  const historyRoleId = window.getCrewHistoryRoleId?.();
  const activeRoleId = historyRoleId || (typeof window.getCurrentRoleId === 'function'
    ? window.getCurrentRoleId()
    : DEFAULT_ROLE_ID);
  const filtered = getRoleConversations(activeRoleId, conversations);

  if (conversationProviderErrors.length) {
    const warning = document.createElement('div');
    warning.className = 'p-3 text-xs text-amber-300 bg-amber-950/30 border border-amber-700/40 rounded-xl mb-2';
    warning.textContent = '部分對話紀錄暫時無法讀取（' + conversationProviderErrors.join(', ') +
      '）。已保留先前載入的資料，請稍後重試。';
    const retry = document.createElement('button');
    retry.type = 'button'; retry.className = 'ml-2 underline';
    retry.textContent = '重試';
    retry.addEventListener('click', () => { void loadConversations({ force: true }); });
    warning.appendChild(retry);
    convList.appendChild(warning);
  }
  if (filtered.length === 0) {
    const note = document.createElement('div');
    note.className = 'p-6 text-center text-xs text-slate-400';
    note.textContent = conversationProviderErrors.length
      ? '尚無可顯示的紀錄；部分 Provider 無法讀取，不能確定是否真的沒有歷史。'
      : (activeRoleId === '__all__' ? '目前沒有工作紀錄' : '這個 Role 還沒有工作紀錄。可切換「查看全部工作紀錄」尋找舊對話。');
    convList.appendChild(note);
    return;
  }

  const groupedByWorkspace = new Map();
  filtered.forEach(conv => {
    const workspace = conv.workspace || UNASSIGNED_WORKSPACE;
    if (!groupedByWorkspace.has(workspace)) groupedByWorkspace.set(workspace, []);
    groupedByWorkspace.get(workspace).push(conv);
  });
  const workspaceGroups = [...groupedByWorkspace.entries()]
    .map(([workspace, items]) => ({
      workspace,
      label: workspace === UNASSIGNED_WORKSPACE
        ? '未指定工作區'
        : (workspace === '/data/data/com.termux/files/home' ? 'Home' : workspace.split('/').filter(Boolean).pop()),
      items: items.sort(compareConversationsStable)
    }))
    .sort((a, b) => {
      const aUnassigned = a.workspace === UNASSIGNED_WORKSPACE;
      const bUnassigned = b.workspace === UNASSIGNED_WORKSPACE;
      if (aUnassigned !== bUnassigned) return aUnassigned ? 1 : -1;
      return a.label.localeCompare(b.label, 'zh-TW')
        || String(a.workspace || '').localeCompare(String(b.workspace || ''));
    });

  const visibleWorkspaceGroups = workspaceGroups;

  if (visibleWorkspaceGroups.length === 0) {
    convList.innerHTML = '<div class="p-4 text-center text-xs text-slate-500">這個 Role 還沒有工作紀錄</div>';
    return;
  }

  visibleWorkspaceGroups.forEach(group => {
    const groupHeader = document.createElement('div');
    groupHeader.className = 'sticky top-0 z-10 flex items-center gap-2 px-1.5 py-1.5 text-[10px] font-semibold text-slate-500 bg-slate-900/95 backdrop-blur border-b border-slate-800/60';
    groupHeader.innerHTML = `<span class="text-xs">${group.workspace === UNASSIGNED_WORKSPACE ? '⚪' : (group.workspace === '/data/data/com.termux/files/home' ? '🏠' : '📁')}</span><span class="truncate">${escapeHtml(group.label)}</span><span class="ml-auto text-[9px] font-mono text-slate-600">${group.items.length}</span>`;
    convList.appendChild(groupHeader);

    group.items.forEach(conv => {
    const conversationProvider = conv.provider || 'antigravity';
    const isCurrent = conv.id === currentConversationId && conversationProvider === currentProvider;
    const conversationProviderConfig = providerConfig(conversationProvider);
    const providerLabel = conversationProviderConfig.shortLabel || conversationProviderConfig.label;
    const providerBadgeClass = conversationProviderConfig.badgeClass || 'bg-slate-500/20 text-slate-300 border-slate-500/40';
    const workspaceLabel = conv.workspace
      ? conversationWorkspaceLabel(conv.workspace)
      : '未指定';
    const wrapper = document.createElement('div');
    wrapper.className = 'swipe-item-wrapper relative overflow-hidden rounded-xl mb-1 select-none transition-all duration-200';
    wrapper.style.maxHeight = '64px';

    const displayTitle = escapeHtml(conv.title);

    wrapper.innerHTML = `
      <!-- Delete background revealed when swiping left -->
      <div class="swipe-delete-bg absolute inset-0 bg-rose-600 text-white flex items-center justify-end px-3.5 text-xs font-semibold rounded-xl select-none">
        <div class="flex items-center gap-1 text-white font-mono">
          <svg class="w-4 h-4 animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
          <span class="text-[11px]">刪除中...</span>
        </div>
      </div>

      <!-- Foreground content card (slides horizontally) -->
      <div class="swipe-item-content relative z-10 px-2.5 py-2 rounded-xl cursor-pointer flex items-center justify-between text-xs transition-transform duration-75 touch-pan-y ${
        isCurrent ? 'bg-indigo-950 text-indigo-200 border border-indigo-500/60 shadow-md' : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
      }">
        <div class="flex flex-col truncate min-w-0 flex-1 pointer-events-none pr-1 gap-0.5">
          <div class="flex items-center gap-1.5 truncate">
            <span class="truncate font-medium">${displayTitle}</span>
          </div>
          <div class="flex items-center gap-1.5 truncate text-[9px] text-slate-500">
            <span class="px-1 py-0.2 rounded border font-mono shrink-0 ${providerBadgeClass}">${providerLabel}</span>
            <span class="truncate">${activeRoleId === '__all__'
              ? (conv.roleAssignment === 'unassigned' ? '未歸屬 / General' :
                (window.getCrewCockpitSnapshot?.()?.roles?.find(role => role.id === conv.roleId)?.name || conv.roleId || 'General'))
              : (isCurrent && isStreaming ? '● 回覆中' : (workspaceLabel || '未指定工作區'))}</span>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0 ml-1">
          ${isCurrent ? '<span class="text-[9px] px-1.5 py-0.2 rounded-full bg-indigo-900 text-indigo-200 border border-indigo-500/60 font-mono shrink-0">目前</span>' : ''}
        </div>
      </div>
    `;

    const contentEl = wrapper.querySelector('.swipe-item-content');

    // Swipe Gesture Handling
    let startX = 0;
    let startY = 0;
    let currentDiffX = 0;
    let isSwiping = false;
    let isVerticalScroll = false;
    let isDeleted = false;
    let longPressTimer = null;
    let longPressTriggered = false;
    let suppressClickUntil = 0;

    const cancelLongPress = () => {
      if (longPressTimer) clearTimeout(longPressTimer);
      longPressTimer = null;
    };

    const scheduleLongPressRename = () => {
      cancelLongPress();
      longPressTriggered = false;
      longPressTimer = setTimeout(() => {
        if (isDeleted || isSwiping || isVerticalScroll) return;
        longPressTriggered = true;
        suppressClickUntil = Date.now() + 900;
        if (typeof window.haptic === 'function') window.haptic('medium');
        renameConversationDirect(conv.id, conv.title, conversationProvider);
      }, 520);
    };

    const onTouchStart = (clientX, clientY) => {
      if (isDeleted) return;
      startX = clientX;
      startY = clientY;
      currentDiffX = 0;
      isSwiping = false;
      isVerticalScroll = false;
      wrapper.classList.remove('is-swiping-left');
      contentEl.style.transition = 'none';
      scheduleLongPressRename();
    };

    const onTouchMove = (clientX, clientY) => {
      if (isDeleted) return;
      const diffX = clientX - startX;
      const diffY = clientY - startY;

      if (Math.abs(diffX) > 7 || Math.abs(diffY) > 7) cancelLongPress();

      if (!isSwiping && !isVerticalScroll) {
        if (Math.abs(diffY) > Math.abs(diffX) + 4) {
          isVerticalScroll = true;
          return;
        } else if (Math.abs(diffX) > 8) {
          isSwiping = true;
        }
      }

      if (isVerticalScroll) return;

      if (diffX < 0) {
        currentDiffX = diffX;
        const visualX = diffX < -120 ? -120 + (diffX + 120) * 0.35 : diffX;
        wrapper.classList.toggle('is-swiping-left', diffX < -8);
        contentEl.style.transform = `translateX(${visualX}px)`;
      } else {
        currentDiffX = 0;
        wrapper.classList.remove('is-swiping-left');
        contentEl.style.transform = 'translateX(0px)';
      }
    };

    const onTouchEnd = () => {
      cancelLongPress();
      if (longPressTriggered) {
        longPressTriggered = false;
        currentDiffX = 0;
        contentEl.style.transform = 'translateX(0px)';
        return;
      }
      if (isDeleted || isVerticalScroll) return;

      if (currentDiffX < -75) {
        const title = String(conv.title || conv.preview || '這個對話').trim();
        const confirmed = window.confirm(`確定刪除「${title}」？\n\n此對話將永久移除，無法復原。`);
        if (!confirmed) {
          currentDiffX = 0;
          wrapper.classList.remove('is-swiping-left');
          contentEl.style.transition = 'transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)';
          contentEl.style.transform = 'translateX(0px)';
          return;
        }
        isDeleted = true;
        deleteConversationDirect(conv.id, wrapper, conversationProvider);
      } else {
        wrapper.classList.remove('is-swiping-left');
        contentEl.style.transition = 'transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)';
        contentEl.style.transform = 'translateX(0px)';
      }
    };

    contentEl.addEventListener('touchstart', (e) => {
      onTouchStart(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    contentEl.addEventListener('touchmove', (e) => {
      onTouchMove(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    contentEl.addEventListener('touchend', onTouchEnd, { passive: true });
    contentEl.addEventListener('touchcancel', () => {
      cancelLongPress();
      onTouchEnd();
    }, { passive: true });

    contentEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      onTouchStart(e.clientX, e.clientY);
      const onPointerMove = (moveEvent) => onTouchMove(moveEvent.clientX, moveEvent.clientY);
      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        onTouchEnd();
      };
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    });

    contentEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      renameConversationDirect(conv.id, conv.title, conversationProvider);
    });

    contentEl.title = '點擊開啟 · 長按重新命名 · 左滑刪除';

    contentEl.addEventListener('click', () => {
      if (longPressTriggered || Date.now() < suppressClickUntil) return;
      if (!isDeleted && Math.abs(currentDiffX) < 10) {
        // Browsing another Role's history does not activate it. Selecting a
        // specific Conversation does, before writing the provider's active ID.
        // applyConversationSettings otherwise defaults a missing roleId to General.
        window.applyConversationSettings({
          provider: conversationProvider,
          roleId: conv.roleId || DEFAULT_ROLE_ID,
          workspace: conv.workspace,
          model: conv.model,
          effort: conv.effort,
          loadingModel: !conv.model
        });
        const open = typeof window.openCrewConversation === 'function'
          ? window.openCrewConversation(conversationProvider, conv.id)
          : loadConversationHistory(conv.id, { activate: true });
        Promise.resolve(open).then(result => {
          // A Live voice guard returns false. Keep the sheet in that case.
          if (result !== false) window.closeCrewHistory?.();
        }).catch(error => console.warn('[Role History] Open failed:', error));
      }
    });

      convList.appendChild(wrapper);
    });
  });
}

const BTW_QUEUE_LIMIT = 3;
const queuedBtwMessages = [];

function getPromptText() {
  return (promptInput?.value || '')
    .replace(/\[Context:[\s\S]*?(?:\](?:\n\n|\n|$)|$)/gi, '')
    .trim();
}

function isBtwPrompt(text = getPromptText()) {
  return /^\s*\/btw\b/i.test(text);
}

const activeRoleStreamRegistry = new Map();
const liveConversationViewCache = new Map();

function currentStreamRoleId() {
  const roleId = typeof window.getCurrentRoleId === 'function'
    ? window.getCurrentRoleId()
    : 'role-general';
  return String(roleId || 'role-general').trim() || 'role-general';
}

function conversationStreamKey(roleId, provider = currentProvider, conversationId = currentConversationId) {
  return JSON.stringify([String(roleId || 'role-general'), String(provider || ''), conversationId || '__new__']);
}

function getActiveRoleStreamForConversation(roleId, provider, conversationId) {
  return activeRoleStreamRegistry.get(conversationStreamKey(roleId, provider, conversationId)) || null;
}

function rekeyLiveConversationView(roleId, provider, previousConversationId, nextConversationId) {
  const previousKey = conversationStreamKey(roleId, provider, previousConversationId);
  const cached = liveConversationViewCache.get(previousKey);
  if (!cached) return;
  liveConversationViewCache.delete(previousKey);
  liveConversationViewCache.set(conversationStreamKey(roleId, provider, nextConversationId), cached);
}

function getActiveRoleStream(roleId = currentStreamRoleId()) {
  const key = String(roleId || 'role-general');
  if (key === currentStreamRoleId()) {
    return getActiveRoleStreamForConversation(key, currentProvider, currentConversationId);
  }
  return [...activeRoleStreamRegistry.values()].find(stream => stream.roleId === key) || null;
}

function hasActiveRoleStream(roleId = currentStreamRoleId()) {
  const key = String(roleId || 'role-general');
  return [...activeRoleStreamRegistry.values()].some(stream => stream.roleId === key);
}

function syncActiveRoleStreamingState() {
  const roleId = currentStreamRoleId();
  const activeStream = getActiveRoleStream(roleId);
  isStreaming = Boolean(activeStream);
  currentAbortController = activeStream?.controller || null;
  document.body.classList.toggle('ai-streaming', isStreaming);
  if (typeof updateSendButtonMode === 'function') updateSendButtonMode();
  if (typeof renderQueuedMessageCapsule === 'function') renderQueuedMessageCapsule();
  window.dispatchEvent(new CustomEvent('crew:streaming-state', {
    detail: {
      streaming: isStreaming,
      roleId,
      conversationId: activeStream?.conversationId || currentConversationId || null,
      provider: activeStream?.provider || currentProvider
    }
  }));
  hydrateRoleMessageQueue(roleId).then(() => {
    renderQueuedMessageCapsule();
    updateSendButtonMode();
    if (!isStreaming && currentStreamRoleId() === roleId && !getActiveRoleStream(roleId)) {
      window.setTimeout(flushQueuedBtwMessage, 0);
    }
  }).catch(() => {});
  return activeStream;
}

function registerActiveRoleStream(stream = {}) {
  const roleId = String(stream.roleId || currentStreamRoleId());
  const key = conversationStreamKey(roleId, stream.provider, stream.conversationId);
  const previous = activeRoleStreamRegistry.get(key) || {};
  const next = {
    ...previous,
    ...stream,
    roleId,
    controller: stream.controller === undefined ? (previous.controller || null) : stream.controller,
    source: stream.source || previous.source || 'local'
  };
  activeRoleStreamRegistry.set(key, next);
  if (roleId === currentStreamRoleId()) syncActiveRoleStreamingState();
  return next;
}

function updateActiveRoleStream(roleId, patch = {}, expectedController) {
  const keyRoleId = String(roleId || currentStreamRoleId());
  const entry = arguments.length >= 3
    ? [...activeRoleStreamRegistry.entries()].find(([, stream]) =>
      stream.roleId === keyRoleId && stream.controller === expectedController)
    : [...activeRoleStreamRegistry.entries()].find(([, stream]) => stream === getActiveRoleStream(keyRoleId));
  if (!entry) return null;
  const [oldKey, current] = entry;
  if (!current) return null;
  const next = { ...current, ...patch, roleId: keyRoleId };
  const nextKey = conversationStreamKey(keyRoleId, next.provider, next.conversationId);
  if (oldKey !== nextKey) activeRoleStreamRegistry.delete(oldKey);
  activeRoleStreamRegistry.set(nextKey, next);
  if (current.conversationId !== next.conversationId) {
    rekeyLiveConversationView(keyRoleId, next.provider, current.conversationId, next.conversationId);
  }
  if (keyRoleId === currentStreamRoleId()) syncActiveRoleStreamingState();
  return next;
}

function clearActiveRoleStream(roleId = currentStreamRoleId(), expectedController) {
  const key = String(roleId || currentStreamRoleId());
  const entry = arguments.length >= 2
    ? [...activeRoleStreamRegistry.entries()].find(([, stream]) =>
      stream.roleId === key && stream.controller === expectedController)
    : [...activeRoleStreamRegistry.entries()].find(([streamKey, stream]) =>
      streamKey === conversationStreamKey(key, stream.provider, stream.conversationId));
  const current = entry?.[1] || null;
  if (!current) {
    if (key === currentStreamRoleId()) syncActiveRoleStreamingState();
    return false;
  }
  activeRoleStreamRegistry.delete(entry[0]);
  if (key === currentStreamRoleId()) syncActiveRoleStreamingState();
  return true;
}

function ensureExternalActiveRoleStream({ roleId = currentStreamRoleId(), provider = currentProvider, conversationId = currentConversationId } = {}) {
  const existing = getActiveRoleStreamForConversation(roleId, provider, conversationId);
  if (existing) {
    return updateActiveRoleStream(roleId, {
      provider: provider || existing.provider,
      conversationId: conversationId || existing.conversationId
    }, existing.controller);
  }
  return registerActiveRoleStream({
    roleId,
    controller: null,
    provider,
    conversationId,
    source: 'external',
    startedAt: Date.now()
  });
}

window.getActiveRoleStream = getActiveRoleStream;
window.syncActiveRoleStreamingState = syncActiveRoleStreamingState;
window.clearActiveRoleStream = clearActiveRoleStream;

const queuedMessagesByRole = new Map();
const hydratedRoleQueues = new Set();
const roleQueueHydrationRequests = new Map();

function getQueuedMessagesForRole(roleId = currentStreamRoleId()) {
  return queuedMessagesByRole.get(String(roleId || 'role-general')) || [];
}
function getPendingQueuedMessageForRole(roleId = currentStreamRoleId()) {
  return getQueuedMessagesForRole(roleId)[0] || null;
}
async function hydrateRoleMessageQueue(roleId = currentStreamRoleId(), { force = false } = {}) {
  const key = String(roleId || 'role-general');
  if (!force && hydratedRoleQueues.has(key)) return getQueuedMessagesForRole(key);
  if (roleQueueHydrationRequests.has(key)) return roleQueueHydrationRequests.get(key);
  const request = fetch(`/api/role-queue?role_id=${encodeURIComponent(key)}`, { cache: 'no-store' })
    .then(async response => {
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || '無法讀取 Role queue');
      const messages = Array.isArray(data.messages) ? data.messages.filter(item => item.source !== 'quick-share') : [];
      queuedMessagesByRole.set(key, messages);
      hydratedRoleQueues.add(key);
      return messages;
    })
    .finally(() => roleQueueHydrationRequests.delete(key));
  roleQueueHydrationRequests.set(key, request);
  return request;
}
async function setPendingQueuedMessage(msg) {
  const roleId = currentStreamRoleId();
  const conversationId = currentConversationId || getActiveRoleStream(roleId)?.conversationId || null;
  const response = await fetch('/api/role-queue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'enqueue',
      role_id: roleId,
      provider: currentProvider,
      conversation_id: conversationId,
      text: msg?.text || '',
      image_path: msg?.imagePath || msg?.image_path || null,
      source: msg?.source || 'chat'
    })
  });
  const data = await response.json();
  if (!response.ok || !data.success || !data.message) throw new Error(data.error || '排隊訊息保存失敗');
  const messages = getQueuedMessagesForRole(roleId).filter(item => item.id !== data.message.id);
  messages.push(data.message);
  messages.sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  queuedMessagesByRole.set(roleId, messages);
  hydratedRoleQueues.add(roleId);
  renderQueuedMessageCapsule();
  updateSendButtonMode();
  if (!getActiveRoleStream(roleId)) window.setTimeout(flushQueuedBtwMessage, 0);
  return data.message;
}
async function removePendingQueuedMessage(message, roleId = currentStreamRoleId()) {
  const key = String(roleId || 'role-general');
  if (!message?.id) return null;
  const response = await fetch('/api/role-queue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'remove', role_id: key, message_id: message.id })
  });
  const data = await response.json();
  if (!response.ok || !data.success) throw new Error(data.error || '移除排隊訊息失敗');
  queuedMessagesByRole.set(key, getQueuedMessagesForRole(key).filter(item => item.id !== message.id));
  queuedDeliveryStatusById.delete(message.id);
  queuedMessageDelivery.forget(key, message.id);
  renderQueuedMessageCapsule();
  updateSendButtonMode();
  return data.removed || message;
}
async function clearPendingQueuedMessage(roleId = currentStreamRoleId()) {
  const key = String(roleId || 'role-general');
  const response = await fetch('/api/role-queue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'clear', role_id: key })
  });
  const data = await response.json();
  if (!response.ok || !data.success) throw new Error(data.error || '清除 Role queue 失敗');
  getQueuedMessagesForRole(key).forEach(message => {
    queuedDeliveryStatusById.delete(message.id);
    queuedMessageDelivery.forget(key, message.id);
  });
  queuedMessagesByRole.set(key, []);
  hydratedRoleQueues.add(key);
  renderQueuedMessageCapsule();
  updateSendButtonMode();
  return Number(data.removed || 0);
}
function currentConversationQueuedMessages() {
  return getQueuedMessagesForRole().filter(message =>
    message.conversationId === currentConversationId &&
    message.providerId === currentProvider
  );
}
function renderQueuedMessageCapsule() {
  const capsule = document.getElementById('queued-msg-capsule');
  const preview = document.getElementById('queued-msg-preview');
  if (!capsule) return;
  const messages = currentConversationQueuedMessages();
  const pendingQueuedMessage = messages[0] || null;
  const stateLabel = document.getElementById('queued-msg-status');
  const interruptBtn = document.getElementById('queued-msg-interrupt-btn');
  const state = pendingQueuedMessage ? queuedDeliveryStatusById.get(pendingQueuedMessage.id) : null;
  if (stateLabel) stateLabel.textContent = state?.status === 'failed'
    ? '發送失敗 · 點擊重試'
    : state?.status === 'waiting' ? '等待上一個任務停止…'
    : state?.status === 'sending' ? '正在發送…'
    : '下一則 · 回覆完自動送出';
  if (interruptBtn) interruptBtn.textContent = state?.status === 'failed' ? '重新發送' : '⚡ 立即插話';
  if (pendingQueuedMessage) {
    if (preview) preview.textContent = `${pendingQueuedMessage.text || '圖片訊息'}${messages.length > 1 ? ` · 另有 ${messages.length - 1} 則` : ''}`;
    capsule.classList.remove('hidden');
  } else {
    capsule.classList.add('hidden');
  }
}

function updateBtwQueueStatus() {
  const status = document.getElementById('btw-queue-status');
  if (status) status.classList.add('hidden');
}

// ⚡ While a main response is active, typing text turns the action into "Queue Message" (Amber)
function updateSendButtonMode() {
  if (!sendBtn || !sendIcon || !stopIcon) return;
  const queueIcon = document.getElementById('queue-icon');
  const queueCountBadge = document.getElementById('send-queue-count');
  const srLabel = document.getElementById('send-btn-sr-label');
  const hasInputText = promptInput ? promptInput.value.trim().length > 0 : false;
  const currentQueue = currentConversationQueuedMessages();
  const queuedForCurrentRole = currentQueue.length > 0;
  if (queueCountBadge) {
    queueCountBadge.classList.toggle('hidden', !queuedForCurrentRole);
    queueCountBadge.textContent = queuedForCurrentRole ? String(currentQueue.length) : '';
  }

  sendBtn.classList.remove(
    'bg-indigo-600', 'hover:bg-indigo-500', 'active:bg-indigo-700', 'shadow-indigo-600/30',
    'bg-rose-600', 'hover:bg-rose-500', 'active:bg-rose-700', 'shadow-rose-600/30',
    'bg-amber-600', 'hover:bg-amber-500', 'active:bg-amber-700', 'shadow-amber-600/30',
    'bg-teal-600', 'hover:bg-teal-500', 'active:bg-teal-700', 'shadow-teal-600/30'
  );

  if (isBtwPrompt()) {
    sendBtn.classList.add('bg-teal-600', 'hover:bg-teal-500', 'active:bg-teal-700', 'shadow-teal-600/30');
    sendIcon.classList.remove('hidden');
    stopIcon.classList.add('hidden');
    if (queueIcon) queueIcon.classList.add('hidden');
    sendBtn.title = '⚡ 即時並行快問快答 /btw';
    sendBtn.setAttribute('aria-label', '⚡ 即時並行快問快答 /btw');
    if (srLabel) srLabel.textContent = '即時並行發送';
  } else if (isStreaming && hasInputText) {
    // 📥 User is typing while AI is streaming -> Queue Mode
    sendBtn.classList.add('bg-amber-600', 'hover:bg-amber-500', 'active:bg-amber-700', 'shadow-amber-600/30');
    sendIcon.classList.add('hidden');
    stopIcon.classList.add('hidden');
    if (queueIcon) queueIcon.classList.remove('hidden');
    sendBtn.title = '📥 排隊發送（等 AI 回應完自動送出）';
    sendBtn.setAttribute('aria-label', '📥 排隊發送');
    if (srLabel) srLabel.textContent = '排隊發送';
  } else if (isStreaming) {
    // 🛑 No input text -> Stop / Interrupt active generation
    sendBtn.classList.add('bg-rose-600', 'hover:bg-rose-500', 'active:bg-rose-700', 'shadow-rose-600/30');
    sendIcon.classList.add('hidden');
    stopIcon.classList.remove('hidden');
    if (queueIcon) queueIcon.classList.add('hidden');
    sendBtn.title = '中斷生成';
    sendBtn.setAttribute('aria-label', '中斷生成');
    if (srLabel) srLabel.textContent = '中斷生成';
  } else {
    // 💬 Normal Send Mode
    sendBtn.classList.add('bg-indigo-600', 'hover:bg-indigo-500', 'active:bg-indigo-700', 'shadow-indigo-600/30');
    sendIcon.classList.remove('hidden');
    stopIcon.classList.add('hidden');
    if (queueIcon) queueIcon.classList.add('hidden');
    sendBtn.title = '發送訊息';
    sendBtn.setAttribute('aria-label', '發送訊息');
    if (srLabel) srLabel.textContent = '發送訊息';
  }
}

// ⚡ Instant Concurrent Non-blocking /btw Side-Question (Compatible with both AGY & Codex)
async function sendBtwConcurrentSidecard(customText = null, customImgPath = null) {
  const rawText = customText !== null ? customText : getPromptText();
  const imgPath = customImgPath !== null ? customImgPath : uploadedImagePath;
  if (!rawText && !imgPath) return;

  const cleanQuery = rawText.replace(/^\/btw\b/i, '').trim() || rawText;

  // 1. Clear input bar immediately so user can continue without friction
  promptInput.value = '';
  promptInput.style.height = 'auto';
  uploadedImagePath = null;
  if (cameraInput) cameraInput.value = '';
  if (typeof attachInput !== 'undefined' && attachInput) attachInput.value = '';
  if (imagePreviewContainer) imagePreviewContainer.classList.add('hidden');
  if (slashMenu) slashMenu.classList.add('hidden');
  updateSendButtonMode();
  if (typeof window.haptic === 'function') window.haptic([25, 40]);

  // 2. Append User [💬 順帶一提] Bubble cleanly
  let userDisplay = cleanQuery;
  if (imgPath) userDisplay = `[Uploaded Image: ${imgPath}]\n${userDisplay}`;
  appendMessage('user', userDisplay, undefined, [], '', true);

  // 3. Append Assistant Concurrent BTW Side Card
  const startTs = performance.now();
  const modelObj = availableModels.find(m => m.id === currentModel);
  const modelLabel = modelObj ? modelObj.name : 'AI';

  const btwMsgDiv = document.createElement('div');
  btwMsgDiv.className = 'w-full max-w-2xl mx-auto justify-start min-w-0 btw-side-container my-2';
  btwMsgDiv.innerHTML = `
    <div class="btw-card bg-gradient-to-b from-slate-900 via-slate-900 to-teal-950/40 border border-teal-500/50 text-slate-200 rounded-2xl p-3 sm:p-3.5 text-xs sm:text-sm shadow-lg shadow-teal-950/30 w-full min-w-0 prose">
      <div class="live-status mb-2.5 rounded-2xl bg-gradient-to-b border-teal-500/40 from-slate-900 to-teal-950/40 aurora-glow-box-teal border overflow-hidden shadow-lg select-none">
        <div class="shimmer-bar-teal h-[2px] w-full"></div>
        <div class="p-2 flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="inline-block w-2 h-2 rounded-full bg-teal-400 animate-ping shrink-0"></span>
            <span class="text-[9px] px-1.5 py-0.5 rounded border font-mono font-semibold bg-teal-500/20 text-teal-300 border-teal-500/40 shrink-0">${escapeHtml(modelLabel)}</span>
            <span class="btw-status-text truncate font-medium text-[11px] text-teal-200">💬 順帶一提快問快答中...</span>
          </div>
          <span class="btw-timer font-bold text-[10px] text-slate-300 bg-slate-800/90 px-1.5 py-0.5 rounded border border-slate-700 font-mono">0.0s</span>
        </div>
      </div>
      <div class="btw-content msg-content leading-relaxed min-w-0"><span class="inline-block w-2 h-4 bg-teal-400 animate-pulse"></span></div>
      <div class="btw-response-time mt-2 border-t border-teal-900/60 pt-1.5 text-right text-[10px] text-slate-500 font-mono select-none"></div>
    </div>
  `;
  messagesContainer.appendChild(btwMsgDiv);
  scrollToBottom();

  const contentElem = btwMsgDiv.querySelector('.msg-content');
  const liveStatusElem = btwMsgDiv.querySelector('.live-status');
  const timerElem = btwMsgDiv.querySelector('.btw-timer');
  const responseTimeElem = btwMsgDiv.querySelector('.btw-response-time');

  const timerInterval = setInterval(() => {
    if (timerElem) timerElem.textContent = ((performance.now() - startTs) / 1000).toFixed(1) + 's';
  }, 100);

  const sideAbort = new AbortController();
  let accumulated = '';

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: `/btw ${cleanQuery}`,
        conversation_id: null, // 🌟 Isolate to ephemeral session: NEVER touches or interrupts busy main stream!
        is_btw: true,
        provider: currentProvider,
        model: currentModel,
        effort: 'low', // Fast low reasoning for instant 1s answers across Gemini & Codex
        image_path: imgPath,
        workspace: (typeof currentWorkspace !== 'undefined') ? currentWorkspace : '/data/data/com.termux/files/home',
        role_id: typeof window.getCurrentRoleId === 'function' ? window.getCurrentRoleId() : 'role-general',
        role: 'general',

      }),
      signal: sideAbort.signal
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          try {
            const parsed = JSON.parse(line.slice(6));
            if (parsed.delta) {
              accumulated += parsed.delta;
              contentElem.innerHTML = formatMessageContent(accumulated);
              scrollToBottom();
            } else if (parsed.response) {
              accumulated = parsed.response;
              contentElem.innerHTML = formatMessageContent(accumulated);
            }
          } catch (e) {}
        }
      }
    }
  } catch (err) {
    if (!accumulated) {
      contentElem.innerHTML = `<span class="text-rose-400">⚠️ 快問快答連線中斷: ${escapeHtml(err.message)}</span>`;
    }
  } finally {
    clearInterval(timerInterval);
    if (responseTimeElem) {
      responseTimeElem.textContent = `🕒 回覆時間 ${formatMessageTimestamp()}`;
    }
    if (liveStatusElem) liveStatusElem.style.display = 'none';
    if (accumulated) {
      contentElem.innerHTML = formatMessageContent(accumulated);
      if (typeof enhanceCodeBlocks === 'function') enhanceCodeBlocks(btwMsgDiv);
    }
    if (typeof window.haptic === 'function') window.haptic([20, 30]);
    scrollToBottom();
  }
}

// Queue records remain durable until /api/chat emits an accepted session init.
const queuedDeliveryStatusById = new Map();
const acknowledgedQueuedMessageIds = new Set();
const stoppingRoleStreams = new Set();
const queuedMessageDelivery = window.createQueuedMessageDelivery({
  getScope: () => ({ roleId: currentStreamRoleId(), providerId: currentProvider, conversationId: currentConversationId || null }),
  list: roleId => getQueuedMessagesForRole(roleId).filter(message => !acknowledgedQueuedMessageIds.has(message.id)),
  hydrate: roleId => hydrateRoleMessageQueue(roleId, { force: true }),
  isBusy: roleId => Boolean(getActiveRoleStream(roleId) || stoppingRoleStreams.has(roleId)),
  deliver: message => sendMessage({
    text: message.text,
    imagePath: message.imagePath || null,
    queuedId: message.id,
    queuedRoleId: message.roleId,
    queuedProviderId: message.providerId,
    queuedConversationId: message.conversationId || null
  }),
  onState: (message, status, error) => {
    queuedDeliveryStatusById.set(message.id, { status, error });
    renderQueuedMessageCapsule();
  }
});

function flushQueuedBtwMessage() {
  if (document.getElementById('chat-composer-footer')?.inert) return;
  queuedMessageDelivery.kick(currentStreamRoleId());
}
function clearQueuedBtwMessages() {
  return clearPendingQueuedMessage().catch(error => {
    console.warn('[Role Queue] Clear failed:', error.message);
    return 0;
  });
}
async function sendRoleMessage(payload = {}) {
  const text = String(payload.text || payload.message || '').trim();
  const imagePath = payload.imagePath || payload.image_path || null;
  if (!text && !imagePath) return { success: false, error: '訊息不可為空。' };
  const roleId = currentStreamRoleId();
  const activeStream = getActiveRoleStream(roleId);
  if (activeStream) {
    try {
      const message = await setPendingQueuedMessage({ text, imagePath, source: payload.source || 'external' });
      return {
        success: true,
        status: 'queued',
        roleId,
        conversationId: message.conversationId || activeStream.conversationId || null,
        queueCount: getQueuedMessagesForRole(roleId).length
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }
  Promise.resolve(sendMessage({ text, imagePath })).catch(error => console.warn('[Role Message] Background send failed:', error?.message || error));
  return { success: true, status: 'sent', roleId, conversationId: currentConversationId || null };
}
window.sendRoleMessage = sendRoleMessage;
window.hydrateRoleMessageQueue = hydrateRoleMessageQueue;
window.getRoleQueuedMessages = getQueuedMessagesForRole;
window.retryRoleQueuedMessage = async function({ roleId, messageId, providerId, conversationId } = {}) {
  const targetRoleId = String(roleId || '');
  const targetMessageId = String(messageId || '');
  if (!targetRoleId || !targetMessageId) throw new Error('缺少角色或排隊訊息編號。');
  if (acknowledgedQueuedMessageIds.has(targetMessageId)) {
    await removePendingQueuedMessage({ id: targetMessageId }, targetRoleId);
    acknowledgedQueuedMessageIds.delete(targetMessageId);
    return { success: true, navigated: false, alreadyAccepted: true };
  }
  const messages = await hydrateRoleMessageQueue(targetRoleId, { force: true });
  const message = messages.find(item => item.id === targetMessageId);
  if (!message) throw new Error('這則訊息已不在一般對話佇列中，請重新整理明細。');
  const targetProvider = message.providerId || String(providerId || '');
  const targetConversation = message.conversationId || String(conversationId || '') || null;
  const matchesCurrent = currentStreamRoleId() === targetRoleId
    && currentProvider === targetProvider
    && (currentConversationId || null) === targetConversation;
  let navigated = false;

  if (!matchesCurrent) {
    const currentRoleId = currentStreamRoleId();
    if (getActiveRoleStream(currentRoleId)) {
      throw new Error('目前角色仍有生成中的工作；請等它完成後再切換並重試。');
    }
    if (getActiveRoleStream(targetRoleId)) {
      throw new Error('目標角色仍有生成中的工作；訊息會在工作完成後按序送出。');
    }
    if (promptInput?.value?.trim() || uploadedImagePath) {
      throw new Error('目前輸入框有尚未送出的內容。先送出或清空後，再切換到這則訊息的對話重試。');
    }
    if (!targetConversation) {
      throw new Error('這則訊息沒有記錄原對話；請先切換到該角色的對話後再重試。');
    }
    const opened = await window.openCrewConversation?.(targetProvider, targetConversation, {
      expectedRoleId: targetRoleId
    });
    if (!opened) throw new Error('無法開啟這則訊息所屬的原對話。');
    navigated = true;
  }

  if (currentStreamRoleId() !== targetRoleId || currentProvider !== targetProvider
      || (currentConversationId || null) !== targetConversation) {
    throw new Error('目前對話與排隊訊息不符，沒有重新送出。');
  }
  const queue = getQueuedMessagesForRole(targetRoleId);
  if (queue[0]?.id !== targetMessageId) {
    throw new Error('佇列會依序送出；請先處理最早的等待項目。');
  }
  queuedMessageDelivery.retry(targetRoleId, targetMessageId);
  return { success: true, navigated };
};

// Toggle Send / Stop button appearance & state// Toggle Send / Stop button appearance & state
function setStreamingState(streaming) {
  const roleId = currentStreamRoleId();
  const activeStream = getActiveRoleStream(roleId);
  if (streaming && !activeStream) {
    ensureExternalActiveRoleStream({
      roleId,
      provider: currentProvider,
      conversationId: currentConversationId
    });
    return;
  }
  if (!streaming && activeStream?.source === 'external') {
    clearActiveRoleStream(roleId);
    return;
  }
  syncActiveRoleStreamingState();
}

// Stop active generation
async function stopGeneration() {
  if (typeof streamingTTS !== 'undefined') streamingTTS.stop();

  const roleId = currentStreamRoleId();
  const activeStream = getActiveRoleStream(roleId);
  const targetController = activeStream?.controller || currentAbortController || null;
  const targetProvider = activeStream?.provider || currentProvider;
  const targetConversationId = activeStream?.conversationId || currentConversationId || null;

  // Clearing the visible stream is not a server acknowledgement. Prevent
  // queue draining until the stop request settles; provider locks may outlive it.
  stoppingRoleStreams.add(roleId);
  if (targetController) {
    try { targetController.abort(); } catch (_) {}
  }
  if (activeStream) {
    if (activeStream.controller) clearActiveRoleStream(roleId, activeStream.controller);
    else clearActiveRoleStream(roleId);
  } else {
    syncActiveRoleStreamingState();
  }

  let stopped = false;
  try {
    const response = await fetch('/api/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: targetProvider, conversation_id: targetConversationId })
    });
    const result = await response.json().catch(() => ({}));
    stopped = response.ok && result.success === true;
    if (!stopped) console.warn('[Role Queue] Stop was not confirmed:', result.error || response.status);
  } catch (error) {
    console.warn('[Role Queue] Stop request failed:', error?.message || error);
  } finally {
    stoppingRoleStreams.delete(roleId);
    if (currentStreamRoleId() === roleId) flushQueuedBtwMessage();
  }
  if (typeof window.haptic === 'function') window.haptic('heavy');
  return stopped;
}
window.stopGeneration = stopGeneration;

// Send Message with Live Streaming, Tools Logging, and Abort Support
async function sendMessage(queuedMessage = null) {
  let text = '';
  let imgPath = null;
  const queuedDelivery = queuedMessage && typeof queuedMessage === 'object' && queuedMessage.queuedId
    ? queuedMessage : null;
  let deliveryAccepted = false;
  let deliveryError = null;
  let queuedUserBubble = null;
  let queuedAssistantBubble = null;
  function acceptQueuedDelivery() {
    if (!queuedDelivery || deliveryAccepted) return;
    deliveryAccepted = true;
    acknowledgedQueuedMessageIds.add(queuedDelivery.queuedId);
    queuedUserBubble?.classList.remove('hidden');
    queuedAssistantBubble?.classList.remove('hidden');
    // Remove only after the server has acknowledged that it started the turn.
    removePendingQueuedMessage({ id: queuedDelivery.queuedId }, queuedDelivery.queuedRoleId)
      .then(() => acknowledgedQueuedMessageIds.delete(queuedDelivery.queuedId))
      .catch(error => {
        console.warn('[Role Queue] Accepted turn but ack cleanup failed:', error?.message || error);
        queuedDeliveryStatusById.set(queuedDelivery.queuedId, { status: 'accepted', error: '已送達，等待佇列同步' });
        renderQueuedMessageCapsule();
      });
  }

  if (typeof queuedMessage === 'string') {
    text = queuedMessage.trim();
  } else if (queuedMessage && typeof queuedMessage === 'object') {
    text = (queuedMessage.text || '').trim();
    imgPath = queuedMessage.imagePath || null;
  } else {
    text = getPromptText();
    imgPath = uploadedImagePath;
  }

  if (!text && !imgPath) {
    if (promptInput) {
      promptInput.focus();
      promptInput.classList.add('ring-2', 'ring-indigo-500');
      setTimeout(() => promptInput.classList.remove('ring-2', 'ring-indigo-500'), 300);
    }
    return;
  }
// 🧹 Clear All / Reset Conversation Initialization
async function clearAndResetCurrentConversation(skipConfirm = false) {
  if (isStreaming) {
    await stopGeneration();
  }

  if (!skipConfirm && currentConversationId) {
    const title = headerTitle ? headerTitle.textContent : '當前對話';
    const confirmed = window.confirm(`確定要清空並初始化「${title}」的紀錄嗎？\n\n所有對話歷史將重置，所選工作區與模型設定會完整保留。`);
    if (!confirmed) return false;
  }

  const oldConvId = currentConversationId;
  const targetProvider = currentProvider;

  if (oldConvId) {
    fetch(`/api/conversation?id=${encodeURIComponent(oldConvId)}&provider=${encodeURIComponent(targetProvider)}`, {
      method: 'DELETE'
    }).then(response => {
      if (!response.ok) throw new Error(`清空${targetProvider === 'codex' ? ' Codex' : ''} 對話失敗`);
    }).catch(error => console.warn('[Conversation clear]', error.message));
  }

  currentConversationId = null;
  localStorage.removeItem(activeConversationStorageKey());
  revokeAllBlobUrls();
  if (typeof clearQueuedBtwMessages === 'function') clearQueuedBtwMessages();
  if (typeof setStreamingState === 'function') setStreamingState(false);
  if (typeof updateContextPill === 'function') updateContextPill(null);

  if (promptInput) {
    promptInput.value = '';
    promptInput.style.height = 'auto';
  }
  uploadedImagePath = null;
  if (cameraInput) cameraInput.value = '';
  if (typeof attachInput !== 'undefined' && attachInput) attachInput.value = '';
  if (imagePreviewContainer) imagePreviewContainer.classList.add('hidden');

  if (headerTitle) headerTitle.textContent = '新對話';
  if (messagesContainer) messagesContainer.innerHTML = '';
  appendMessage('assistant', '你好！已為你清空並初始化此對話。有什麼可以幫你的？');

  const toolsDropdown = document.getElementById('tools-menu-dropdown');
  if (toolsDropdown) toolsDropdown.classList.add('hidden');

  if (typeof loadConversations === 'function') {
    loadConversations();
  }

  if (typeof window.haptic === 'function') {
    window.haptic([25, 50, 25]);
  }

  return true;
}
window.clearAndResetCurrentConversation = clearAndResetCurrentConversation;

  const lowerText = text.toLowerCase();
  if (lowerText === '/clear' || lowerText === '/clear-all' || lowerText === '/clearcontext' || lowerText === '/reset' || lowerText === '/init') {
    await clearAndResetCurrentConversation(true);
    return;
  }

  // 📦 /compact and /compact-max - Memory Compaction & Context Pruning
  if (/^\/compact\b/i.test(text)) {
    promptInput.value = '';
    promptInput.style.height = 'auto';
    uploadedImagePath = null;
    if (cameraInput) cameraInput.value = '';
    if (imagePreviewContainer) imagePreviewContainer.classList.add('hidden');

    if (!providerConfig().capabilities?.compact) {
      appendMessage('assistant', '⚠️ 此 Provider 尚未支援對話精簡。');
      return;
    }

    if (!currentConversationId) {
      appendMessage('assistant', '⚠️ 當前為新對話，尚未有歷史紀錄可供壓縮。請在對話累積後再執行 `/compact` 進行精簡！');
      return;
    }

    const targetConvId = currentConversationId;
    const compactProvider = currentProvider;
    const compactRenderVersion = historyRenderVersion;
    const isCompactVisible = () => currentConversationId === targetConvId
      && currentProvider === compactProvider && historyRenderVersion === compactRenderVersion;
    const compactMode = /^\/compact-max\b/i.test(text) ? 'max' : 'continue';
    const isMaxCompact = compactMode === 'max';
    // Codex native compact keeps the same thread. Its max variant therefore
    // deliberately starts a fresh thread with a compact handoff instead.
    if (isMaxCompact && currentProvider === 'codex') {
      await startLowContextContinuation();
      return;
    }
    const focusText = text.replace(/^\/compact(?:-max)?\s*/i, '').trim();
    const isEnglish = typeof getCrewLocale === 'function' && getCrewLocale() === 'en';
    appendMessage('user', text, undefined, [], '', false);

    const compactingMsgDiv = document.createElement('div');
    compactingMsgDiv.className = 'flex gap-2.5 w-full max-w-2xl mx-auto justify-start min-w-0';
    compactingMsgDiv.innerHTML = `
      <div class="w-7 h-7 rounded-full bg-cyan-600/30 border border-cyan-500/50 flex items-center justify-center text-cyan-300 shrink-0 text-xs font-bold mt-0.5">📦</div>
      <div class="bg-slate-900/90 border border-cyan-500/50 text-slate-200 rounded-2xl rounded-tl-none p-3.5 text-xs sm:text-sm shadow-xl flex-1 min-w-0 prose thinking-active-glow">
        <div class="flex items-center gap-2 text-cyan-300 font-bold mb-1.5">
          <span class="w-2 h-2 rounded-full bg-cyan-400 animate-ping"></span>
          <span class="compact-progress-label">📦 ${isMaxCompact ? (isEnglish ? 'Max-compacting conversation memory...' : '正在極致精簡對話記憶...') : (isEnglish ? 'Compacting continuation context...' : '正在提煉可接續的對話狀態...')}</span>
        </div>
        <p class="text-slate-400 text-xs leading-relaxed">
          ${isMaxCompact ? (isEnglish ? 'Keeping only final outcome, remaining verification, and non-negotiable state to reduce context.' : '只保留最終成果、待驗證事項與不可遺失的關鍵狀態，盡量降低 Context。') : (isEnglish ? 'Keeping the active task, decisions, paths, values, and next action so work can continue smoothly.' : '保留目前任務、決策、路徑、數值與下一步，讓壓縮後能無縫繼續工作。')}
        </p>
      </div>
    `;
    messagesContainer.appendChild(compactingMsgDiv);
    scrollToBottom(true);

    try {
      const data = await requestContextCompaction('/api/compact', {
        conversation_id: targetConvId,
        focus: focusText,
        mode: compactMode,
        provider: compactProvider,
        locale: typeof getCrewLocale === 'function' ? getCrewLocale() : 'zh-TW'
      }, elapsed => {
        const label = compactingMsgDiv.querySelector('.compact-progress-label');
        if (label) label.textContent = isEnglish
          ? `📦 Compacting… ${elapsed}s${elapsed >= 120 ? ' · still waiting for completion' : ''}`
          : `📦 正在精簡… ${elapsed} 秒${elapsed >= 120 ? ' · 尚在等待完成回報' : ''}`;
      });
      if (compactingMsgDiv.parentNode) compactingMsgDiv.remove();

      // 🛡️ Cross-Session Guard: Only update active DOM if user is STILL in the same conversation!
      if (isCompactVisible()) {
        if (data.success && data.summary) {
          // 🌟 Visual Persistence: Do not wipe screen! Append glowing checkpoint divider
          const divider = buildCheckpointDividerHtml(data.summary, new Date().toISOString());
          messagesContainer.appendChild(divider);
          if (typeof enhanceCodeBlocks === 'function') enhanceCodeBlocks(divider);
          if (navigator.vibrate) navigator.vibrate([30, 50, 30]);
          scrollToBottom(true);
          if (data.context_verification?.status === 'not_reduced') {
            appendMessage('assistant', '⚠️ 原生 compact 已完成，但 Context 未明顯下降。請在 Context 視窗使用「建立低 Context 續接對話」，舊對話會完整保留。');
          } else if (data.context_verification?.status === 'pending') {
            appendMessage('assistant', 'ℹ️ 原生 compact 已完成；Codex 尚未回傳壓縮後 token，用下一次回覆的 Context 數字確認是否有效下降。');
          }
        } else {
          appendMessage('assistant', `⚠️ 壓縮失敗：${data.error || '未知錯誤'}`);
        }
      } else {
        console.log(`[Compact] Completed background compaction for conversation ${targetConvId}`);
        if (navigator.vibrate) navigator.vibrate([30, 50, 30]);
      }
    } catch (e) {
      if (compactingMsgDiv.parentNode) compactingMsgDiv.remove();
      if (isCompactVisible()) {
        appendMessage('assistant', `${e.compactPending ? 'ℹ️ 壓縮結果尚未確認' : '⚠️ 壓縮請求失敗'}：${e.message}`);
      }
    }
    return;
  }

  if (!isOnline && !navigator.onLine) {
    alert('⚠️ 手機目前處於離線狀態，請檢查 Wi-Fi 或行動數據連線！');
    if (navigator.vibrate) navigator.vibrate([40, 80, 40]);
    return;
  }

  streamingStartedAt = Date.now();
  const streamRoleId = currentStreamRoleId();
  const activeStreamConvId = currentConversationId;
  const streamProvider = currentProvider;
  const streamRequestId = globalThis.crypto?.randomUUID?.() || `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const streamAbortController = new AbortController();
  registerActiveRoleStream({
    roleId: streamRoleId,
    controller: streamAbortController,
    provider: streamProvider,
    conversationId: activeStreamConvId,
    source: 'local',
    startedAt: Date.now()
  });
  renderConversationTabs();

  let streamConversationId = activeStreamConvId;
  const isNewConversation = !activeStreamConvId;
  const isBtwQuery = /^\s*\/btw\b/i.test(text);

  let userDisplay = text;
  if (imgPath) userDisplay = `[Uploaded Image: ${imgPath}]\n${userDisplay}`;
  appendMessage('user', userDisplay, undefined, [], '', isBtwQuery);
  if (queuedDelivery) {
    queuedUserBubble = messagesContainer.lastElementChild;
    queuedUserBubble?.classList.add('hidden');
  }

  // A queued send must not erase text the user has started typing meanwhile.
  if (!queuedMessage) {
    promptInput.value = '';
    promptInput.style.height = 'auto';
    uploadedImagePath = null;
    if (cameraInput) cameraInput.value = '';
    if (typeof attachInput !== 'undefined' && attachInput) attachInput.value = '';
    if (imagePreviewContainer) imagePreviewContainer.classList.add('hidden');
    saveCurrentConversationDraft();
  }

  const liveTools = [];
  const liveToolMap = new Map();
  let hadThinking = false;
  let isWritingPhase = false;
  let receivedContextStats = false;
  const startTs = performance.now();
  let lastProgressEventAt = startTs;
  let livePhase = 'preparing';
  let providerNotice = null;
  let lastReportedTool = null;
  let currentOperationNote = '';
  const toolActivity = new Map();
  let lastPeekHtml = '';

  const assistantMsgDiv = document.createElement('div');
  assistantMsgDiv.className = 'w-full max-w-2xl mx-auto justify-start min-w-0';

  const bubbleClass = isBtwQuery
    ? 'btw-card bg-gradient-to-b from-slate-900 via-slate-900 to-teal-950/40 border border-teal-500/50 text-slate-200 rounded-2xl p-3 sm:p-3.5 text-xs sm:text-sm shadow-lg shadow-teal-950/30 w-full min-w-0 prose'
    : 'assistant-article bg-slate-900 text-slate-200 w-full min-w-0 prose';

  const statusInitText = isBtwQuery ? '正在送出補充問題…' : '正在送出請求…';

  assistantMsgDiv.innerHTML = `
    <div class="${bubbleClass}">
      
      <details class="live-status agent-execution-details live-execution-details select-none">
        <summary class="execution-summary">
          <span class="execution-summary-main min-w-0">
            <span class="activity-dot inline-block w-2 h-2 rounded-full ${isBtwQuery ? 'bg-teal-400' : 'bg-indigo-400'} animate-pulse shrink-0"></span>
            <span class="live-stage">準備中</span><span class="status-text">${statusInitText}</span>
          </span>
          <span class="execution-summary-side">
            <span class="live-timer">0s</span>
            <span class="execution-chevron">›</span>
          </span>
        </summary>
        <div class="execution-detail-body">
          <div class="live-progress-list"></div>
        </div>
      </details>
      <div class="live-progress-peek" hidden></div>

      <div class="btw-content msg-content min-w-0"><span class="inline-block w-2 h-4 ${isBtwQuery ? 'bg-teal-400' : 'bg-indigo-400'} animate-pulse"></span></div>
      <div class="response-time mt-2 border-t border-slate-800 pt-1.5 text-right text-[10px] text-slate-500 font-mono select-none"></div>
    </div>
  `;
  if (queuedDelivery) {
    queuedAssistantBubble = assistantMsgDiv;
    assistantMsgDiv.classList.add('hidden');
  }
  messagesContainer.appendChild(assistantMsgDiv);
  const contentElem = assistantMsgDiv.querySelector('.msg-content');
  const liveStatusElem = assistantMsgDiv.querySelector('.live-status');
  const statusTextElem = assistantMsgDiv.querySelector('.status-text');
  const liveStageElem = assistantMsgDiv.querySelector('.live-stage');
  const liveTimerElem = assistantMsgDiv.querySelector('.live-timer');
  const responseTimeElem = assistantMsgDiv.querySelector('.response-time');
  const liveProgressListElem = assistantMsgDiv.querySelector('.live-progress-list');
  const liveProgressPeekElem = assistantMsgDiv.querySelector('.live-progress-peek');
  const isStreamVisible = () => assistantMsgDiv.isConnected
    && currentStreamRoleId() === streamRoleId
    && currentProvider === streamProvider
    && (!streamConversationId ? currentConversationId === null : currentConversationId === streamConversationId);
  const stickyExecution = isBtwQuery ? null : createExecutionStickyController(assistantMsgDiv, isStreamVisible);

  const clientTiming = {
    request_id: streamRequestId,
    provider: streamProvider,
    model: currentModel,
    execution_mode: null,
    client_class: 'unknown',
    client_shell: 'unknown',
    network_type: 'unknown',
    fetch_headers_ms: null,
    first_event_ms: null,
    server_init_ms: null,
    first_text_ms: null,
    first_render_ms: null,
    first_frame_ms: null,
    done_event_ms: null,
    finalize_ui_ms: null,
    client_total_ms: null,
    render_total_ms: 0,
    render_max_ms: 0,
    render_count: 0,
    chunk_count: 0,
    response_chars: 0,
    hidden_ms: 0,
    hidden_during_turn: false,
    started_at: null,
    hidden_at: null,
    frame_pending: false,
    persisted: false
  };
  const clientShortSide = Math.min(
    Number(window.screen?.width) || window.innerWidth || 0,
    Number(window.screen?.height) || window.innerHeight || 0
  );
  const mobileHint = navigator.userAgentData?.mobile === true || /Android.*Mobile|iPhone|iPod|Mobile/i.test(navigator.userAgent || '');
  clientTiming.client_class = mobileHint ? 'mobile' : clientShortSide < 700 ? 'tablet' : 'desktop';
  clientTiming.client_shell = /\bwv\b/i.test(navigator.userAgent || '') ? 'webview' : 'browser';
  const effectiveNetworkType = navigator.connection?.effectiveType;
  if (['slow-2g', '2g', '3g', '4g'].includes(effectiveNetworkType)) {
    clientTiming.network_type = effectiveNetworkType;
  }
  function clientElapsedMs() {
    return clientTiming.started_at === null ? null : Math.max(0, performance.now() - clientTiming.started_at);
  }
  function markClientTiming(field) {
    if (clientTiming[field] === null && clientTiming.started_at !== null) {
      clientTiming[field] = Math.round(clientElapsedMs());
    }
  }
  function handleClientVisibilityChange() {
    if (clientTiming.started_at === null) return;
    const now = performance.now();
    if (document.hidden) {
      if (clientTiming.hidden_at === null) clientTiming.hidden_at = now;
      clientTiming.hidden_during_turn = true;
    } else if (clientTiming.hidden_at !== null) {
      clientTiming.hidden_ms += Math.max(0, now - clientTiming.hidden_at);
      clientTiming.hidden_at = null;
    }
  }
  function beginClientTiming() {
    clientTiming.started_at = performance.now();
    if (document.hidden) {
      clientTiming.hidden_at = clientTiming.started_at;
      clientTiming.hidden_during_turn = true;
    }
    document.addEventListener('visibilitychange', handleClientVisibilityChange);
  }
  function renderFormattedContent(content) {
    const renderStartedAt = performance.now();
    contentElem.innerHTML = formatMessageContent(content);
    if (!turnFinalized && !isBtwQuery) window.CrewInteractive?.maskStreaming(contentElem);
    const renderEndedAt = performance.now();
    if (clientTiming.started_at !== null) {
      const duration = Math.max(0, renderEndedAt - renderStartedAt);
      clientTiming.render_total_ms += duration;
      clientTiming.render_max_ms = Math.max(clientTiming.render_max_ms, duration);
      clientTiming.render_count += 1;
      markClientTiming('first_render_ms');
      if (clientTiming.first_frame_ms === null && !clientTiming.frame_pending) {
        clientTiming.frame_pending = true;
        const markFirstFrame = () => {
          clientTiming.frame_pending = false;
          markClientTiming('first_frame_ms');
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(markFirstFrame);
        else setTimeout(markFirstFrame, 0);
      }
    }
  }
  function persistClientTiming(doneData, finalizeStartedAt) {
    if (clientTiming.persisted || clientTiming.started_at === null) return;
    clientTiming.persisted = true;
    const now = performance.now();
    if (clientTiming.hidden_at !== null) {
      clientTiming.hidden_ms += Math.max(0, now - clientTiming.hidden_at);
      clientTiming.hidden_at = null;
    }
    clientTiming.client_total_ms = Math.round(now - clientTiming.started_at);
    clientTiming.finalize_ui_ms = finalizeStartedAt === null
      ? null : Math.max(0, Math.round(now - finalizeStartedAt));
    clientTiming.response_chars = typeof accumulatedText === 'string' ? accumulatedText.length : 0;
    const rawStatus = String(doneData?.status || doneData?.turn_result?.status || doneData?.completionState || '').toLowerCase();
    clientTiming.status = doneData?.error || ['failed', 'error'].includes(rawStatus)
      ? 'failed'
      : ['interrupted', 'cancelled', 'canceled', 'aborted'].includes(rawStatus)
      ? 'interrupted'
      : !doneData || rawStatus === 'unknown'
      ? 'unknown'
      : 'completed';
    document.removeEventListener('visibilitychange', handleClientVisibilityChange);
    const payload = {
      request_id: clientTiming.request_id,
      provider: clientTiming.provider,
      model: clientTiming.model,
      execution_mode: clientTiming.execution_mode,
      client_class: clientTiming.client_class,
      client_shell: clientTiming.client_shell,
      network_type: clientTiming.network_type,
      status: clientTiming.status,
      fetch_headers_ms: clientTiming.fetch_headers_ms,
      first_event_ms: clientTiming.first_event_ms,
      server_init_ms: clientTiming.server_init_ms,
      first_text_ms: clientTiming.first_text_ms,
      first_render_ms: clientTiming.first_render_ms,
      first_frame_ms: clientTiming.first_frame_ms,
      done_event_ms: clientTiming.done_event_ms,
      finalize_ui_ms: clientTiming.finalize_ui_ms,
      client_total_ms: clientTiming.client_total_ms,
      render_total_ms: Math.round(clientTiming.render_total_ms),
      render_max_ms: Math.round(clientTiming.render_max_ms),
      render_count: clientTiming.render_count,
      chunk_count: clientTiming.chunk_count,
      response_chars: clientTiming.response_chars,
      hidden_ms: Math.round(clientTiming.hidden_ms),
      hidden_during_turn: clientTiming.hidden_during_turn
    };
    fetch('/api/client-timing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    }).catch(() => {});
  }

  let turnFinalized = false;
  let reconcileSilentStream = null;
  function finalizeTurn(doneData = null) {
    if (turnFinalized) return;
    const finalizeStartedAt = performance.now();
    turnFinalized = true;
    if (liveProgressPeekElem) liveProgressPeekElem.remove();
    liveStageElem?.remove();

    if (renderTimer) {
      clearTimeout(renderTimer);
      renderTimer = null;
      renderPending = false;
    }

    clearInterval(liveTimerInterval);
    const interrupted = doneData?.completionState === 'interrupted' || executionResultState({ status: doneData?.status }) === 'interrupted' || executionResultState(doneData?.turn_result) === 'interrupted';
    const terminalUnknown = Boolean((doneData?.status && executionResultState({ status: doneData.status }) === 'unknown') || (isStructuredExecutionResult(doneData?.turn_result) && executionResultState(doneData.turn_result) === 'unknown'));
    const incomplete = !doneData || terminalUnknown || Boolean(doneData.error || interrupted || executionResultState(doneData.turn_result) === 'failed' || executionResultState({ status: doneData.status }) === 'failed');
    if (!incomplete && (currentProvider !== streamProvider || currentConversationId !== streamConversationId)) {
      setConversationUnread(streamProvider, streamConversationId, true, streamRoleId);
    }
    if (!incomplete) {
      markProgressDone('phase:analysis');
      markProgressDone('phase:writing');
      markProgressDone('phase:provider-recovery');
    } else {
      for (const [key, entry] of progressEntries) {
        if (entry.state === 'running') progressEntries.set(key, { ...entry, state: 'interrupted' });
      }
    }

    // A suspended WebView's clock includes time after the provider finished.
    // Only server/native timing describes a completed turn; unknown stays blank.
    const durationMs = terminalUnknown ? null : confirmedTurnDuration(doneData);
    if (!incomplete && hadThinking && !progressEntries.has('phase:analysis')) {
  upsertProgress('phase:analysis', { icon: '🧠', text: '分析需求與執行方案', state: 'done' });
    }
    renderProgressTimeline();
    liveStatusElem.classList.add(incomplete ? 'is-failed' : 'is-complete');
    const activityDot = liveStatusElem.querySelector('.activity-dot');
    if (activityDot) activityDot.classList.remove('animate-pulse');
    if (statusTextElem) {
      statusTextElem.textContent = incomplete
        ? (terminalUnknown ? '終態未確認' : interrupted ? '執行已中斷' : '執行未完成')
        : doneData?.recovered_from_status
        ? '✓ 已完成 · 已確認回合結果'
        : liveTools.length > 0
        ? `✓ 已完成 · ${liveTools.length} 項操作`
        : '✓ 已完成';
      if (liveTimerElem) liveTimerElem.textContent = formatExecutionDuration(durationMs) || '耗時未確認';
    }
    if (responseTimeElem) responseTimeElem.textContent = `🕒 回覆時間 ${formatMessageTimestamp()}`;
    if (!incomplete && liveTools.length === 0) {
      liveStatusElem.classList.add('execution-heartbeat-only');
      window.setTimeout(() => {
        if (!liveStatusElem?.isConnected) return;
        liveStatusElem.classList.add('execution-heartbeat-dismissed');
        window.setTimeout(() => {
          if (liveStatusElem?.isConnected) liveStatusElem.remove();
        }, 190);
      }, 450);
    }

    const targetDoneConvId = doneData?.conversation_id || streamConversationId;
    if (targetDoneConvId && isStreamVisible()) {
      currentConversationId = targetDoneConvId;
      localStorage.setItem(activeConversationStorageKey(), currentConversationId);
      rememberConversationTab(streamProvider, targetDoneConvId, headerTitle?.textContent || '對話');
      renderConversationTabs();
    }
    if (doneData?.error) {
      if (typeof isAuthErrorMessage === 'function' && isAuthErrorMessage(doneData.error) && typeof renderAuthRecoveryCard === 'function') {
        renderAuthRecoveryCard(contentElem, streamProvider, doneData.error, { text, imagePath: imgPath });
      } else {
        accumulatedText = `⚠️ ${doneData.error}`;
        renderFormattedContent(accumulatedText);
      }
    } else if (doneData?.response) {
      accumulatedText = doneData.response;
      renderFormattedContent(accumulatedText);
    } else if (!accumulatedText || !String(accumulatedText).trim()) {
      contentElem.innerHTML = incomplete ? '<p class="text-slate-400 text-xs">沒有可顯示的完整回覆。</p>' : buildEmptyTurnFallbackHtml();
    } else {
      renderFormattedContent(accumulatedText);
    }

    const structuredTurnResult = isStructuredExecutionResult(doneData?.turn_result)
      ? { ...doneData.turn_result, duration_ms: durationMs, ...(incomplete ? { status: terminalUnknown ? 'unknown' : interrupted ? 'interrupted' : 'failed' } : {}) }
      : (isExecutionHistoryTools(liveTools) ? { kind: 'execution', status: incomplete ? (terminalUnknown ? 'unknown' : interrupted ? 'interrupted' : 'failed') : 'completed', duration_ms: durationMs } : null);
    const hasAuthRecovery = Boolean(doneData?.error && typeof isAuthErrorMessage === 'function' && isAuthErrorMessage(doneData.error));
    if (structuredTurnResult && !isBtwQuery && !hasAuthRecovery) {
      const article = assistantMsgDiv.querySelector('.assistant-article');
      if (article) {
        const viewportTop = assistantMsgDiv.getBoundingClientRect().top;
        const keepReading = userScrolledUp && viewportTop < messagesContainer.getBoundingClientRect().top;
        article.innerHTML = buildExecutionResultCardHtml(
          accumulatedText,
          liveTools,
          '',
          structuredTurnResult,
          { lazy: false, open: true }
        );
        const card = article.querySelector('.execution-result-card');
        if (keepReading && card) {
          card.open = true;
          messagesContainer.scrollTop += assistantMsgDiv.getBoundingClientRect().top - viewportTop;
        }
      }
      if (isStreamVisible()) scrollToBottom();
      if (durationMs !== null) stickyExecution?.complete(durationMs, incomplete);
      else stickyExecution?.dispose();
    } else {
      stickyExecution?.dispose();
    }

    // Progress-aware advice depends on the completed task stage and stored
    // tool history, not just streamed token totals. Refresh once after a
    // completed turn so an early Compact CTA can appear without navigation.
    // Do not interrupt other Roles or replace another conversation's stats.
    if (targetDoneConvId && !incomplete && !isBtwQuery) {
      window.setTimeout(() => {
        fetch(`/api/history?id=${encodeURIComponent(targetDoneConvId)}&provider=${encodeURIComponent(streamProvider)}`, { cache: 'no-store' })
          .then(r => r.ok ? r.json() : null)
          .then(hData => {
            if (!hData || currentProvider !== streamProvider ||
                currentConversationId !== targetDoneConvId || isStreaming) return;
            updateContextPill(hData.context_stats || null, hData.context_health || null, hData.auto_compact || null);
          }).catch(() => {});
      }, 850);
    } else if (targetDoneConvId && !receivedContextStats) {
      fetch(`/api/history?id=${encodeURIComponent(targetDoneConvId)}&provider=${encodeURIComponent(streamProvider)}`)
        .then(r => r.json()).then(hData => {
          if (hData.context_stats && currentProvider === streamProvider &&
              currentConversationId === targetDoneConvId) updateContextPill(hData.context_stats);
        }).catch(() => {});
    }
    if (targetDoneConvId) loadConversations();

    if (isBtwQuery) {
      let btwHeader = assistantMsgDiv.querySelector('.btw-header');
      const cardEl = assistantMsgDiv.querySelector('.btw-card');
      if (!btwHeader && cardEl) {
        btwHeader = document.createElement('div');
        btwHeader.className = 'btw-header flex items-center justify-between border-b border-teal-800/60 pb-1.5 mb-2 select-none';
        btwHeader.innerHTML = `
          <span class="px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/40 text-[10px] font-mono font-semibold flex items-center gap-1">
            <span class="w-1.5 h-1.5 rounded-full bg-teal-400 animate-pulse"></span>
            💬 順帶一提 · 支線解答
          </span>
          <div class="flex items-center gap-2">
            <span class="text-[10px] text-slate-500 font-mono">🕒 ${formatMessageTimestamp()}</span>
            <button type="button" class="btw-toggle-btn text-[10px] text-teal-400 hover:text-teal-200 font-mono transition px-1.5 py-0.5 rounded hover:bg-teal-900/40">收合 ▲</button>
          </div>
        `;
        cardEl.insertBefore(btwHeader, cardEl.firstChild);
        const toggleBtn = btwHeader.querySelector('.btw-toggle-btn');
        toggleBtn.addEventListener('click', () => {
          const isCollapsed = cardEl.classList.toggle('collapsed');
          toggleBtn.textContent = isCollapsed ? '展開 ▼' : '收合 ▲';
        });
      }
    }

    if (!incomplete && !isBtwQuery && typeof attachVisualAnswerAction === 'function') {
      attachVisualAnswerAction(assistantMsgDiv, accumulatedText, {
        roleId: streamRoleId,
        provider: streamProvider,
        conversationId: targetDoneConvId || streamConversationId || null
      });
    }

    if (typeof enhanceCodeBlocks === 'function') enhanceCodeBlocks(assistantMsgDiv);
    prepareDeferredImages(assistantMsgDiv);

    if (document.hidden && !incomplete) {
      triggerDoneNotification(accumulatedText);
    }

    if (navigator.vibrate) navigator.vibrate([100, 50, 100]);

    // 🏷️ Set a local title for new conversations without another AI request.
    if (isNewConversation && targetDoneConvId && text) {
      applyInitialConversationTitle(targetDoneConvId, text, {
        updateHeader: isStreamVisible(), provider: streamProvider
      });
    }
    persistClientTiming(doneData, finalizeStartedAt);
  }

  scrollToBottom();

  const progressEntries = new Map();
  const progressOrder = [];

  function renderLiveState() {
    if (turnFinalized) return;
    const state = providerNotice || getLiveExecutionStatus(liveTools, livePhase, performance.now(), lastProgressEventAt, lastReportedTool);
    if (liveStageElem && liveStageElem.textContent !== state.stage) liveStageElem.textContent = state.stage;
    if (statusTextElem.textContent !== state.text) statusTextElem.textContent = state.text;
    liveStatusElem.dataset.phase = state.waiting ? 'waiting' : livePhase;
    stickyExecution?.update(`${state.stage} · ${state.text}`, performance.now() - startTs);
  }

  function renderProgressPeek() {
    if (turnFinalized || !liveProgressPeekElem) return;
    const html = buildLiveProgressPeekHtml(liveTools, toolActivity, performance.now(), lastProgressEventAt, currentOperationNote);
    if (html !== lastPeekHtml) {
      lastPeekHtml = html;
      liveProgressPeekElem.innerHTML = html;
      liveProgressPeekElem.hidden = !html.trim();
    }
  }

  function renderProgressTimeline() {
    if (!liveProgressListElem || !liveStatusElem.open) return;
    const entries = progressOrder
      .map(key => progressEntries.get(key))
      .filter(Boolean);

    liveProgressListElem.innerHTML = entries.map(entry => {
      const stateIcon = entry.state === 'done'
        ? '<span class="execution-step-state text-emerald-400">✓</span>'
        : entry.state === 'failed'
        ? '<span class="execution-step-state text-rose-400">!</span>'
        : entry.state === 'interrupted'
        ? '<span class="execution-step-state text-slate-400">•</span>'
        : '<span class="execution-step-running"></span>';
      const textClass = entry.state === 'failed' ? 'text-rose-300' : '';
      return `<div class="execution-step-row ${textClass}">
        ${stateIcon}
        <span class="execution-step-icon">${escapeHtml(entry.icon || '⚙️')}</span>
        <span class="execution-step-text">${escapeHtml(entry.text)}</span>
      </div>`;
    }).join('');
  }

  liveStatusElem.addEventListener('toggle', () => {
    if (liveStatusElem.open) renderProgressTimeline();
  });

  function upsertProgress(key, entry) {
    if (!progressEntries.has(key)) progressOrder.push(key);
    progressEntries.set(key, { ...(progressEntries.get(key) || {}), ...entry });
    renderProgressTimeline();
  }

  function markProgressDone(key) {
    const existing = progressEntries.get(key);
    if (!existing) return;
    progressEntries.set(key, { ...existing, state: 'done' });
    renderProgressTimeline();
  }



  upsertProgress('phase:analysis', {
    icon: '🧠',
    text: '分析需求與執行方案',
    state: 'running'
  });

  const liveTimerInterval = setInterval(() => {
    const elapsedMs = performance.now() - startTs;
    const elapsedSec = elapsedMs / 1000;
    if (liveTimerElem) liveTimerElem.textContent = `${Math.floor(elapsedSec)}s`;
    stickyExecution?.update(null, elapsedMs);
    renderLiveState();
    renderProgressPeek();
    if (reconcileSilentStream) void reconcileSilentStream();
  }, 1000);

  let accumulatedText = '';
  let abortedHandled = false;
  let renderPending = false;
  let renderTimer = null;
  let reader = null;
  let requestTrackingAvailable = false;
  let recoveringSilentStream = false;
  let silentRecoveryPromise = null;
  let lastSilentRecoveryAt = 0;
  let headerTimedOut = false;
  let headerTimer = null;

  const recoverSilentStream = async (force = false) => {
    const now = performance.now();
    if (turnFinalized || isBtwQuery || (streamAbortController.signal.aborted && !headerTimedOut) || recoveringSilentStream ||
        (!force && (now - lastProgressEventAt < 45000 || now - lastSilentRecoveryAt < 15000))) return;
    recoveringSilentStream = true;
    lastSilentRecoveryAt = now;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const query = `request_id=${encodeURIComponent(streamRequestId)}&provider=${encodeURIComponent(streamProvider)}`;
      const response = await fetch(`/api/turn-status?${query}`, { cache: 'no-store', signal: controller.signal });
      if (turnFinalized || (streamAbortController.signal.aborted && !headerTimedOut)) return;
      if (response.status === 404 && requestTrackingAvailable) {
        finalizeTurn({ status: 'unknown', error: '無法確認本次請求的結果，請重新載入對話紀錄。' });
      } else {
        if (!response.ok) return;
        const turn = await response.json();
        if (turnFinalized || (streamAbortController.signal.aborted && !headerTimedOut) || turn.request_id !== streamRequestId || turn.provider !== streamProvider) return;
        requestTrackingAvailable = true;
        if (!turn.terminal || !['completed', 'interrupted', 'failed', 'unknown'].includes(turn.status) ||
            turn.result?.request_id !== streamRequestId) return;
        if (turn.conversation_id) {
          streamConversationId = turn.conversation_id;
          updateActiveRoleStream(streamRoleId, { conversationId: streamConversationId }, streamAbortController);
          rememberConversationTab(streamProvider, streamConversationId,
            activeStreamConvId ? (headerTitle?.textContent || '對話') : (text.slice(0, 32) || '新對話'), !activeStreamConvId);
          renderConversationTabs();
          if (assistantMsgDiv.isConnected && currentStreamRoleId() === streamRoleId &&
              currentProvider === streamProvider && currentConversationId === activeStreamConvId) {
            currentConversationId = streamConversationId;
            localStorage.setItem(activeConversationStorageKey(), currentConversationId);
            syncActiveRoleStreamingState();
          }
        }
        if (queuedDelivery && !deliveryAccepted && turn.accepted) acceptQueuedDelivery();
        for (const tool of turn.result.tools || []) mergeToolEventIntoMap(liveToolMap, liveTools, tool);
        finalizeTurn({ ...turn.result, status: turn.status, recovered_from_status: true });
      }
      // Cancel only after an exact terminal result (or an explicitly unknown
      // request after a Runtime restart), never because a conversation is idle.
      if (reader) await reader.cancel().catch(() => {});
      else streamAbortController.abort();
    } catch (_) {
      // A failed check does not imply successful completion.
    } finally {
      clearTimeout(timeout);
      recoveringSilentStream = false;
    }
  };
  reconcileSilentStream = (force = false) => {
    if (silentRecoveryPromise) return silentRecoveryPromise;
    silentRecoveryPromise = recoverSilentStream(force).finally(() => { silentRecoveryPromise = null; });
    return silentRecoveryPromise;
  };

  try {
    headerTimer = setTimeout(() => { headerTimedOut = true; streamAbortController.abort(); }, 45000);
    beginClientTiming();
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: streamProvider,
        request_id: streamRequestId,
        prompt: text,
        conversation_id: activeStreamConvId,
        image_path: imgPath,
        model: currentModel,
        effort: (typeof currentEffort !== 'undefined') ? currentEffort : 'low',
        workspace: (typeof currentWorkspace !== 'undefined') ? currentWorkspace : '/data/data/com.termux/files/home',
        role_id: typeof window.getCurrentRoleId === 'function' ? window.getCurrentRoleId() : 'role-general',
        role: 'general',

      }),
      signal: streamAbortController.signal
    });
    clientTiming.fetch_headers_ms = Math.round(clientElapsedMs());

    clearTimeout(headerTimer);
    if (turnFinalized) { await response.body?.cancel(); }
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      const error = new Error(detail.error || `HTTP ${response.status}`);
      error.httpStatus = response.status;
      error.code = detail.code || null;
      throw error;
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = 'message';

    while (!turnFinalized) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (line === '') {
          currentEvent = 'message';
        } else if (line.startsWith('event:')) {
          currentEvent = line.replace('event:', '').trim();
        } else if (line.startsWith('data:')) {
          const rawData = line.replace('data:', '').trim();
          if (!rawData) continue;
          try {
            const data = JSON.parse(rawData);
            if (requestTrackingAvailable && data.request_id && data.request_id !== streamRequestId) continue;
            if (data.request_id === streamRequestId) requestTrackingAvailable = true;
            markClientTiming('first_event_ms');
            lastProgressEventAt = performance.now();
            if (providerNotice && ['init', 'thought', 'tool', 'chunk'].includes(currentEvent)) {
              providerNotice = null;
              markProgressDone('phase:provider-recovery');
            }
            if (currentEvent === 'accepted') {
              if (statusTextElem) statusTextElem.textContent = '正在準備工作環境…';
            } else if (currentEvent === 'provider_status') {
              providerNotice = data.status === 'retrying'
                ? { stage: '重試中', text: '暫時中斷，正在重試…', waiting: true }
                : { stage: '確認中', text: '收到錯誤回報，等待結果確認…', waiting: true };
              upsertProgress('phase:provider-recovery', { icon: '↻', text: providerNotice.text, state: 'running' });
              renderLiveState();
            } else if (currentEvent === 'init' && data.conversation_id) {
              markClientTiming('server_init_ms');
              if (typeof data.model === 'string') clientTiming.model = data.model;
              if (typeof data.execution_mode === 'string') clientTiming.execution_mode = data.execution_mode.toUpperCase();
              streamConversationId = data.conversation_id;
              updateActiveRoleStream(streamRoleId, { conversationId: data.conversation_id }, streamAbortController);
              rememberConversationTab(streamProvider, streamConversationId,
                activeStreamConvId ? (headerTitle?.textContent || '對話') : (text.slice(0, 32) || '新對話'), !activeStreamConvId);
              renderConversationTabs();
              if (queuedDelivery) acceptQueuedDelivery();
              // 🛡️ Only update global currentConversationId if user hasn't switched to another conversation
              if (assistantMsgDiv.isConnected && currentStreamRoleId() === streamRoleId && currentProvider === streamProvider
                && currentConversationId === activeStreamConvId) {
                currentConversationId = data.conversation_id;
                localStorage.setItem(activeConversationStorageKey(), currentConversationId);
                syncActiveRoleStreamingState();
                if (data.role_id && typeof window.setConversationRoleDirect === 'function') {
                  window.setConversationRoleDirect(data.role_id, data.project_id, currentWorkspace);
                }
              }
              // New Codex work can use the same Role-bound tool catalog as stdio MCP.
              // Legacy threads retain their history but may not have new tools.
              const mcpBadge = document.getElementById('crew-mcp-indicator');
              if (mcpBadge && isStreamVisible()) {
                const status = data.crew_mcp_status;
                mcpBadge.classList.toggle('hidden', status !== 'ready');
                mcpBadge.title = status === 'ready'
                  ? '目前 Codex 工作已啟用 Crew MCP 工具'
                  : '原有工作保留原生歷史；請為此 Role 開新工作來啟用 MCP';
              }
              if (['SURGICAL_EDIT', 'DEBUG', 'BUILD'].includes(String(data.execution_mode || '').toUpperCase())) {
                stickyExecution?.enable(`執行${executionModeLabel(data.execution_mode)}`);
              }
            } else if (currentEvent === 'thought') {
              hadThinking = true;
              isWritingPhase = false;
              livePhase = 'analysis';
              renderLiveState();
              upsertProgress('phase:analysis', {
                icon: '🧠',
                text: '分析需求與可行方案',
                state: 'running'
              });
              if (userScrolledUp) {
                const scrollBadge = document.getElementById('scroll-bottom-badge');
                if (scrollBadge) scrollBadge.classList.remove('hidden');
              }
              if (isStreamVisible()) scrollToBottom();
            } else if (currentEvent === 'context') {
              receivedContextStats = true;
              if (isStreamVisible()) updateContextPill(data);
            } else if (currentEvent === 'tool') {
              isWritingPhase = false;
              const mergedTool = mergeToolEventIntoMap(liveToolMap, liveTools, data);
              const progressTool = mergedTool || data;
              lastReportedTool = progressTool;
              const progress = getPassiveToolProgress(progressTool);
              const progressState = toolProgressState(progressTool);
              const progressKey = getToolGroupKey(progressTool, liveTools.length);
              const now = performance.now();
              const previousActivity = toolActivity.get(progressKey);
              toolActivity.set(progressKey, {
                startedAt: !previousActivity || (progressState === 'running' && previousActivity.state !== 'running') ? now : previousActivity.startedAt,
                ...(progressState !== 'running' ? { finishedAt: previousActivity?.state === progressState ? previousActivity.finishedAt : now } : {}),
                state: progressState
              });
              markProgressDone('phase:analysis');

              upsertProgress(progressKey, {
                icon: progress.icon,
                text: progress.text,
                state: progressState
              });

              const activeTool = [...liveTools].reverse().find(tool => toolProgressState(tool) === 'running');
              const activeProgress = activeTool ? getPassiveToolProgress(activeTool) : progress;
              const args = activeTool ? getToolGroupingArgs(activeTool) : {};
              // Only quote public reply text or explicit tool descriptions, never reasoning events.
              const explicitNote = args.description || args.explanation || args.justification;
              currentOperationNote = activeTool
                ? compactProgressText(executionResultPreviewText(explicitNote || accumulatedText), 90)
                : '';
              renderProgressPeek();
              livePhase = 'tool';
              stickyExecution?.enable(activeProgress.text);
              renderLiveState();
            } else if (currentEvent === 'chunk' && (data.accumulated !== undefined || data.delta !== undefined)) {
              markClientTiming('first_text_ms');
              clientTiming.chunk_count += 1;
              if (!isWritingPhase) {
                isWritingPhase = true;
                markProgressDone('phase:analysis');
                upsertProgress('phase:writing', {
                  icon: '✍️',
                  text: '整理並輸出回覆',
                  state: 'running'
                });
                livePhase = 'writing';
              }
              renderLiveState();
              // New servers send only the delta to avoid repeatedly
              // serializing the full response. Keep accepting accumulated for
              // older cached pages or an external compatible server.
              accumulatedText = data.accumulated !== undefined
                ? data.accumulated
                : `${accumulatedText}${data.delta || ''}`;
              if (!renderPending) {
                renderPending = true;
                renderTimer = setTimeout(() => {
                  renderTimer = null;
                  renderFormattedContent(accumulatedText);
                  renderPending = false;
                  if (userScrolledUp) {
                    const scrollBadge = document.getElementById('scroll-bottom-badge');
                    if (scrollBadge) scrollBadge.classList.remove('hidden');
                  }
                  if (isStreamVisible()) scrollToBottom();
                }, 50);
              }

            } else if (currentEvent === 'done') {
              markClientTiming('done_event_ms');
              if (queuedDelivery && !deliveryAccepted) {
                if (!data.error && data.conversation_id && data.status !== 'interrupted') {
                  acceptQueuedDelivery();
                } else {
                  deliveryError = { message: data.error || '請求未被接受', code: data.code || null };
                }
              }
              finalizeTurn(data);
            }
          } catch (e) {}
        }
      }
    }
    if (!turnFinalized) await reconcileSilentStream(true);
    if (!turnFinalized) finalizeTurn({ completionState: 'interrupted' });
  } catch (err) {
    if (!turnFinalized && !err.httpStatus && (!streamAbortController.signal.aborted || headerTimedOut)) await reconcileSilentStream(true);
    if (!turnFinalized) {
      if (headerTimedOut) { err = new Error('等待伺服器接受請求逾時，請檢查 Runtime 狀態。'); err.httpStatus = 408; }
      if (queuedDelivery && !deliveryAccepted) {
        deliveryError = { message: err.message, code: err.code || null, httpStatus: err.httpStatus || null };
      }
      if (err.name === 'AbortError') {
        abortedHandled = true;
        stickyExecution?.dispose();
        finalizeTurn({ completionState: 'interrupted' });
        const abortBadge = document.createElement('div');
        abortBadge.className = 'mt-2 pt-1.5 border-t border-slate-800 text-[11px] text-amber-400 font-mono flex items-center gap-1';
        abortBadge.innerHTML = `<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg><span>[已手動中斷生成]</span>`;
        assistantMsgDiv.querySelector('.bg-slate-900').appendChild(abortBadge);
        if (typeof enhanceCodeBlocks === 'function') enhanceCodeBlocks(assistantMsgDiv);
      } else {
        console.warn('[SSE Disconnect] Stream interrupted:', err);
        finalizeTurn(err.httpStatus ? { error: err.message } : { completionState: 'interrupted' });
        const article = assistantMsgDiv.querySelector('.assistant-article, .btw-card');
        const notice = document.createElement('div');
        notice.className = 'recovery-badge mt-2 text-xs text-amber-300';
        notice.textContent = err.httpStatus ? '請求失敗，請確認錯誤後再重試。' : '連線中斷，已保留收到的內容。';
        if (streamConversationId) {
          const reload = document.createElement('button');
          reload.type = 'button';
          reload.className = 'ml-2 px-2 py-1 rounded bg-slate-800';
          reload.textContent = '重新載入紀錄';
          reload.addEventListener('click', () => {
            if (currentStreamRoleId() === streamRoleId && currentProvider === streamProvider && currentConversationId === streamConversationId) {
              loadConversationHistory(streamConversationId);
            }
          });
          notice.appendChild(reload);
        }
        article?.appendChild(notice);
      }
    }
  } finally {
    clearTimeout(headerTimer);
    clearInterval(liveTimerInterval);
    reconcileSilentStream = null;
    clearActiveRoleStream(streamRoleId, streamAbortController);
    liveConversationViewCache.delete(conversationStreamKey(streamRoleId, streamProvider, streamConversationId));
    renderConversationTabs();
    if (queuedDelivery && !deliveryAccepted) {
      queuedUserBubble?.remove();
      queuedAssistantBubble?.remove();
    }
    if (isStreamVisible()) scrollToBottom();
    if (currentStreamRoleId() === streamRoleId) {
      setTimeout(flushQueuedBtwMessage, 0);
    }
  }
  if (queuedDelivery) {
    const detail = [deliveryError?.code, deliveryError?.message].filter(Boolean).join(' ');
    return {
      accepted: deliveryAccepted,
      retryable: !deliveryAccepted && (deliveryError?.httpStatus === 409 ||
        /CONVERSATION_BUSY|Role 正在處理|already has an active|currently busy|conversation busy/i.test(detail)),
      error: deliveryError?.message || '尚未收到 AI 開始處理的確認'
    };
  }
}

let queueEnqueueInFlight = false;
function handleSendClick(e) {
  if (e) {
    try {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
    } catch (_) {}
  }

  // ⚡ /btw: Immediately launch concurrent sidecard without queueing or blocking!
  if (isBtwPrompt()) {
    sendBtwConcurrentSidecard();
    return;
  }

  if (!currentConversationId && !getActiveRoleStream() && hasActiveRoleStream(currentStreamRoleId()) &&
      (getPromptText() || uploadedImagePath)) {
    saveCurrentConversationDraft();
    window.showContextToast?.('草稿已保留；等其他對話回覆結束後再送出。');
    return;
  }

  if (isStreaming) {
    const rawText = getPromptText();
    const imgPath = uploadedImagePath;

    if (rawText || imgPath) {
      // Preserve the composer until the durable queue write is confirmed.
      // A second tap while saving cannot enqueue the same text twice.
      if (queueEnqueueInFlight) return;
      queueEnqueueInFlight = true;
      const enqueuedRoleId = currentStreamRoleId();
      const enqueuedProviderId = currentProvider;
      const enqueuedConversationId = currentConversationId;
      setPendingQueuedMessage({ text: rawText, imagePath: imgPath })
        .then(() => {
          if (currentStreamRoleId() === enqueuedRoleId &&
              currentProvider === enqueuedProviderId &&
              currentConversationId === enqueuedConversationId &&
              getPromptText() === rawText && uploadedImagePath === imgPath) {
            promptInput.value = '';
            promptInput.style.height = 'auto';
            uploadedImagePath = null;
            if (cameraInput) cameraInput.value = '';
            if (typeof attachInput !== 'undefined' && attachInput) attachInput.value = '';
            if (imagePreviewContainer) imagePreviewContainer.classList.add('hidden');
          }
          if (slashMenu) slashMenu.classList.add('hidden');
          if (typeof window.haptic === 'function') window.haptic([20, 20]);
        })
        .catch(error => {
          console.warn('[Role Queue] Enqueue failed:', error.message);
          if (typeof alert === 'function') alert(`排隊失敗，內容已保留在輸入框：${error.message}`);
        })
        .finally(() => {
          queueEnqueueInFlight = false;
          updateSendButtonMode();
        });
      return;
    }

    // 🛑 No input text -> Stop / Interrupt active generation
    const activeStream = getActiveRoleStream();
    if (Date.now() - Number(activeStream?.startedAt || streamingStartedAt) > 500) {
      if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
      stopGeneration();
    }
  } else {
    streamingStartedAt = Date.now();
    if (navigator.vibrate) navigator.vibrate(25);
    if (slashMenu) slashMenu.classList.add('hidden');
    sendMessage();
  }
}

// 🏷️ Persist a deterministic initial title; never spend another AI turn on it.
function applyInitialConversationTitle(convId, userMessage, { updateHeader = true, provider = currentProvider } = {}) {
  const title = shortenConversationTitle(userMessage, 22) || '新對話';
  if (updateHeader && headerTitle) headerTitle.textContent = title;
  rememberConversationTab(provider, convId, title);
  renderConversationTabs();
  renameConversationSilently(convId, title).catch((error) => {
    console.warn('[Conversation Title] Failed to persist:', error.message);
  });
}

// 🌐 Global Link Interceptor: Guarantee all links in messages open in new tab with security attributes
document.addEventListener('click', (e) => {
  const link = e.target.closest('#messages-container a[href]');
  if (link && link.href) {
    const hrefAttr = link.getAttribute('href') || '';
    if (!hrefAttr.startsWith('#') && !hrefAttr.startsWith('javascript:')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
  }
});

// Window Exports for Context Usage, Modals & Queued Messages
window.showContextModal = showContextModal;
window.hideContextModal = hideContextModal;
window.updateContextPill = updateContextPill;
window.startLowContextContinuation = startLowContextContinuation;
window.getCachedConversations = () => cachedConversations;
window.setPendingQueuedMessage = setPendingQueuedMessage;
window.clearPendingQueuedMessage = clearPendingQueuedMessage;
window.getPendingQueuedMessage = getPendingQueuedMessageForRole;
window.getQueuedMessageCount = roleId => getQueuedMessagesForRole(roleId).length;

// ⏳ Queued Message Capsule Event Listeners
document.addEventListener('DOMContentLoaded', () => {
  hydrateRoleMessageQueue().then(() => {
    renderQueuedMessageCapsule();
    updateSendButtonMode();
    if (!getActiveRoleStream()) flushQueuedBtwMessage();
  }).catch(() => {});
  const queuedBody = document.getElementById('queued-msg-body');
  const queuedCancelBtn = document.getElementById('queued-msg-cancel-btn');
  const queuedInterruptBtn = document.getElementById('queued-msg-interrupt-btn');

  // Click Body -> Call message back to textarea for editing
  if (queuedBody) {
    queuedBody.addEventListener('click', async () => {
      const pendingQueuedMessage = currentConversationQueuedMessages()[0] || null;
      if (!pendingQueuedMessage) return;
      const text = pendingQueuedMessage.text || '';
      await removePendingQueuedMessage(pendingQueuedMessage).catch(() => null);
      if (promptInput) {
        promptInput.value = text;
        promptInput.focus();
        promptInput.style.height = 'auto';
        promptInput.style.height = Math.min(promptInput.scrollHeight, 120) + 'px';
        updateSendButtonMode();
      }
      if (typeof window.haptic === 'function') window.haptic('light');
    });
  }

  // Click Cancel -> Drop queued message
  if (queuedCancelBtn) {
    queuedCancelBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const pendingQueuedMessage = currentConversationQueuedMessages()[0] || null;
      if (pendingQueuedMessage) {
        await removePendingQueuedMessage(pendingQueuedMessage).catch(() => null);
        flushQueuedBtwMessage();
      }
      if (typeof window.haptic === 'function') window.haptic([15, 15]);
    });
  }

  // Interrupt is a handoff, never a destructive dequeue. The queued record
  // remains until /api/chat confirms the next turn was actually accepted.
  if (queuedInterruptBtn) {
    queuedInterruptBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const message = currentConversationQueuedMessages()[0] || null;
      if (!message) return;
      if (typeof window.haptic === 'function') window.haptic('heavy');
      if (queuedMessageDelivery.isFailed(message.id)) queuedMessageDelivery.retry(message.roleId, message.id);
      if (getActiveRoleStream(message.roleId)) {
        queuedDeliveryStatusById.set(message.id, { status: 'waiting' });
        renderQueuedMessageCapsule();
        await stopGeneration();
      }
      flushQueuedBtwMessage();
    });
  }
});
