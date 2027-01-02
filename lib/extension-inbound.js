'use strict';

const crypto = require('node:crypto');

const CLIENT_MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{16,100}$/;

function sanitizeBrowserUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return (url.origin + url.pathname).slice(0, 1200);
  } catch (_) {
    return '';
  }
}

function createExtensionInboundHandler({ getActiveRole, enqueueFallback, roleSubmitter } = {}) {
  if (typeof getActiveRole !== 'function' || typeof enqueueFallback !== 'function' ||
      typeof roleSubmitter?.submit !== 'function') {
    throw new TypeError('Extension inbound dispatcher dependencies are required');
  }

  return async function handleExtensionInbound(payload = {}) {
    const role = await getActiveRole();
    if (!role || typeof role.id !== 'string' || !role.id) {
      const queued = enqueueFallback(payload);
      return queued ? { ...queued, dispatchStatus: queued.dispatchStatus || 'waiting-for-pocket' } : null;
    }

    const text = String(payload.text || payload.message || '').trim().slice(0, 4500);
    if (!text) return null;
    const requestId = CLIENT_MESSAGE_ID_PATTERN.test(String(payload.clientMessageId || ''))
      ? String(payload.clientMessageId)
      : crypto.randomUUID();
    const pageUrl = sanitizeBrowserUrl(payload.url);
    const prompt = `[Web] ${text}${pageUrl ? `\nURL: ${pageUrl}` : ''}`.slice(0, 5000);
    const receipt = await roleSubmitter.submit({
      request_id: requestId,
      role_id: role.id,
      prompt,
      image_path: '',
      source: 'browser-extension'
    });

    if (receipt?.status === 'queued') {
      Promise.resolve(roleSubmitter.drain(role.id)).catch(() => {});
    }

    return {
      id: receipt?.requestId || requestId,
      source: 'BrowserExtension',
      text,
      roleId: role.id,
      roleName: String(role.name || role.id).slice(0, 120),
      dispatchStatus: String(receipt?.status || 'queued'),
      received_at: Number(receipt?.createdAt) || Date.now()
    };
  };
}

module.exports = { createExtensionInboundHandler, sanitizeBrowserUrl };
