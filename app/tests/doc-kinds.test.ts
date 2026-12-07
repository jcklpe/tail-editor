import { describe, expect, it } from 'vitest';
import { iconForDocKind, listDocKindOptions, normalizeDocKind } from '../src/docKinds';
import type { DocumentSummary, SiteContentType } from '../src/backend';

describe('docKinds icon and option resolution', () => {
  it('maps built-in page, post, and caseStudy kinds to distinct icons', () => {
    expect(iconForDocKind('page')).toBe('doc-page');
    expect(iconForDocKind('post')).toBe('doc-post');
    expect(iconForDocKind('caseStudy')).toBe('doc-case-study');
    expect(iconForDocKind('case-study')).toBe('doc-case-study');
    expect(normalizeDocKind('case-study')).toBe('caseStudy');
  });

  it('makes custom content-type icons optional and resolves known names', () => {
    const types: SiteContentType[] = [
      { kind: 'project', label: 'Project', fields: [] },
      { kind: 'note', label: 'Note', icon: 'bookmark', fields: [] },
      { kind: 'broken', label: 'Broken', icon: '<svg>', fields: [] },
    ];
    expect(iconForDocKind('project', types)).toBeNull();
    expect(iconForDocKind('note', types)).toBe('bookmark');
    expect(iconForDocKind('broken', types)).toBeNull();
    expect(iconForDocKind('unregisteredCustom', types)).toBeNull();
  });

  it('collects custom content kinds cleanly for filter and new-document dropdowns', () => {
    const types: SiteContentType[] = [
      { kind: 'page', label: 'Page', fields: [] },
      { kind: 'project', label: 'Project', fields: [] },
    ];
    const docs: DocumentSummary[] = [
      { path: '/tmp/a.json', kind: 'settings', slug: 'site-settings', title: 'Site Settings' },
      { path: '/tmp/b.json', kind: 'note', slug: 'n', title: 'Note' },
      { path: '/tmp/c.json', kind: 'case-study', slug: 'c', title: 'Case' },
    ];
    expect(listDocKindOptions(types, docs)).toEqual(['post', 'caseStudy', 'page', 'project', 'note']);
  });
});
