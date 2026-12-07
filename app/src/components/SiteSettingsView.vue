<script setup lang="ts">
  // Structured main-canvas page for global site & footer metadata (stored in site-settings.json).
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { closeSettingsView, loadSiteSettings, openEditorSettings, saveSiteSettings, state } from '../editor';
  import Icon from './Icon.vue';

  interface LinkRow {
    label: string;
    url: string;
  }

  const siteTitle = ref('');
  const siteDescription = ref('');
  const footerHeading = ref('');
  const footerBody = ref('');
  const footerNote = ref('');
  const footerLinks = ref<LinkRow[]>([]);

  function syncDrafts() {
    const doc = state.siteSettingsDoc;
    if (!doc) return;
    siteTitle.value = String(doc.siteTitle ?? '');
    siteDescription.value = String(doc.siteDescription ?? '');
    footerHeading.value = String(doc.footerHeading ?? '');
    footerBody.value = String(doc.footerBody ?? '');
    footerNote.value = String(doc.footerNote ?? '');
    footerLinks.value = Array.isArray(doc.footerLinks)
      ? (doc.footerLinks as Record<string, unknown>[]).map((row) => ({
          label: String(row?.label ?? ''),
          url: String(row?.url ?? ''),
        }))
      : [];
  }

  watch(
    () => state.siteSettingsDoc,
    () => syncDrafts(),
    { immediate: true, deep: true },
  );

  watch(
    () => state.activeView,
    (view) => {
      if (view === 'site-settings') void loadSiteSettings();
    },
    { immediate: true },
  );

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && state.activeView === 'site-settings') closeSettingsView();
  }

  function moveRow(index: number, delta: -1 | 1) {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= footerLinks.value.length) return;
    const copy = [...footerLinks.value];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIndex, 0, item!);
    footerLinks.value = copy;
  }

  function addLink() {
    footerLinks.value = [...footerLinks.value, { label: '', url: '' }];
  }

  function removeLink(index: number) {
    footerLinks.value = footerLinks.value.filter((_, i) => i !== index);
  }

  async function saveAll() {
    await saveSiteSettings({
      siteTitle: siteTitle.value.trim() || null,
      siteDescription: siteDescription.value.trim() || null,
      footerHeading: footerHeading.value.trim() || null,
      footerBody: footerBody.value.trim() || null,
      footerNote: footerNote.value.trim() || null,
      footerLinks: footerLinks.value.map((row) => ({ label: row.label, url: row.url })),
    });
  }

  onMounted(() => window.addEventListener('keydown', onKeydown));
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <section class="settings-page" aria-label="Site Settings" @click.stop>
    <header class="settings-page-head">
      <div>
        <p class="inspector-label">Website</p>
        <h1 class="settings-page-title">Site Settings</h1>
        <p class="inspector-meta">Global site title, description, and footer navigation stored in <code>site-settings.json</code>.</p>
      </div>
      <button type="button" class="btn-with-icon settings-back-btn" @click="closeSettingsView">
        <Icon name="arrow-left" :size="15" />Back to writing
      </button>
    </header>

    <div v-if="!state.dir" class="settings-empty-card">
      <p class="sheet-help">No content folder is currently open. Open or pick a content folder first to store site settings.</p>
      <button type="button" class="btn-with-icon" @click="openEditorSettings"><Icon name="settings" :size="14" />Open Editor Settings</button>
    </div>

    <div v-else class="settings-page-body">
      <section class="sheet-section">
        <h3>Site Identity</h3>
        <div class="sheet-grid">
          <label>
            Site title
            <input v-model="siteTitle" placeholder="My Website" />
          </label>
          <label>
            Site description
            <textarea v-model="siteDescription" rows="3" placeholder="Short default description for the site" />
          </label>
        </div>
      </section>

      <section class="sheet-section">
        <h3>Footer</h3>
        <div class="sheet-grid">
          <label>
            Footer heading
            <input v-model="footerHeading" placeholder="Bottom line, still up front." />
          </label>
          <label>
            Footer body
            <textarea v-model="footerBody" rows="3" placeholder="Short footer summary…" />
          </label>
          <label>
            Footer note
            <input v-model="footerNote" placeholder="Optional footnote or colophon" />
          </label>
        </div>
      </section>

      <section class="sheet-section">
        <h3>Footer Links</h3>
        <p class="sheet-help">Structured navigation links displayed in the global site footer.</p>
        <div class="sheet-grid">
          <div v-for="(link, idx) in footerLinks" :key="idx" class="repeater-card">
            <div class="repeater-header">
              <span>Link {{ idx + 1 }}</span>
              <span class="repeater-actions">
                <button type="button" title="Move link up" :disabled="idx === 0" @click="moveRow(idx, -1)"><Icon name="arrow-up" :size="14" /></button>
                <button type="button" title="Move link down" :disabled="idx === footerLinks.length - 1" @click="moveRow(idx, 1)"><Icon name="arrow-down" :size="14" /></button>
                <button type="button" class="danger" title="Remove link" @click="removeLink(idx)"><Icon name="trash" :size="14" /></button>
              </span>
            </div>
            <div class="sheet-url-row">
              <label>
                Label
                <input v-model="link.label" placeholder="e.g. About" />
              </label>
              <label>
                URL
                <input v-model="link.url" placeholder="/about or https://…" />
              </label>
            </div>
          </div>
          <div>
            <button type="button" class="upload-btn btn-with-icon" @click="addLink"><Icon name="plus" />Add footer link</button>
          </div>
        </div>
      </section>
    </div>

    <footer v-if="state.dir" class="settings-page-foot">
      <span class="sheet-foot-note">Stored in <code>{{ state.siteSettingsPath ? state.siteSettingsPath.split('/').pop() : 'site-settings.json' }}</code></span>
      <div class="sheet-foot-actions">
        <button type="button" class="btn-with-icon primary-action" @click="saveAll">Save site settings</button>
        <button type="button" @click="closeSettingsView">Done</button>
      </div>
    </footer>
  </section>
</template>
