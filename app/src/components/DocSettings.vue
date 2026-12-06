<script setup lang="ts">
  // Content-level metadata editor: kind, slug, date, excerpt, featured image, and structured fields for posts, case studies, pages, and site settings.
  import { computed, ref } from 'vue';
  import { plainText } from '../graph';
  import { commitOps, liveDocUrl, mediaSrc, openLiveDoc, renameCurrentSlug, setDocFields, startFrontendServer, state, updateAsset, uploadMediaFile } from '../editor';
  import { buildNowFields, readNowParagraphs } from '../now';
  import DateField from './DateField.vue';
  import Icon from './Icon.vue';
  import SelectField from './SelectField.vue';

  interface LinkRow {
    label: string;
    url: string;
  }

  interface TestimonialRow {
    quote: string;
    name: string;
    role: string;
    organization: string;
  }

  const doc = computed(() => state.graph?.doc);
  const liveHref = computed(() => liveDocUrl());
  const featuredAsset = computed(() => {
    const id = doc.value?.featured;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });
  const heroAsset = computed(() => {
    const id = doc.value?.heroPortrait;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });

  const slugDraft = ref('');
  const featuredUpload = ref<HTMLInputElement | null>(null);
  const heroUpload = ref<HTMLInputElement | null>(null);

  const dateInputValue = computed(() => {
    const raw = typeof doc.value?.date === 'string' ? doc.value.date.trim() : '';
    const match = /^\d{4}-\d{2}-\d{2}/.exec(raw);
    return match ? match[0] : '';
  });

  const sideProjectsHeading = computed(() => String(doc.value?.sideProjectsHeading ?? doc.value?.homepageSideProjectsHeading ?? ''));
  const testimonialsTexture = computed(() => String(doc.value?.testimonialsTexture ?? doc.value?.homepageTestimonialsTexture ?? 'dots'));
  const isAboutPage = computed(() => Boolean(doc.value && (doc.value.slug === 'about' || doc.value.nowBlocks || doc.value.nowContent)));

  const quickLinks = computed<LinkRow[]>(() => normalizeLinks(doc.value?.quickLinks));
  const footerLinks = computed<LinkRow[]>(() => normalizeLinks(doc.value?.footerLinks));
  const testimonials = computed<TestimonialRow[]>(() =>
    Array.isArray(doc.value?.employerTestimonials)
      ? (doc.value!.employerTestimonials as Record<string, unknown>[]).map((item) => ({
          quote: String(item?.quote ?? ''),
          name: String(item?.name ?? ''),
          role: String(item?.role ?? ''),
          organization: String(item?.organization ?? ''),
        }))
      : [],
  );
  const nowParagraphs = computed<string[]>(() => (doc.value ? readNowParagraphs(doc.value) : []));
  const wordCount = computed(() => {
    const graph = state.graph;
    if (!graph) return 0;
    let count = 0;
    for (const node of Object.values(graph.nodes)) {
      const text = node.inline ? plainText(node.inline) : typeof node.text === 'string' ? node.text : '';
      const words = text.trim().split(/\s+/).filter(Boolean);
      count += words.length;
    }
    return count;
  });

  function onPreviewButtonClick() {
    if (state.frontendStatus.reachable) {
      void openLiveDoc();
    } else if (state.frontendStarting || state.frontendStatus.managedRunning) {
      state.editorSettingsOpen = true;
    } else {
      void startFrontendServer();
    }
  }

  function normalizeLinks(raw: unknown): LinkRow[] {
    if (!Array.isArray(raw)) return [];
    return raw.map((item) => ({
      label: String((item as Record<string, unknown>)?.label ?? ''),
      url: String((item as Record<string, unknown>)?.url ?? ''),
    }));
  }

  function setDocAssetUrl(field: 'featured' | 'heroPortrait', src: string) {
    const graph = state.graph;
    if (!graph) return;
    const trimmed = src.trim();
    if (!trimmed) {
      setDocFields({ [field]: null });
      return;
    }
    const existing = Object.values(graph.assets).find((a) => a.src === trimmed);
    if (existing) {
      setDocFields({ [field]: existing.id });
      return;
    }
    const fallback = field === 'heroPortrait' ? 'hero-portrait' : 'featured';
    const name = trimmed.split(/[?#]/)[0]!.split('/').pop() ?? fallback;
    const base = `asset-${name.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || fallback}`;
    let id = base;
    for (let n = 2; graph.assets[id]; n++) id = `${base}-${n}`;
    void commitOps([
      { op: 'setAsset', id, asset: { src: trimmed, alt: '' } },
      { op: 'setDoc', fields: { [field]: id } },
    ]);
  }

  function onFeaturedFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void uploadMediaFile(file, { kind: 'featured' });
  }

  function onHeroFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void uploadMediaFile(file, { kind: 'heroPortrait' });
  }

  function moveRow<T>(list: T[], index: number, delta: -1 | 1): T[] {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= list.length) return list;
    const copy = [...list];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIndex, 0, item!);
    return copy;
  }

  function saveLinks(field: 'quickLinks' | 'footerLinks', next: LinkRow[]) {
    setDocFields({ [field]: next.map((row) => ({ label: row.label, url: row.url })) });
  }

  function saveTestimonials(next: TestimonialRow[]) {
    setDocFields({ employerTestimonials: next });
  }

  function saveNow(paragraphs: string[]) {
    setDocFields(buildNowFields(paragraphs));
  }
</script>

<template>
  <div v-if="doc" class="doc-settings">
    <div class="doc-settings-head">
      <div>
        <p class="inspector-label">Content</p>
        <p class="doc-word-count">{{ wordCount.toLocaleString() }} {{ wordCount === 1 ? 'word' : 'words' }}</p>
      </div>
      <button
        v-if="liveHref"
        type="button"
        class="inline-link-btn"
        :title="state.frontendStatus.reachable ? `Open ${liveHref}` : `${state.serverUrl || 'http://127.0.0.1:3001'} → ${liveHref}`"
        @click="onPreviewButtonClick"
      >
        <Icon :name="state.frontendStatus.reachable ? 'external-link' : state.frontendStarting || state.frontendStatus.managedRunning ? 'refresh' : 'play'" :size="13" />
        {{
          state.frontendStatus.reachable
            ? 'View live preview'
            : state.frontendStarting || state.frontendStatus.managedRunning
              ? 'Starting local preview…'
              : 'Start local preview'
        }}
      </button>
    </div>

    <label>
      Slug &amp; file name
      <div class="inline-row">
        <textarea
          class="slug-input"
          rows="2"
          :value="slugDraft || doc.slug"
          @input="slugDraft = ($event.target as HTMLTextAreaElement).value"
          @keydown.enter.prevent="renameCurrentSlug(slugDraft || doc.slug); slugDraft = ''"
        />
        <button type="button" class="btn-with-icon" @click="renameCurrentSlug(slugDraft || doc.slug); slugDraft = ''"><Icon name="rename" />Rename</button>
      </div>
    </label>

    <div class="inspector-field">
      <span class="inspector-field-title">Content type</span>
      <SelectField
        aria-label="Content type"
        :model-value="doc.kind === 'case-study' ? 'caseStudy' : doc.kind"
        :options="[
          { value: 'post', label: 'post' },
          { value: 'caseStudy', label: 'caseStudy' },
          { value: 'page', label: 'page' },
          { value: 'settings', label: 'settings' },
        ]"
        @update:model-value="setDocFields({ kind: $event })"
      />
    </div>

    <template v-if="doc.kind !== 'settings'">
      <div class="inspector-field">
        <span class="inspector-field-title">Date</span>
        <DateField
          :model-value="dateInputValue"
          @change="setDocFields({ date: $event || null })"
        />
      </div>

      <label>
        Excerpt
        <textarea
          :value="String(doc.excerpt ?? '')"
          rows="3"
          placeholder="Short summary for cards and previews"
          @change="setDocFields({ excerpt: ($event.target as HTMLTextAreaElement).value.trim() || null })"
        />
      </label>

      <p class="inspector-label">Featured Image</p>
      <img v-if="featuredAsset" class="doc-featured-preview" :src="mediaSrc(featuredAsset.src)" :alt="featuredAsset.alt ?? ''" />
      <div class="inline-row">
        <button class="upload-btn btn-with-icon" type="button" @click="featuredUpload?.click()"><Icon name="upload" />{{ featuredAsset ? 'Replace image…' : 'Upload featured image…' }}</button>
        <button v-if="featuredAsset" class="upload-btn btn-with-icon danger" type="button" @click="setDocFields({ featured: null })"><Icon name="trash" />Remove</button>
      </div>
      <input ref="featuredUpload" type="file" accept="image/*" hidden @change="onFeaturedFile" />
    </template>

    <template v-if="doc.kind === 'post'">
      <label>
        Canonical URL
        <input :value="String(doc.canonicalUrl ?? '')" type="url" placeholder="Cross-post URL (optional)" @change="setDocFields({ canonicalUrl: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>
    </template>

    <template v-if="doc.kind === 'page'">
      <p class="inspector-label">Page Metadata</p>
      <label>
        Page URI
        <input :value="String(doc.uri ?? '')" placeholder="/about/" @change="setDocFields({ uri: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>
      <label>
        Display heading
        <textarea :value="String(doc.displayHeading ?? '')" rows="2" @change="setDocFields({ displayHeading: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>
      <label>
        Display description
        <textarea :value="String(doc.displayDescription ?? '')" rows="2" @change="setDocFields({ displayDescription: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>
      <label>
        SEO description
        <textarea :value="String(doc.seoDescription ?? '')" rows="2" @change="setDocFields({ seoDescription: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>

      <template v-if="isAboutPage">
        <p class="inspector-label">Now Section</p>
        <p class="inspector-meta">Paragraphs below support inline Markdown links (`[label](url)`), `*italic*`, and `**bold**`.</p>
        <div v-for="(para, idx) in nowParagraphs" :key="idx" class="repeater-card">
          <div class="repeater-header">
            <span>Paragraph {{ idx + 1 }}</span>
            <span class="repeater-actions">
              <button type="button" title="Move paragraph up" :disabled="idx === 0" @click="saveNow(moveRow(nowParagraphs, idx, -1))"><Icon name="arrow-up" :size="14" /></button>
              <button type="button" title="Move paragraph down" :disabled="idx === nowParagraphs.length - 1" @click="saveNow(moveRow(nowParagraphs, idx, 1))"><Icon name="arrow-down" :size="14" /></button>
              <button type="button" class="danger" title="Remove paragraph" @click="saveNow(nowParagraphs.filter((_, i) => i !== idx))"><Icon name="trash" :size="14" /></button>
            </span>
          </div>
          <textarea
            :value="para"
            rows="3"
            placeholder="Write paragraph…"
            @change="saveNow(nowParagraphs.map((p, i) => (i === idx ? ($event.target as HTMLTextAreaElement).value : p)))"
          />
        </div>
        <button type="button" class="upload-btn btn-with-icon" @click="saveNow([...nowParagraphs, ''])"><Icon name="plus" />Add now paragraph</button>
      </template>

      <template v-if="doc.slug === 'home'">
        <p class="inspector-label">Home Hero &amp; Sections</p>
        <label>
          Hero portrait URL
          <input :value="heroAsset?.src ?? ''" placeholder="media/… or https://…" @change="setDocAssetUrl('heroPortrait', ($event.target as HTMLInputElement).value)" />
        </label>
        <button class="upload-btn btn-with-icon" type="button" @click="heroUpload?.click()"><Icon name="upload" />Upload hero portrait…</button>
        <input ref="heroUpload" type="file" accept="image/*" hidden @change="onHeroFile" />
        <img v-if="heroAsset" class="doc-featured-preview" :src="mediaSrc(heroAsset.src)" :alt="heroAsset.alt ?? ''" />
        <label v-if="heroAsset">
          Hero portrait alt text
          <input :value="String(heroAsset.alt ?? '')" @change="updateAsset(heroAsset.id, { alt: ($event.target as HTMLInputElement).value.trim() })" />
        </label>
        <label>
          About tagline
          <textarea :value="String(doc.aboutTagline ?? '')" rows="2" @change="setDocFields({ aboutTagline: ($event.target as HTMLTextAreaElement).value || null })" />
        </label>
        <label>
          Side projects heading
          <input
            :value="sideProjectsHeading"
            @change="setDocFields({ sideProjectsHeading: ($event.target as HTMLInputElement).value || null, homepageSideProjectsHeading: null })"
          />
        </label>
        <div class="inspector-field">
          <span class="inspector-field-title">Testimonials texture</span>
          <SelectField
            aria-label="Testimonials texture"
            :model-value="testimonialsTexture"
            :options="[
              { value: 'none', label: 'none' },
              { value: 'dots', label: 'dots' },
              { value: 'paper_grid', label: 'paper_grid' },
              { value: 'paper_grid_ink', label: 'paper_grid_ink' },
              { value: 'paper_grid_signal_dots', label: 'paper_grid_signal_dots' },
              { value: 'blueprint', label: 'blueprint' },
              { value: 'scanline', label: 'scanline' },
            ]"
            @update:model-value="setDocFields({ testimonialsTexture: $event, homepageTestimonialsTexture: null })"
          />
        </div>

        <p class="inspector-label">Quick Links</p>
        <div v-for="(link, idx) in quickLinks" :key="idx" class="repeater-card">
          <div class="repeater-header">
            <span>Link {{ idx + 1 }}</span>
            <span class="repeater-actions">
              <button type="button" title="Move link up" :disabled="idx === 0" @click="saveLinks('quickLinks', moveRow(quickLinks, idx, -1))"><Icon name="arrow-up" :size="14" /></button>
              <button type="button" title="Move link down" :disabled="idx === quickLinks.length - 1" @click="saveLinks('quickLinks', moveRow(quickLinks, idx, 1))"><Icon name="arrow-down" :size="14" /></button>
              <button type="button" class="danger" title="Remove link" @click="saveLinks('quickLinks', quickLinks.filter((_, i) => i !== idx))"><Icon name="trash" :size="14" /></button>
            </span>
          </div>
          <label>
            Label
            <input
              :value="link.label"
              placeholder="e.g. Case Studies"
              @change="saveLinks('quickLinks', quickLinks.map((row, i) => (i === idx ? { ...row, label: ($event.target as HTMLInputElement).value } : row)))"
            />
          </label>
          <label>
            URL
            <input
              :value="link.url"
              placeholder="/about or https://…"
              @change="saveLinks('quickLinks', quickLinks.map((row, i) => (i === idx ? { ...row, url: ($event.target as HTMLInputElement).value } : row)))"
            />
          </label>
        </div>
        <button type="button" class="upload-btn btn-with-icon" @click="saveLinks('quickLinks', [...quickLinks, { label: '', url: '' }])"><Icon name="plus" />Add quick link</button>

        <p class="inspector-label">Employer Testimonials</p>
        <div v-for="(item, idx) in testimonials" :key="idx" class="repeater-card">
          <div class="repeater-header">
            <span>{{ item.name || `Testimonial ${idx + 1}` }}</span>
            <span class="repeater-actions">
              <button type="button" title="Move up" :disabled="idx === 0" @click="saveTestimonials(moveRow(testimonials, idx, -1))"><Icon name="arrow-up" :size="14" /></button>
              <button type="button" title="Move down" :disabled="idx === testimonials.length - 1" @click="saveTestimonials(moveRow(testimonials, idx, 1))"><Icon name="arrow-down" :size="14" /></button>
              <button type="button" class="danger" title="Remove testimonial" @click="saveTestimonials(testimonials.filter((_, i) => i !== idx))"><Icon name="trash" :size="14" /></button>
            </span>
          </div>
          <label>
            Quote
            <textarea
              :value="item.quote"
              rows="3"
              @change="saveTestimonials(testimonials.map((row, i) => (i === idx ? { ...row, quote: ($event.target as HTMLTextAreaElement).value } : row)))"
            />
          </label>
          <label>
            Name
            <input
              :value="item.name"
              @change="saveTestimonials(testimonials.map((row, i) => (i === idx ? { ...row, name: ($event.target as HTMLInputElement).value } : row)))"
            />
          </label>
          <label>
            Role
            <input
              :value="item.role"
              @change="saveTestimonials(testimonials.map((row, i) => (i === idx ? { ...row, role: ($event.target as HTMLInputElement).value } : row)))"
            />
          </label>
          <label>
            Organization
            <input
              :value="item.organization"
              @change="saveTestimonials(testimonials.map((row, i) => (i === idx ? { ...row, organization: ($event.target as HTMLInputElement).value } : row)))"
            />
          </label>
        </div>
        <button type="button" class="upload-btn btn-with-icon" @click="saveTestimonials([...testimonials, { quote: '', name: '', role: '', organization: '' }])"><Icon name="plus" />Add testimonial</button>
      </template>
    </template>

    <template v-if="doc.kind === 'settings'">
      <p class="inspector-label">Site &amp; Footer Settings</p>
      <label>
        Site title
        <input :value="String(doc.siteTitle ?? '')" @change="setDocFields({ siteTitle: ($event.target as HTMLInputElement).value || null })" />
      </label>
      <label>
        Site description
        <textarea :value="String(doc.siteDescription ?? '')" rows="2" @change="setDocFields({ siteDescription: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>
      <label>
        Footer heading
        <input :value="String(doc.footerHeading ?? '')" @change="setDocFields({ footerHeading: ($event.target as HTMLInputElement).value || null })" />
      </label>
      <label>
        Footer body
        <textarea :value="String(doc.footerBody ?? '')" rows="3" @change="setDocFields({ footerBody: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>
      <label>
        Footer note
        <input :value="String(doc.footerNote ?? '')" @change="setDocFields({ footerNote: ($event.target as HTMLInputElement).value || null })" />
      </label>

      <p class="inspector-label">Footer Links</p>
      <div v-for="(link, idx) in footerLinks" :key="idx" class="repeater-card">
        <div class="repeater-header">
          <span>Link {{ idx + 1 }}</span>
          <span class="repeater-actions">
            <button type="button" title="Move link up" :disabled="idx === 0" @click="saveLinks('footerLinks', moveRow(footerLinks, idx, -1))"><Icon name="arrow-up" :size="14" /></button>
            <button type="button" title="Move link down" :disabled="idx === footerLinks.length - 1" @click="saveLinks('footerLinks', moveRow(footerLinks, idx, 1))"><Icon name="arrow-down" :size="14" /></button>
            <button type="button" class="danger" title="Remove link" @click="saveLinks('footerLinks', footerLinks.filter((_, i) => i !== idx))"><Icon name="trash" :size="14" /></button>
          </span>
        </div>
        <label>
          Label
          <input
            :value="link.label"
            @change="saveLinks('footerLinks', footerLinks.map((row, i) => (i === idx ? { ...row, label: ($event.target as HTMLInputElement).value } : row)))"
          />
        </label>
        <label>
          URL
          <input
            :value="link.url"
            @change="saveLinks('footerLinks', footerLinks.map((row, i) => (i === idx ? { ...row, url: ($event.target as HTMLInputElement).value } : row)))"
          />
        </label>
      </div>
      <button type="button" class="upload-btn btn-with-icon" @click="saveLinks('footerLinks', [...footerLinks, { label: '', url: '' }])"><Icon name="plus" />Add footer link</button>
    </template>
  </div>
</template>
