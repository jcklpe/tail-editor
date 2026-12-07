<script setup lang="ts">
  // Structured main-canvas page for editor-level workspace & local preview server settings.
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import {
    closeSettingsView,
    liveDocUrl,
    openExternalUrl,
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
  import { loadCustomThemeJson, resetCustomTheme, setAppearance, themeState, type AppearanceMode } from '../theme';
  import Icon from './Icon.vue';

  const contentDraft = ref('');
  const frontendDraft = ref('');
  const siteThemeDraft = ref('');
  const commandDraft = ref('');
  const urlDraft = ref('');
  const serverUrlDraft = ref('');
  const themeFileInput = ref<HTMLInputElement | null>(null);
  const themeError = ref('');
  let pollTimer: number | undefined;

  function syncDrafts() {
    contentDraft.value = state.dir;
    frontendDraft.value = state.frontendDir;
    siteThemeDraft.value = state.siteThemeDir;
    commandDraft.value = state.frontendCmd || 'corepack pnpm start:frontend';
    urlDraft.value = state.liveUrl || 'http://my-website.localhost';
    serverUrlDraft.value = state.serverUrl || 'http://127.0.0.1:3001';
  }

  watch(
    () => state.activeView,
    (view) => {
      window.clearInterval(pollTimer);
      if (view === 'editor-settings') {
        syncDrafts();
        void refreshFrontendStatus();
        pollTimer = window.setInterval(() => {
          if (state.activeView === 'editor-settings') void refreshFrontendStatus();
        }, 2500);
      }
    },
    { immediate: true },
  );

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && state.activeView === 'editor-settings') closeSettingsView();
  }

  async function browseContent() {
    await pickFolder();
    contentDraft.value = state.dir;
  }

  async function browseFrontend() {
    const picked = await pickFrontendFolder();
    if (picked) frontendDraft.value = picked;
  }

  async function browseSiteTheme() {
    const picked = await pickFrontendFolder();
    if (picked) siteThemeDraft.value = picked;
  }

  function changeAppearance(mode: AppearanceMode) {
    setAppearance(mode);
    void saveEditorSettings({ appearance: mode });
  }

  async function onThemeFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    themeError.value = '';
    try {
      const text = await file.text();
      loadCustomThemeJson(text);
    } catch (error) {
      themeError.value = (error as Error).message;
    }
  }

  async function saveAll() {
    await saveEditorSettings({
      contentDir: contentDraft.value,
      frontendDir: frontendDraft.value,
      siteThemeDir: siteThemeDraft.value,
      frontendCmd: commandDraft.value,
      liveUrl: urlDraft.value,
      serverUrl: serverUrlDraft.value,
      appearance: themeState.appearance,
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
  <section class="settings-page" aria-label="Editor Settings" @click.stop>
    <header class="settings-page-head">
      <div>
        <p class="inspector-label">Application</p>
        <h1 class="settings-page-title">Editor Settings</h1>
        <p class="inspector-meta">Workspace folders and local preview server (synced with <code>content.toml</code> &amp; <code>tailless.local.toml</code>).</p>
      </div>
      <button type="button" class="btn-with-icon settings-back-btn" @click="closeSettingsView">
        <Icon name="arrow-left" :size="15" />Back to writing
      </button>
    </header>

    <div class="settings-page-body">
      <section class="sheet-section">
        <h3>Appearance &amp; Editor Theme</h3>
        <p class="sheet-help">
          Active theme: <strong>{{ themeState.theme.name }}</strong>
          <span class="inspector-meta"> ({{ themeState.isCustom ? 'Custom JSON' : 'Bundled default' }})</span>
        </p>
        <div class="segmented" role="group" aria-label="Appearance mode">
          <button type="button" :class="{ 'is-active': themeState.appearance === 'system' }" @click="changeAppearance('system')">System</button>
          <button type="button" :class="{ 'is-active': themeState.appearance === 'light' }" @click="changeAppearance('light')">Light</button>
          <button type="button" :class="{ 'is-active': themeState.appearance === 'dark' }" @click="changeAppearance('dark')">Dark</button>
        </div>
        <div class="sheet-server-actions" style="margin-top: 10px">
          <button type="button" class="btn-with-icon" @click="themeFileInput?.click()">
            <Icon name="upload" :size="14" />Load theme JSON…
          </button>
          <button v-if="themeState.isCustom" type="button" @click="resetCustomTheme()">Reset to bundled theme</button>
          <input ref="themeFileInput" type="file" accept=".json,application/json" hidden @change="onThemeFile" />
        </div>
        <p v-if="themeError" class="sheet-help" style="color: var(--danger)">{{ themeError }}</p>
      </section>

      <section class="sheet-section">
        <h3>Content Folder</h3>
        <p class="sheet-help">Directory holding your content-graph JSON documents and <code>media/</code> folder.</p>
        <label>
          Content directory
          <div class="inline-row">
            <input v-model="contentDraft" placeholder="/path/to/content" />
            <button type="button" class="btn-with-icon" @click="browseContent"><Icon name="folder" :size="14" />Browse…</button>
            <button type="button" @click="contentDraft && openFolder(contentDraft)">Open</button>
          </div>
        </label>
        <label style="margin-top: 10px">
          Site theme folder (<code>site-theme/0.1</code>)
          <div class="inline-row">
            <input v-model="siteThemeDraft" placeholder="Auto-detected sibling *-site-theme folder" />
            <button type="button" class="btn-with-icon" @click="browseSiteTheme"><Icon name="folder" :size="14" />Browse…</button>
          </div>
        </label>
        <p v-if="state.siteThemeDir" class="inspector-meta" style="margin-top: 6px">
          Loaded {{ state.siteTheme.contentTypes.length }} content types · {{ state.siteTheme.blocks.length }} block contracts · {{ state.siteTheme.templates.length }} templates from <code>{{ state.siteThemeDir }}</code>
        </p>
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

      <section class="sheet-section">
        <h3>About tail-editor</h3>
        <p class="sheet-help">
          <code>tail-editor</code> v0.1.0 (<code>AGPL-3.0-only</code>) — a distraction-free, local-first writing and publishing editor that keeps all your drafts, pages, and media in ordinary folders on your computer.
        </p>
        <div class="sheet-server-actions">
          <button
            type="button"
            class="btn-with-icon"
            @click="openExternalUrl('https://github.com/jcklpe/tail-editor')"
          >
            <Icon name="external-link" :size="14" />GitHub Repository
          </button>
          <button
            type="button"
            class="btn-with-icon"
            @click="openExternalUrl('https://github.com/jcklpe/tail-editor/issues')"
          >
            <Icon name="external-link" :size="14" />Report a Bug
          </button>
          <button
            type="button"
            class="btn-with-icon"
            @click="openExternalUrl('https://github.com/jcklpe/tail-editor/discussions')"
          >
            <Icon name="external-link" :size="14" />Feature Requests (Discussions)
          </button>
        </div>
      </section>
    </div>

    <footer class="settings-page-foot">
      <span class="sheet-foot-note">Saved to <code>content.toml</code> &amp; <code>tailless.local.toml</code></span>
      <div class="sheet-foot-actions">
        <button type="button" class="btn-with-icon primary-action" @click="saveAll">Save editor settings</button>
        <button type="button" @click="closeSettingsView">Done</button>
      </div>
    </footer>
  </section>
</template>
