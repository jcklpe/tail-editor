<script setup lang="ts">
  // Document-level metadata editor: kind, slug, date, excerpt, featured image, and structured fields for posts, case studies, pages, and site settings.
  import { computed, ref } from 'vue';
  import { commitOps, mediaSrc, renameCurrentSlug, setDocFields, state, updateAsset, uploadMediaFile } from '../editor';
  import { buildNowFields, readNowParagraphs } from '../now';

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

  const isCaseStudy = computed(() => doc.value?.kind === 'caseStudy' || doc.value?.kind === 'case-study');
  const selectedWork = computed(() => ((doc.value?.selectedWork as Record<string, unknown> | undefined) ?? {}));
  const swLayout = computed(() => String(selectedWork.value.layout ?? doc.value?.selectedWorkLayout ?? 'auto'));
  const swTextAlign = computed(() => String(selectedWork.value.textAlign ?? doc.value?.selectedWorkTextAlign ?? 'auto'));
  const swPractice = computed(() => String(selectedWork.value.practice ?? doc.value?.selectedWorkPractice ?? ''));
  const swEngagement = computed(() => String(selectedWork.value.engagementContext ?? doc.value?.selectedWorkEngagementContext ?? ''));
  const swTreatment = computed(() => String(selectedWork.value.photoTreatment ?? doc.value?.selectedWorkPhotoTreatment ?? 'auto'));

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

  function setSelectedWorkField(key: string, value: string | null) {
    const next = {
      layout: swLayout.value,
      textAlign: swTextAlign.value,
      practice: swPractice.value || null,
      engagementContext: swEngagement.value || null,
      photoTreatment: swTreatment.value,
      ...selectedWork.value,
      [key]: value || null,
    };
    setDocFields({
      selectedWork: next,
      selectedWorkLayout: null,
      selectedWorkTextAlign: null,
      selectedWorkPractice: null,
      selectedWorkEngagementContext: null,
      selectedWorkPhotoTreatment: null,
    });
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
    <p class="inspector-label">Document</p>
    <p class="inspector-meta">{{ doc.id }}</p>

    <label>
      Kind
      <select :value="doc.kind" @change="setDocFields({ kind: ($event.target as HTMLSelectElement).value })">
        <option value="post">post</option>
        <option value="case-study">case-study</option>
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

    <template v-if="doc.kind !== 'settings'">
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
        <input :value="featuredAsset?.src ?? ''" placeholder="https://… or media/…" @change="setDocAssetUrl('featured', ($event.target as HTMLInputElement).value)" />
      </label>
      <button class="upload-btn" type="button" @click="featuredUpload?.click()">Upload featured image…</button>
      <input ref="featuredUpload" type="file" accept="image/*" hidden @change="onFeaturedFile" />
      <img v-if="featuredAsset" class="doc-featured-preview" :src="mediaSrc(featuredAsset.src)" :alt="featuredAsset.alt ?? ''" />
    </template>

    <template v-if="doc.kind === 'post'">
      <label>
        Canonical URL
        <input :value="String(doc.canonicalUrl ?? '')" type="url" placeholder="Cross-post URL (optional)" @change="setDocFields({ canonicalUrl: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>
    </template>

    <template v-if="isCaseStudy">
      <p class="inspector-label">Case Study Card</p>
      <label>
        Row layout
        <select :value="swLayout" @change="setSelectedWorkField('layout', ($event.target as HTMLSelectElement).value)">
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
        <select :value="swTextAlign" @change="setSelectedWorkField('textAlign', ($event.target as HTMLSelectElement).value)">
          <option value="auto">auto</option>
          <option value="left">left</option>
          <option value="right">right</option>
        </select>
      </label>
      <label>
        Practice / Discipline
        <input :value="swPractice" @change="setSelectedWorkField('practice', ($event.target as HTMLInputElement).value.trim() || null)" />
      </label>
      <label>
        Engagement Context
        <input :value="swEngagement" @change="setSelectedWorkField('engagementContext', ($event.target as HTMLInputElement).value.trim() || null)" />
      </label>
      <label>
        Photo treatment
        <select :value="swTreatment" @change="setSelectedWorkField('photoTreatment', ($event.target as HTMLSelectElement).value)">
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
              <button type="button" :disabled="idx === 0" @click="saveNow(moveRow(nowParagraphs, idx, -1))">↑</button>
              <button type="button" :disabled="idx === nowParagraphs.length - 1" @click="saveNow(moveRow(nowParagraphs, idx, 1))">↓</button>
              <button type="button" class="danger" @click="saveNow(nowParagraphs.filter((_, i) => i !== idx))">×</button>
            </span>
          </div>
          <textarea
            :value="para"
            rows="3"
            placeholder="Write paragraph…"
            @change="saveNow(nowParagraphs.map((p, i) => (i === idx ? ($event.target as HTMLTextAreaElement).value : p)))"
          />
        </div>
        <button type="button" class="upload-btn" @click="saveNow([...nowParagraphs, ''])">+ Add now paragraph</button>
      </template>

      <template v-if="doc.slug === 'home'">
        <p class="inspector-label">Home Hero &amp; Sections</p>
        <label>
          Hero portrait URL
          <input :value="heroAsset?.src ?? ''" placeholder="media/… or https://…" @change="setDocAssetUrl('heroPortrait', ($event.target as HTMLInputElement).value)" />
        </label>
        <button class="upload-btn" type="button" @click="heroUpload?.click()">Upload hero portrait…</button>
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
        <label>
          Testimonials texture
          <select
            :value="testimonialsTexture"
            @change="setDocFields({ testimonialsTexture: ($event.target as HTMLSelectElement).value, homepageTestimonialsTexture: null })"
          >
            <option value="none">none</option>
            <option value="dots">dots</option>
            <option value="paper_grid">paper_grid</option>
            <option value="paper_grid_ink">paper_grid_ink</option>
            <option value="paper_grid_signal_dots">paper_grid_signal_dots</option>
            <option value="blueprint">blueprint</option>
            <option value="scanline">scanline</option>
          </select>
        </label>

        <p class="inspector-label">Quick Links</p>
        <div v-for="(link, idx) in quickLinks" :key="idx" class="repeater-card">
          <div class="repeater-header">
            <span>Link {{ idx + 1 }}</span>
            <span class="repeater-actions">
              <button type="button" :disabled="idx === 0" @click="saveLinks('quickLinks', moveRow(quickLinks, idx, -1))">↑</button>
              <button type="button" :disabled="idx === quickLinks.length - 1" @click="saveLinks('quickLinks', moveRow(quickLinks, idx, 1))">↓</button>
              <button type="button" class="danger" @click="saveLinks('quickLinks', quickLinks.filter((_, i) => i !== idx))">×</button>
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
        <button type="button" class="upload-btn" @click="saveLinks('quickLinks', [...quickLinks, { label: '', url: '' }])">+ Add quick link</button>

        <p class="inspector-label">Employer Testimonials</p>
        <div v-for="(item, idx) in testimonials" :key="idx" class="repeater-card">
          <div class="repeater-header">
            <span>{{ item.name || `Testimonial ${idx + 1}` }}</span>
            <span class="repeater-actions">
              <button type="button" :disabled="idx === 0" @click="saveTestimonials(moveRow(testimonials, idx, -1))">↑</button>
              <button type="button" :disabled="idx === testimonials.length - 1" @click="saveTestimonials(moveRow(testimonials, idx, 1))">↓</button>
              <button type="button" class="danger" @click="saveTestimonials(testimonials.filter((_, i) => i !== idx))">×</button>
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
        <button type="button" class="upload-btn" @click="saveTestimonials([...testimonials, { quote: '', name: '', role: '', organization: '' }])">+ Add testimonial</button>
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
            <button type="button" :disabled="idx === 0" @click="saveLinks('footerLinks', moveRow(footerLinks, idx, -1))">↑</button>
            <button type="button" :disabled="idx === footerLinks.length - 1" @click="saveLinks('footerLinks', moveRow(footerLinks, idx, 1))">↓</button>
            <button type="button" class="danger" @click="saveLinks('footerLinks', footerLinks.filter((_, i) => i !== idx))">×</button>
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
      <button type="button" class="upload-btn" @click="saveLinks('footerLinks', [...footerLinks, { label: '', url: '' }])">+ Add footer link</button>
    </template>
  </div>
</template>
