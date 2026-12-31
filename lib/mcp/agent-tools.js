// P0: one trusted MCP connection maps to one Role; tool args never select an identity.
// Do not mount this globally on a Codex app-server shared by multiple Roles.
const { getRole, listRoles } = require('../roles');
const { getRoleRuntime } = require('../role-runtime');
const { defaultMemoryProvider } = require('../memory');
const { defaultSkillRegistry } = require('../skills/registry');
const { availableSkills, toMarkdown, syncFile } = require('../skills/native');
const { sendCrewMessage, getCrewInbox } = require('../crew-messages');
const { defaultMemoryCandidateStore } = require('./memory-candidates');
const { defaultCrewTaskStore } = require('./tasks');
const { defaultSocialPublisherScheduler } = require('../social-publisher-scheduler');
const { getAutoCompactSettings } = require('../context/auto-compact-store');
const { listArchive, curateArchive, recallArchive, proposeCompaction } = require('../context/self-managed');

function requiredString(value, name, max = 4000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(name + ' must be a non-empty string (max ' + max + ' chars)');
  }
  return value.trim();
}
function clamp(value, fallback, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(max, Math.trunc(parsed))) : fallback;
}

function createCrewMcpTools({
  roleId,
  resolveRole = getRole,
  resolveRoles = listRoles,
  resolveRuntime = getRoleRuntime,
  memoryProvider = defaultMemoryProvider,
  skillRegistry = defaultSkillRegistry,
  candidateStore = defaultMemoryCandidateStore,
  taskStore = defaultCrewTaskStore,
  extensionCommand = null,
  extensionContext = null,
  extensionApiResponse = null,
  sendMessage = sendCrewMessage,
  getInbox = getCrewInbox
} = {}) {
  const boundRoleId = requiredString(roleId, 'Bound Role ID', 160);
  if (!/^[A-Za-z0-9._-]{1,160}$/.test(boundRoleId)) throw new Error('Invalid bound Role ID');

  async function identity() {
    const role = await resolveRole(boundRoleId);
    if (!role || role.id !== boundRoleId) throw new Error('Bound Role does not exist');
    const runtime = await resolveRuntime(boundRoleId);
    return { role, runtime };
  }


  async function contextIdentity() {
    const { runtime } = await identity();
    if (!(await getAutoCompactSettings()).enabled) {
      throw new Error('Self-managed Context is disabled in AutoCompact settings');
    }
    if (!runtime?.providerId || !runtime?.conversationId) {
      throw new Error('No active Role conversation to manage');
    }
    return { roleId: boundRoleId, provider: runtime.providerId,
      conversationId: runtime.conversationId };
  }

  async function enabledDebugPageContext() {
    if (typeof extensionCommand !== 'function') throw new Error('Browser extension command bridge is unavailable');
    const response = await extensionCommand({ action: 'EVAL', code: 'location.href' });
    if (!response || response.status !== 'OK') {
      throw new Error(String(response?.message || 'Enable page debugging in the extension popup first').slice(0, 400));
    }
    let pageUrl = response.data?.result;
    try { pageUrl = JSON.parse(pageUrl); } catch (_) {}
    try {
      const parsed = new URL(String(pageUrl || ''));
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid protocol');
      parsed.search = '';
      parsed.hash = '';
      return {
        pageUrl: parsed.origin + parsed.pathname,
        tabId: Number.isInteger(response.data?.tabId) ? response.data.tabId : null
      };
    } catch (_) {
      throw new Error('Could not identify the enabled browser page');
    }
  }

  return Object.freeze({
    async crew_whoami() {
      const { role, runtime } = await identity();
      return {
        role: {
          id: role.id,
          name: role.name,
          description: role.description || '',
          projectId: role.projectId || null,
          systemContext: role.systemContext || '',
          skills: role.skills || []
        },
        runtime: runtime ? {
          providerId: runtime.providerId,
          conversationId: runtime.conversationId || null,
          model: runtime.model || null,
          workspace: runtime.workspace || null
        } : null
      };
    },

    async crew_list_roles() {
      await identity();
      const roles = await resolveRoles();
      // Other agents' private instructions, workspaces and memories are not listed.
      return { roles: roles.map(role => ({
        id: role.id, name: role.name, description: role.description || '',
        isSelf: role.id === boundRoleId
      })) };
    },

    async crew_get_inbox({ limit = 20 } = {}) {
      await identity();
      return { messages: await getInbox(boundRoleId, { undeliveredOnly: true, limit: clamp(limit, 20, 50) }) };
    },

    async crew_send_message({ toRoleId, message, replyToId } = {}) {
      await identity();
      const to = requiredString(toRoleId, 'Recipient Role ID', 160);
      if (!/^[A-Za-z0-9._-]{1,160}$/.test(to) || to === boundRoleId || to === '*' || to.startsWith('tag:')) {
        throw new Error('Recipient must be a different concrete Role');
      }
      const content = requiredString(message, 'Message', 4000);
      const reply = replyToId ? requiredString(replyToId, 'Reply ID', 160) : null;
      const sent = await sendMessage({
        fromRoleId: boundRoleId, toRoleId: to, content, replyToId: reply
      });
      return { messageId: sent.id, fromRoleId: boundRoleId, toRoleId: to, status: 'queued' };
    },

    async crew_request_social_publisher_schedule({ intervalMinutes = 30 } = {}) {
      const { role } = await identity();
      const status = await defaultSocialPublisherScheduler.requestSchedule({
        roleId: role.id,
        intervalMinutes
      });
      return {
        status: 'pending_user_confirmation',
        intervalMinutes: status.requestedSchedule?.intervalMinutes || 30,
        enabled: status.enabled,
        note: '排程請求已記錄；必須由使用者在社群工作台確認啟用。'
      };
    },

    async crew_recall({ query = '', limit = 6 } = {}) {
      const { role, runtime } = await identity();
      if (typeof query !== 'string' || query.length > 1000) throw new Error('Query must be under 1000 characters');
      const scopes = ['ROLE', 'GLOBAL'];
      if (role.projectId) scopes.push('PROJECT');
      if (runtime?.conversationId) scopes.push('SESSION');
      const hits = await memoryProvider.recall({
        text: query, scopes, roleId: boundRoleId, projectId: role.projectId || null,
        conversationId: runtime?.conversationId || null,
        limit: clamp(limit, 6, 10), maxChars: 4000
      });
      return { memories: hits.map(hit => ({
        id: hit.record.id, text: hit.record.text, scope: hit.record.scope,
        kind: hit.record.kind, confidence: hit.record.confidence,
        provenance: hit.record.provenance, score: hit.score
      })) };
    },

    async crew_skill_list({ limit = 20 } = {}) {
      await identity();
      const { skills } = await skillRegistry.list(boundRoleId);
      return { skills: availableSkills(skills, clamp(limit, 20, 40)) };
    },

    async crew_skill_get({ skillId } = {}) {
      await identity();
      const id = requiredString(skillId, 'Skill ID', 160);
      if (!/^[A-Za-z0-9._-]{1,160}$/.test(id)) throw new Error('Invalid Skill ID');
      const { skills } = await skillRegistry.list(boundRoleId);
      const found = skills.find(item => item.id === id);
      if (!found || !availableSkills([found], 1).length) {
        throw new Error('Verified active Skill not found for this Role');
      }
      // Materialize approved SKILL.md lazily for installations upgraded from
      // the JSON registry. Never expose other-role or Candidate files.
      const filePath = await syncFile(found);
      return { id, markdown: toMarkdown(found), filePath, source: 'role-skill-dna' };
    },

    async crew_handoff({ toRoleId, task, parentTaskId = null, timeoutMinutes = 30 } = {}) {
      await identity();
      const to = requiredString(toRoleId, 'Recipient Role ID', 160);
      const body = requiredString(task, 'Task', 4000);
      const result = await taskStore.create({
        fromRoleId: boundRoleId, toRoleId: to, task: body,
        parentTaskId: parentTaskId || null, timeoutMinutes
      });
      return { taskId: result.id, status: result.status,
        toRoleId: result.toRoleId, duplicate: result.duplicate === true };
    },

    async crew_get_task_status({ taskId } = {}) {
      await identity();
      const id = requiredString(taskId, 'Task ID', 80);
      const result = await taskStore.status(id, boundRoleId);
      return { taskId: result.id, fromRoleId: result.fromRoleId,
        toRoleId: result.toRoleId, parentTaskId: result.parentTaskId,
        status: result.status, result: result.result, error: result.error,
        createdAt: result.createdAt, updatedAt: result.updatedAt };
    },

    async crew_report_done({ taskId, summary } = {}) {
      await identity();
      return taskStore.report(
        boundRoleId, requiredString(taskId, 'Task ID', 80),
        requiredString(summary, 'Summary', 2000)
      );
    },


    async crew_context_propose({ summary, keepIds = [] } = {}) {
      return proposeCompaction(await contextIdentity(), { summary, keepIds });
    },

    async crew_context_list({ limit = 15 } = {}) {
      return listArchive(await contextIdentity(), { limit });
    },

    async crew_context_curate({ items } = {}) {
      return curateArchive(await contextIdentity(), { items });
    },

    async crew_context_recall({ id, offset = 0, maxChars = 6000 } = {}) {
      return recallArchive(await contextIdentity(), { id, offset, maxChars });
    },

    async crew_propose_memory({ text, kind = 'experience', tags = [], evidence = [] } = {}) {
      const { role, runtime } = await identity();
      const claim = requiredString(text, 'Memory candidate text', 2000);
      const candidate = await candidateStore.propose({
        roleId: boundRoleId, projectId: role.projectId || null,
        conversationId: runtime?.conversationId || null,
        text: claim, kind, tags, evidence
      });
      return { candidateId: candidate.id, status: 'pending_review', duplicate: candidate.duplicate === true };
    },

    async crew_extension_page_eval({ code } = {}) {
      await identity();
      const source = requiredString(code, 'JavaScript code', 8 * 1024);
      if (typeof extensionCommand !== 'function') throw new Error('Browser extension command bridge is unavailable');
      const response = await extensionCommand({ action: 'EVAL', code: source });
      if (!response || response.status !== 'OK') {
        throw new Error(String(response?.message || 'Page JavaScript debugging failed').slice(0, 400));
      }
      return response.data || response;
    },

    async crew_extension_page_action({ action, selector, text, direction, y } = {}) {
      await identity();
      const allowedActions = new Set(['CLICK', 'TYPE', 'SCROLL']);
      const normalizedAction = String(action || '').toUpperCase();
      if (!allowedActions.has(normalizedAction)) throw new Error('Page action must be CLICK, TYPE, or SCROLL');
      const command = { action: normalizedAction };
      if (selector !== undefined) command.selector = requiredString(selector, 'CSS selector', 500);
      if (text !== undefined) command.text = String(text).slice(0, 2000);
      if (direction !== undefined) command.direction = String(direction).slice(0, 20);
      if (y !== undefined) {
        const position = Number(y);
        if (!Number.isFinite(position) || Math.abs(position) > 1000000) throw new Error('Scroll position is invalid');
        command.y = position;
      }
      if (normalizedAction === 'CLICK' && !command.selector && !command.text) throw new Error('CLICK requires a selector or exact text');
      if (normalizedAction === 'TYPE' && (!command.selector || command.text === undefined)) throw new Error('TYPE requires a selector and text');
      if (normalizedAction === 'SCROLL' && command.y === undefined && !['top', 'bottom'].includes(command.direction)) throw new Error('SCROLL requires y or direction top/bottom');
      if (typeof extensionCommand !== 'function') throw new Error('Browser extension command bridge is unavailable');
      const response = await extensionCommand({ ...command, requireDebugPermission: true });
      if (!response || response.status !== 'OK') throw new Error(String(response?.message || 'Page action failed').slice(0, 400));
      return response.data || response;
    },

    async crew_extension_agent_message({ state = 'progress', message } = {}) {
      await identity();
      const allowedStates = new Set(['started', 'progress', 'waiting', 'complete', 'blocked', 'error']);
      const normalizedState = String(state || 'progress').toLowerCase();
      if (!allowedStates.has(normalizedState)) throw new Error('Unsupported agent message state');
      const text = requiredString(message, 'Agent message', 1000);
      if (typeof extensionCommand !== 'function') throw new Error('Browser extension command bridge is unavailable');
      const response = await extensionCommand({ action: 'AGENT_MESSAGE', state: normalizedState, message: text });
      if (!response || response.status !== 'OK') throw new Error(String(response?.message || 'Could not notify the extension').slice(0, 400));
      return response.data || response;
    },

    async crew_extension_debug_context() {
      await identity();
      if (typeof extensionContext !== 'function') throw new Error('Browser extension debug context is unavailable');
      const page = await enabledDebugPageContext();
      return extensionContext(page.pageUrl, page.tabId);
    },

    async crew_extension_api_capture_start({ urlIncludes } = {}) {
      await identity();
      const route = requiredString(urlIncludes, 'API URL fragment', 400);
      if (route.includes('*') || /[\r\n]/.test(route)) throw new Error('API URL fragment must be explicit and cannot contain wildcards');
      if (typeof extensionCommand !== 'function') throw new Error('Browser extension command bridge is unavailable');
      const response = await extensionCommand({
        action: 'ARM_API_RESPONSE_CAPTURE',
        urlIncludes: route,
        durationMs: 15000,
        maxBytes: 16384,
        requireDebugPermission: true
      });
      if (!response || response.status !== 'OK') {
        throw new Error(String(response?.message || 'Could not arm API response capture').slice(0, 400));
      }
      return { ...response.data, instruction: 'Trigger this API on the page within 15 seconds, then call crew_extension_api_response_read.' };
    },

    async crew_extension_api_response_read() {
      await identity();
      if (typeof extensionApiResponse !== 'function') throw new Error('Browser extension API capture reader is unavailable');
      const page = await enabledDebugPageContext();
      const response = await extensionApiResponse(page.pageUrl, page.tabId);
      return response || { ready: false, message: 'No captured API response is available yet. Start a capture and trigger the matching request in the browser tab.' };
    }
  });
}

module.exports = { createCrewMcpTools };
