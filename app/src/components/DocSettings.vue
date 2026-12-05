<script setup lang="ts">
  // Document-level metadata editor: kind, slug, date, excerpt, featured image, and site-specific fields for posts, case studies, pages, and site settings.
  import { computed, ref } from 'vue';
  import { commitOps, mediaSrc, renameCurrentSlug, setDocFields, state, uploadMediaFile } from '../editor';

  const doc = computed(() => state.graph?.doc);
  const featuredAsset = computed(() => {
    const id = doc.value?.featured;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });
  const slugDraft = ref('');
  const featuredUpload = ref<HTMLInputElement | null>(null);

  function setFeaturedUrl(src: string) {
    const graph = state.graph;
    if (!graph) return;
    const trimmed = src.trim();
    if (!trimmed) {
      setDocFields({ featured: null });
      return;
    }
    const existing = Object.values(graph.assets).find((a) => a.src === trimmed);
    if (existing) {
      setDocFields({ featured: existing.id });
      return;
    }
    const name = trimmed.split(/[?#]/)[0]!.split('/').pop() ?? 'featured';
    const base = `asset-${name.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'featured'}`;
    let id = base;
    for (let n = 2; graph.assets[id]; n++) id = `${base}-${n}`;
    void commitOps([
      { op: 'setAsset', id, asset: { src: trimmed, alt: '' } },
      { op: 'setDoc', fields: { featured: id } },
    ]);
  }

  function onFeaturedFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void uploadMediaFile(file, { kind: 'featured' });
  }

  const quickLinksJson = computed(() => JSON.stringify(doc.value?.quickLinks ?? [], null, 2));
  const testimonialsJson = computed(() => JSON.stringify(doc.value?.employerTestimonials ?? [], null, 2));
  const footerLinksJson = computed(() => JSON.stringify(doc.value?.footerLinks ?? [], null, 2));

  function updateJsonField(field: string, raw: string) {
    try {
      const parsed = JSON.parse(raw);
      setDocFields({ [field]: parsed });
    } catch {
      state.error = `Invalid JSON for ${field}`;
    }
  }
</script>

<template>
  <div v-if="doc" class="doc-settings">
    <p class="inspector-label">Document</p>
    <p class="inspector-meta">{{ doc.id }}</p>

    <label>
      Kind
      <select :value="doc.kind" @change="setDocFields({ kind: ($event.target as HTMLSelectElement).value })">
        <option value="post">post</option>
        <option value="caseStudy">caseStudy</option>
        <option value="page">page</option>
        <option value="settings">settings</option>
      </select>
    </label>

    <label>
      Slug &amp; file name
      <div class="inline-row">
        <input :value="slugDraft || doc.slug" @input="slugDraft = ($event.target as HTMLInputElement).value" />
        <button type="button" @click="renameCurrentSlug(slugDraft || doc.slug); slugDraft = ''">Rename</button>
      </div>
    </label>

    <label>
      Date
      <input :value="String(doc.date ?? '')" placeholder="YYYY-MM-DD or ISO timestamp" @change="setDocFields({ date: ($event.target as HTMLInputElement).value.trim() || null })" />
    </label>

    <label>
      Excerpt
      <textarea
        :value="String(doc.excerpt ?? '')"
        rows="3"
        placeholder="Short summary for cards and previews"
        @change="setDocFields({ excerpt: ($event.target as HTMLTextAreaElement).value.trim() || null })"
      />
    </label>

    <label>
      Featured image URL
      <input :value="featuredAsset?.src ?? ''" placeholder="https://… or media/…" @change="setFeaturedUrl(($event.target as HTMLInputElement).value)" />
    </label>
    <button class="upload-btn" type="button" @click="featuredUpload?.click()">Upload featured image…</button>
    <input ref="featuredUpload" type="file" accept="image/*" hidden @change="onFeaturedFile" />
    <img v-if="featuredAsset" class="doc-featured-preview" :src="mediaSrc(featuredAsset.src)" :alt="featuredAsset.alt ?? ''" />

    <template v-if="doc.kind === 'post'">
      <label>
        Canonical URL
        <input :value="String(doc.canonicalUrl ?? '')" type="url" placeholder="Cross-post URL (optional)" @change="setDocFields({ canonicalUrl: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>
    </template>

    <template v-if="doc.kind === 'caseStudy'">
      <label>
        Row layout
        <select :value="String(doc.selectedWorkLayout ?? 'auto')" @change="setDocFields({ selectedWorkLayout: ($event.target as HTMLSelectElement).value })">
          <option value="auto">auto</option>
          <option value="banner">banner</option>
          <option value="narrow_photo_left">narrow_photo_left</option>
          <option value="narrow_photo_right">narrow_photo_right</option>
          <option value="wide_photo_left">wide_photo_left</option>
          <option value="wide_photo_right">wide_photo_right</option>
        </select>
      </label>
      <label>
        Text alignment
        <select :value="String(doc.selectedWorkTextAlign ?? 'auto')" @change="setDocFields({ selectedWorkTextAlign: ($event.target as HTMLSelectElement).value })">
          <option value="auto">auto</option>
          <option value="left">left</option>
          <option value="right">right</option>
        </select>
      </label>
      <label>
        Practice / Discipline
        <input :value="String(doc.selectedWorkPractice ?? '')" @change="setDocFields({ selectedWorkPractice: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>
      <label>
        Engagement Context
        <input :value="String(doc.selectedWorkEngagementContext ?? '')" @change="setDocFields({ selectedWorkEngagementContext: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>
      <label>
        Photo treatment
        <select :value="String(doc.selectedWorkPhotoTreatment ?? 'auto')" @change="setDocFields({ selectedWorkPhotoTreatment: ($event.target as HTMLSelectElement).value })">
          <option value="auto">auto</option>
          <option value="bleed_blue_cream">bleed_blue_cream</option>
          <option value="direct_ink_blue">direct_ink_blue</option>
          <option value="direct_tritone">direct_tritone</option>
          <option value="direct_blue_cream">direct_blue_cream</option>
          <option value="crisp_ink_blue">crisp_ink_blue</option>
          <option value="bleed_tritone">bleed_tritone</option>
        </select>
      </label>
    </template>

    <template v-if="doc.kind === 'page'">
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
      <label v-if="doc.slug === 'about' || doc.nowContent">
        Now content (HTML)
        <textarea :value="String(doc.nowContent ?? '')" rows="4" @change="setDocFields({ nowContent: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>
      <template v-if="doc.slug === 'home'">
        <label>
          About tagline
          <textarea :value="String(doc.aboutTagline ?? '')" rows="2" @change="setDocFields({ aboutTagline: ($event.target as HTMLTextAreaElement).value || null })" />
        </label>
        <label>
          Side projects heading
          <input :value="String(doc.homepageSideProjectsHeading ?? '')" @change="setDocFields({ homepageSideProjectsHeading: ($event.target as HTMLInputElement).value || null })" />
        </label>
        <label>
          Testimonials texture
          <select :value="String(doc.homepageTestimonialsTexture ?? 'dots')" @change="setDocFields({ homepageTestimonialsTexture: ($event.target as HTMLSelectElement).value })">
            <option value="none">none</option>
            <option value="dots">dots</option>
            <option value="paper_grid">paper_grid</option>
            <option value="paper_grid_ink">paper_grid_ink</option>
            <option value="paper_grid_signal_dots">paper_grid_signal_dots</option>
            <option value="blueprint">blueprint</option>
            <option value="scanline">scanline</option>
          </select>
        </label>
        <label>
          Quick links (JSON)
          <textarea :value="quickLinksJson" rows="4" @change="updateJsonField('quickLinks', ($event.target as HTMLTextAreaElement).value)" />
        </label>
        <label>
          Employer testimonials (JSON)
          <textarea :value="testimonialsJson" rows="5" @change="updateJsonField('employerTestimonials', ($event.target as HTMLTextAreaElement).value)" />
        </label>
      </template>
    </template>

    <template v-if="doc.kind === 'settings'">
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
      <label>
        Footer links (JSON)
        <textarea :value="footerLinksJson" rows="4" @change="updateJsonField('footerLinks', ($event.target as HTMLTextAreaElement).value)" />
      </label>
    </template>
  </div>
</template>
