<script setup lang="ts">
  // Full-page sheet modal for editor-level workspace & local preview server settings (distinct from Content/Site settings).
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import {
    liveDocUrl,
    openFolder,
    openLiveDoc,
    pickFolder,
    pickFrontendFolder,
    refreshFrontendStatus,
    saveEditorSettings,
    startFrontendServer,
    state,
    stopFrontendServer,
  } from '../editor';
  import Icon from './Icon.vue';

  const contentDraft = ref('');
  const frontendDraft = ref('');
  const commandDraft = ref('');
  const urlDraft = ref('');
  const serverUrlDraft = ref('');
  let pollTimer: number | undefined;

  function syncDrafts() {
    contentDraft.value = state.dir;
    frontendDraft.value = state.frontendDir;
    commandDraft.value = state.frontendCmd || 'corepack pnpm start:frontend';
    urlDraft.value = state.liveUrl || 'http://my-website.localhost';
    serverUrlDraft.value = state.serverUrl || 'http://127.0.0.1:3001';
  }

  watch(
    () => state.editorSettingsOpen,
    (open) => {
      window.clearInterval(pollTimer);
      if (open) {
        syncDrafts();
        void refreshFrontendStatus();
        pollTimer = window.setInterval(() => {
          if (state.editorSettingsOpen) void refreshFrontendStatus();
        }, 2500);
      }
    },
    { immediate: true },
  );

  function close() {
    state.editorSettingsOpen = false;
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && state.editorSettingsOpen) close();
  }

  async function browseContent() {
    await pickFolder();
    contentDraft.value = state.dir;
  }

  async function browseFrontend() {
    const picked = await pickFrontendFolder();
    if (picked) frontendDraft.value = picked;
  }

  async function saveAll() {
    await saveEditorSettings({
      contentDir: contentDraft.value,
      frontendDir: frontendDraft.value,
      frontendCmd: commandDraft.value,
      liveUrl: urlDraft.value,
      serverUrl: serverUrlDraft.value,
    });
  }

  async function startServer() {
    await saveAll();
    await startFrontendServer();
  }

  onMounted(() => window.addEventListener('keydown', onKeydown));
  onBeforeUnmount(() => {
    window.clearInterval(pollTimer);
    window.removeEventListener('keydown', onKeydown);
  });
</script>

<template>
  <div v-if="state.editorSettingsOpen" class="modal-backdrop sheet-backdrop" @click.self="close">
    <section class="editor-settings-sheet" role="dialog" aria-modal="true" aria-label="Editor Settings">
      <header class="sheet-head">
        <div>
          <p class="inspector-label">Application</p>
          <h2 class="sheet-title">Editor Settings</h2>
          <p class="inspector-meta">Workspace folders and local preview server (synced with <code>content.toml</code> &amp; <code>tailless.local.toml</code>).</p>
        </div>
        <button type="button" class="btn-with-icon sheet-close-btn" @click="close">
          <Icon name="close" :size="15" />Close
        </button>
      </header>

      <div class="sheet-body">
        <section class="sheet-section">
          <h3>Content Folder</h3>
          <p class="sheet-help">Directory holding your content-graph JSON documents and <code>media/</code> folder.</p>
          <label>
            Content directory
            <div class="inline-row">
              <input v-model="contentDraft" placeholder="/path/to/my-website-content" />
              <button type="button" class="btn-with-icon" @click="browseContent"><Icon name="folder" :size="14" />Browse…</button>
              <button type="button" @click="contentDraft && openFolder(contentDraft)">Open</button>
            </div>
          </label>
        </section>

        <section class="sheet-section">
          <h3>Local Frontend Preview</h3>
          <p class="sheet-help">Select your decoupled frontend repo, pretty preview domain, and underlying numeric dev-server address.</p>
          <div class="sheet-grid">
            <label>
              Frontend repository folder
              <div class="inline-row">
                <input v-model="frontendDraft" placeholder="/path/to/my-website-frontend" />
                <button type="button" class="btn-with-icon" @click="browseFrontend"><Icon name="folder" :size="14" />Browse…</button>
              </div>
            </label>
            <label>
              Dev server command
              <input v-model="commandDraft" placeholder="corepack pnpm start:frontend" />
            </label>
            <div class="sheet-url-row">
              <label>
                Preview URL (pretty name)
                <input v-model="urlDraft" type="url" placeholder="http://my-website.localhost" />
              </label>
              <label>
                Local dev server address
                <input v-model="serverUrlDraft" type="url" placeholder="http://127.0.0.1:3001" />
              </label>
            </div>
          </div>

          <div class="sheet-server-card">
            <div class="sheet-server-head">
              <div class="sheet-server-status">
                <span class="server-pill" :class="{ 'is-up': state.frontendStatus.reachable, 'is-starting': state.frontendStarting }">
                  <span class="status-dot" />
                  {{
                    state.frontendStatus.reachable
                      ? `Running${state.frontendStatus.pid ? ` · PID ${state.frontendStatus.pid}` : ''}`
                      : state.frontendStarting || state.frontendStatus.managedRunning
                        ? 'Starting…'
                        : 'Stopped'
                  }}
                </span>
                <span class="sheet-server-addr">
                  <code>{{ serverUrlDraft || state.serverUrl }}</code>
                  <span aria-hidden="true">→</span>
                  <code>{{ urlDraft || state.liveUrl }}</code>
                </span>
              </div>
              <div class="sheet-server-actions">
                <button
                  v-if="!state.frontendStatus.reachable && !state.frontendStatus.managedRunning"
                  type="button"
                  class="btn-with-icon primary-action"
                  :disabled="!frontendDraft.trim() || state.frontendStarting"
                  @click="startServer"
                >
                  <Icon name="play" :size="13" />Start local preview
                </button>
                <button
                  v-if="state.frontendStatus.managedRunning"
                  type="button"
                  class="btn-with-icon danger"
                  @click="stopFrontendServer"
                >
                  Stop frontend
                </button>
                <button type="button" class="btn-with-icon" @click="refreshFrontendStatus()"><Icon name="refresh" :size="14" />Refresh</button>
                <button v-if="state.frontendStatus.reachable && (liveDocUrl() || urlDraft)" type="button" class="btn-with-icon" @click="openLiveDoc()">
                  <Icon name="external-link" :size="14" />View live preview
                </button>
              </div>
            </div>
            <pre v-if="state.frontendStatus.logs.length" class="frontend-logs">{{ state.frontendStatus.logs.join('\n') }}</pre>
          </div>
        </section>
      </div>

      <footer class="sheet-foot">
        <span class="sheet-foot-note">Saved to <code>content.toml</code> &amp; <code>tailless.local.toml</code></span>
        <div class="sheet-foot-actions">
          <button type="button" class="btn-with-icon primary-action" @click="saveAll">Save editor settings</button>
          <button type="button" @click="close">Done</button>
        </div>
      </footer>
    </section>
  </div>
</template>
