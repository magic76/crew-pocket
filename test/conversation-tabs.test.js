'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public', 'css', 'crew-home.css'), 'utf8');
const chat = fs.readFileSync(path.join(root, 'public', 'js', 'chat.js'), 'utf8');

assert.match(html, /id="conversation-tabs-bar"[^>]*aria-label="Pocket 對話分頁"/);
assert.match(html, /id="conversation-tab-new"[^>]*aria-label="開啟副對話"/);
assert.match(css, /body:not\(\[data-primary-tab="chat"\]\) #conversation-tabs-bar \{ display: none; \}/);
assert.match(chat, /const MAX_OPEN_CONVERSATION_TABS = 8/);
assert.match(chat, /crew_open_conversation_tabs:/, 'tabs persist separately for each Role');
assert.match(chat, /async function openNewConversationTab/);
assert.match(chat, /async function activateConversationTab/);
assert.match(chat, /先送出或清除輸入內容，再切換對話分頁/);
assert.match(chat, /目前對話回覆完成後，就能開啟副對話/);
assert.match(chat, /function closeConversationTab/);
assert.match(chat, /function conversationStreamKey\(roleId, provider = currentProvider, conversationId = currentConversationId\)/,
  'active stream identity is isolated by Role, Provider, and conversation');
assert.match(chat, /liveConversationViewCache = new Map\(\)/,
  'a running conversation can keep its view while another tab is opened');
const closeHandler = chat.slice(chat.indexOf('function closeConversationTab'), chat.indexOf('conversationTabNewButton?.addEventListener'));
assert.doesNotMatch(closeHandler, /fetch\(|method:\s*['"]DELETE['"]/, 'closing a tab must preserve its saved conversation');
assert.match(chat, /if \(hasActiveRoleStream\(roleId\)\) \{/,
  'the new tab action must not interrupt a turn that is already running');

console.log('conversation-tabs: persistent Role-scoped tabs and safe navigation affordances passed');
