import { describe, expect, it, vi } from 'vitest'
import type { IObjectType } from '@/types/types'
import type { CanonicalImportRecord } from './types'
import {
  persistImportRelationships,
  importRelationshipKey,
  planImportRelationships,
  relationshipDocumentKey,
  type ImportRelationshipCandidate,
} from './relationship_planning'

const objectType = (
  uuid: string,
  slug: string,
  expectedChildTypes: Record<string, unknown>[]
): IObjectType => ({
  uuid,
  slug,
  owner_sub: 'owner',
  label: slug,
  category: 'document',
  created_at: '',
  updated_at: '',
  data: { expected_child_types: expectedChildTypes },
})

const candidate = (
  sourceId: string,
  externalId: string,
  objectTypeUuid: string,
  objectTypeSlug: string,
  data: Record<string, unknown> = {}
): ImportRelationshipCandidate => ({
  objectTypeUuid,
  objectTypeSlug,
  record: {
    uuid: externalId,
    slug: externalId,
    label: externalId,
    description: '',
    data,
    attrs: {},
    sourceData: data,
    provenance: { sourceId, externalId },
  } as CanonicalImportRecord,
})

describe('Import relationship planning', () => {
  it('plans a relationship using provenance identity by default', () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const child = candidate('source', 'parent-1', 'child-type', 'children')

    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            {
              object_type_slug: 'children',
              to_parent_predicate: 'belongs_to',
            },
          ]),
        ],
      ]),
      candidates: [parent, child],
    })

    expect(plans).toMatchObject([
      {
        parent: { record: { provenance: { externalId: 'parent-1' } } },
        child: { record: { provenance: { externalId: 'parent-1' } } },
        predicate: 'belongs_to',
        status: 'ready',
      },
    ])
  })

  it('matches child dataset_id to the parent canonical slug', () => {
    const parent = candidate('erddap_modl', 'dataset-1', 'parent-type', 'modl', {
      id: 'station-1',
      slug: 'not-the-dataset-id',
    })
    const child = candidate(
      'erddap_modl_variable_metadata',
      'dataset-1',
      'child-type',
      'modl_variable_metadata',
      { dataset_id: 'dataset-1' }
    )

    const plans = planImportRelationships({
      parentObjectTypes: new Map([['parent-type', objectType('parent-type', 'modl', [])]]),
      candidates: [parent, child],
      relationshipRules: [{
        parentObjectTypeSlug: 'modl',
        childObjectTypeSlug: 'modl_variable_metadata',
        parentMatchField: 'slug',
        childMatchField: 'dataset_id',
        predicate: 'has_parent',
      }],
    })

    expect(plans).toMatchObject([{ status: 'ready', predicate: 'has_parent' }])
  })

  it('reports missing and ambiguous parents', () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const duplicateParent = candidate('source', 'parent-1', 'parent-type', 'parents', {
      key: 'same',
    })
    const missingChild = candidate('source', 'missing', 'child-type', 'children')
    const ambiguousChild = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            {
              object_type_slug: 'children',
              to_parent_predicate: 'belongs_to',
            },
          ]),
        ],
      ]),
      candidates: [parent, duplicateParent, missingChild, ambiguousChild],
    })

    expect(plans.map(({ status }) => status)).toEqual(['missing-parent', 'ambiguous-parent'])
    expect(plans[1].parentChoices).toHaveLength(2)
  })

  it('matches an existing parent by configured field and persists its document UUID', async () => {
    const existingParent = {
      ...candidate('existing:parent-1', 'parent-1', 'parent-type', 'parents', { code: 'P-1' }),
      existingDocumentUuid: 'persisted-parent-uuid',
    }
    const child = candidate('child-source', 'child-1', 'child-type', 'children', {
      parentCode: 'P-1',
    })
    const plans = planImportRelationships({
      parentObjectTypes: new Map([['parent-type', objectType('parent-type', 'parents', [])]]),
      candidates: [existingParent, child],
      relationshipRules: [{
        parentObjectTypeSlug: 'parents',
        childObjectTypeSlug: 'children',
        parentMatchField: 'code',
        childMatchField: 'parentCode',
        predicate: 'belongs_to',
        existingParentPolicy: 'lookup',
      }],
    })
    const post = vi.fn().mockResolvedValue(undefined)

    const results = await persistImportRelationships({
      plans,
      documentUuids: new Map([[relationshipDocumentKey(child), 'child-document-uuid']]),
      predicateUuids: new Map([['belongs_to', 'predicate-uuid']]),
      signal: new AbortController().signal,
      post,
      delayMsBetweenBatches: 0,
    })

    expect(plans[0]).toMatchObject({ status: 'ready', parent: { existingDocumentUuid: 'persisted-parent-uuid' } })
    expect(post).toHaveBeenCalledWith({
      from_document_uuid: 'child-document-uuid',
      to_document_uuid: 'persisted-parent-uuid',
      predicate_uuid: 'predicate-uuid',
    }, expect.any(AbortSignal))
    expect(results).toMatchObject([{ status: 'created' }])
  })

  it.each([
    ['uuid', 'saved-parent-uuid'],
    ['slug', 'saved-parent-slug'],
    ['label', 'Saved parent label'],
  ])('matches an existing parent by its top-level %s field', (field, value) => {
    const existingParent = {
      ...candidate('existing:parent-1', 'transport-parent', 'parent-type', 'parents', {
        uuid: 'data-uuid',
        slug: 'data-slug',
        label: 'Data label',
      }),
      record: {
        ...candidate('existing:parent-1', 'transport-parent', 'parent-type', 'parents').record,
        uuid: 'transport-parent',
        slug: 'saved-parent-slug',
        label: 'Saved parent label',
      },
      existingDocumentUuid: 'saved-parent-uuid',
    }
    const child = candidate('child-source', 'child-1', 'child-type', 'children', {
      parentReference: value,
    })
    const plans = planImportRelationships({
      parentObjectTypes: new Map([['parent-type', objectType('parent-type', 'parents', [])]]),
      candidates: [existingParent, child],
      relationshipRules: [{
        parentObjectTypeSlug: 'parents',
        childObjectTypeSlug: 'children',
        parentMatchField: field,
        childMatchField: 'parentReference',
        predicate: 'belongs_to',
        existingParentPolicy: 'lookup',
      }],
    })

    expect(plans).toMatchObject([
      { status: 'ready', parent: { existingDocumentUuid: 'saved-parent-uuid' } },
    ])
  })

  it('uses configured data paths for parent and child matching', () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents', { code: 'A-1' })
    const child = candidate('source', 'child-1', 'child-type', 'children', { parentCode: 'A-1' })
    const plans = planImportRelationships({
      parentObjectTypes: new Map([['parent-type', objectType('parent-type', 'parents', [])]]),
      candidates: [parent, child],
      relationshipRules: [
        {
          parentObjectTypeSlug: 'parents',
          childObjectTypeSlug: 'children',
          parentMatchField: 'code',
          childMatchField: 'parentCode',
          predicate: 'belongs_to',
        },
      ],
    })

    expect(plans[0]).toMatchObject({ status: 'ready', predicate: 'belongs_to' })
  })

  it('joins parent and child records from different CSV source IDs', () => {
    const parent = candidate(
      'departments.csv-1',
      'department-1',
      'department-type',
      'departments',
      {
        code: 'D-1',
      }
    )
    const child = candidate('assets.csv-2', 'asset-1', 'asset-type', 'assets', {
      department_code: 'D-1',
    })

    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        ['department-type', objectType('department-type', 'departments', [])],
      ]),
      candidates: [parent, child],
      relationshipRules: [
        {
          parentObjectTypeSlug: 'departments',
          childObjectTypeSlug: 'assets',
          parentMatchField: 'code',
          childMatchField: 'department_code',
          predicate: 'belongs_to',
        },
      ],
    })

    expect(plans).toMatchObject([
      {
        status: 'ready',
        parent: { record: { provenance: { sourceId: 'departments.csv-1' } } },
        child: { record: { provenance: { sourceId: 'assets.csv-2' } } },
      },
    ])
  })

  it('deduplicates equivalent backend and adapter relationship rules', () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents', { code: 'A-1' })
    const child = candidate('source', 'child-1', 'child-type', 'children', { parentCode: 'A-1' })
    const rule = {
      object_type_slug: 'children',
      parentMatchField: 'code',
      childMatchField: 'parentCode',
      to_parent_predicate: 'belongs_to',
    }
    const plans = planImportRelationships({
      parentObjectTypes: new Map([['parent-type', objectType('parent-type', 'parents', [rule])]]),
      candidates: [parent, child],
      relationshipRules: [
        {
          parentObjectTypeSlug: 'parents',
          childObjectTypeSlug: 'children',
          parentMatchField: 'code',
          childMatchField: 'parentCode',
          predicate: 'belongs_to',
        },
      ],
    })

    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({ status: 'ready', predicate: 'belongs_to' })
  })

  it('uses configured lookup fields instead of duplicating sparse backend relationship metadata', () => {
    const parent = candidate('site-source', 'site-1', 'parent-type', 'sites', {
      siteOrCruiseName: 'Example PAM Site',
    })
    const child = candidate('deployment-source', 'deployment-1', 'child-type', 'deployments', {
      siteOrCruiseName: 'Example PAM Site',
    })
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'sites', [
            { object_type_slug: 'deployments', to_parent_predicate: 'has_parent' },
          ]),
        ],
      ]),
      candidates: [parent, child],
      relationshipRules: [
        {
          parentObjectTypeSlug: 'sites',
          childObjectTypeSlug: 'deployments',
          parentMatchField: 'siteOrCruiseName',
          childMatchField: 'siteOrCruiseName',
          predicate: 'has_parent',
        },
      ],
    })

    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({ status: 'ready', predicate: 'has_parent' })
  })

  it('matches configured identities when payload fields are numbers', () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents', { id: 17 })
    const child = candidate('source', 'child-1', 'child-type', 'children', { parentId: 17 })
    const plans = planImportRelationships({
      parentObjectTypes: new Map([['parent-type', objectType('parent-type', 'parents', [])]]),
      candidates: [parent, child],
      relationshipRules: [
        {
          parentObjectTypeSlug: 'parents',
          childObjectTypeSlug: 'children',
          parentMatchField: 'id',
          childMatchField: 'parentId',
          predicate: 'belongs_to',
        },
      ],
    })

    expect(plans[0]).toMatchObject({ status: 'ready', predicate: 'belongs_to' })
  })

  it('reports a missing parent when only child records are imported', () => {
    const child = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            {
              object_type_slug: 'children',
              to_parent_predicate: 'belongs_to',
            },
          ]),
        ],
      ]),
      candidates: [child],
    })

    expect(plans[0]).toMatchObject({ status: 'missing-parent', child })
    expect(plans[0].parent).toBeUndefined()
  })

  it('persists only ready relationships from child to parent', async () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const child = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            {
              object_type_slug: 'children',
              to_parent_predicate: 'belongs_to',
            },
          ]),
        ],
      ]),
      candidates: [parent, child],
    })
    const post = vi.fn().mockResolvedValue({ uuid: 'relationship-1' })
    const results = await persistImportRelationships({
      plans,
      documentUuids: new Map([
        [relationshipDocumentKey(parent), 'parent-document'],
        [relationshipDocumentKey(child), 'child-document'],
      ]),
      predicateUuids: new Map([['belongs_to', 'predicate-1']]),
      signal: new AbortController().signal,
      post,
    })

    expect(results).toEqual([
      { relationshipKey: 'child-type:source:parent-1:belongs_to', status: 'created' },
    ])
    expect(post).toHaveBeenCalledWith(
      {
        from_document_uuid: 'child-document',
        to_document_uuid: 'parent-document',
        predicate_uuid: 'predicate-1',
      },
      expect.any(AbortSignal)
    )
  })

  it('batches relationship writes', async () => {
    const parents = ['1', '2', '3'].map((id) => candidate('source', id, 'parent-type', 'parents'))
    const children = ['1', '2', '3'].map((id) => candidate('source', id, 'child-type', 'children'))
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            { object_type_slug: 'children', to_parent_predicate: 'belongs_to' },
          ]),
        ],
      ]),
      candidates: [...parents, ...children],
    })
    let activePosts = 0
    let maximumActivePosts = 0
    const post = vi.fn(async () => {
      activePosts += 1
      maximumActivePosts = Math.max(maximumActivePosts, activePosts)
      await new Promise((resolve) => setTimeout(resolve, 0))
      activePosts -= 1
    })

    const results = await persistImportRelationships({
      plans,
      documentUuids: new Map(
        [...parents, ...children].map((item) => [relationshipDocumentKey(item), `${item.objectTypeUuid}-${item.record.provenance.externalId}`])
      ),
      predicateUuids: new Map([['belongs_to', 'predicate-1']]),
      signal: new AbortController().signal,
      post,
      batchSize: 2,
      delayMsBetweenBatches: 0,
    })

    expect(results).toHaveLength(3)
    expect(maximumActivePosts).toBe(2)
    expect(post).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['both documents are new', 'parent-document', 'child-document'],
    ['the parent already exists', 'existing-parent', 'child-document'],
    ['the child already exists', 'parent-document', 'existing-child'],
  ])('persists relationships when %s', async (_caseName, parentUuid, childUuid) => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const child = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            {
              object_type_slug: 'children',
              to_parent_predicate: 'belongs_to',
            },
          ]),
        ],
      ]),
      candidates: [child, parent],
    })
    const post = vi.fn().mockResolvedValue({ uuid: 'relationship-1' })
    const results = await persistImportRelationships({
      plans,
      documentUuids: new Map([
        [relationshipDocumentKey(parent), parentUuid],
        [relationshipDocumentKey(child), childUuid],
      ]),
      predicateUuids: new Map([['belongs_to', 'predicate-1']]),
      signal: new AbortController().signal,
      post,
    })

    expect(results).toEqual([
      { relationshipKey: 'child-type:source:parent-1:belongs_to', status: 'created' },
    ])
    expect(post).toHaveBeenCalledWith(
      {
        from_document_uuid: childUuid,
        to_document_uuid: parentUuid,
        predicate_uuid: 'predicate-1',
      },
      expect.any(AbortSignal)
    )
  })

  it('allows a failed relationship to be retried without changing the plan', async () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const child = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            {
              object_type_slug: 'children',
              to_parent_predicate: 'belongs_to',
            },
          ]),
        ],
      ]),
      candidates: [parent, child],
    })
    let attempts = 0
    const post = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('temporary failure')
      return { uuid: 'relationship-1' }
    })
    const options = {
      plans,
      documentUuids: new Map([
        [relationshipDocumentKey(parent), 'parent-document'],
        [relationshipDocumentKey(child), 'child-document'],
      ]),
      predicateUuids: new Map([['belongs_to', 'predicate-1']]),
      signal: new AbortController().signal,
      post,
    }

    const first = await persistImportRelationships(options)
    const retry = await persistImportRelationships({
      ...options,
      plans: plans.filter((plan) =>
        first.some(
          (result) =>
            result.status === 'failed' && result.relationshipKey === importRelationshipKey(plan)
        )
      ),
    })

    expect(first[0]).toMatchObject({ status: 'failed' })
    expect(retry[0]).toMatchObject({ status: 'created' })
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('retains completed links and leaves later links retryable when cancelled', async () => {
    const parents = ['1', '2', '3'].map((id) => candidate('source', id, 'parent-type', 'parents'))
    const children = ['1', '2', '3'].map((id) => candidate('source', id, 'child-type', 'children'))
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            { object_type_slug: 'children', to_parent_predicate: 'belongs_to' },
          ]),
        ],
      ]),
      candidates: [...parents, ...children],
    })
    const controller = new AbortController()
    const post = vi.fn(async (relationship: { from_document_uuid: string }) => {
      if (relationship.from_document_uuid === 'child-type-2') {
        controller.abort()
        throw new DOMException('Cancelled', 'AbortError')
      }
      return { uuid: 'relationship-1' }
    })

    const results = await persistImportRelationships({
      plans,
      documentUuids: new Map(
        [...parents, ...children].map((item) => [
          relationshipDocumentKey(item),
          `${item.objectTypeUuid}-${item.record.provenance.externalId}`,
        ])
      ),
      predicateUuids: new Map([['belongs_to', 'predicate-1']]),
      signal: controller.signal,
      post,
      batchSize: 1,
      delayMsBetweenBatches: 0,
    })

    expect(results.map(({ status }) => status)).toEqual(['created', 'failed', 'unattempted'])
    expect(results[0]).toMatchObject({ status: 'created' })
    expect(results[1]).toMatchObject({ status: 'failed', error: expect.stringContaining('retry') })
    expect(results[2]).toMatchObject({ status: 'unattempted' })
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('publishes unattempted links to the caller when persistence starts cancelled', async () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const child = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        ['parent-type', objectType('parent-type', 'parents', [
          { object_type_slug: 'children', to_parent_predicate: 'belongs_to' },
        ])],
      ]),
      candidates: [parent, child],
    })
    const controller = new AbortController()
    controller.abort()
    const post = vi.fn()
    const findExisting = vi.fn()
    const onResult = vi.fn()

    const results = await persistImportRelationships({
      plans, documentUuids: new Map(), predicateUuids: new Map(),
      signal: controller.signal, post, findExisting, onResult,
    })

    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ status: 'unattempted' })
    expect(onResult).toHaveBeenCalledExactlyOnceWith(results[0])
    expect(post).not.toHaveBeenCalled()
    expect(findExisting).not.toHaveBeenCalled()
  })

  it('does not post a relationship that already exists on repeat import', async () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const child = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            {
              object_type_slug: 'children',
              to_parent_predicate: 'belongs_to',
            },
          ]),
        ],
      ]),
      candidates: [parent, child],
    })
    const post = vi.fn().mockResolvedValue({ uuid: 'relationship-1' })
    let relationshipExists = false
    const findExisting = vi.fn(async () => relationshipExists)
    const options = {
      plans,
      documentUuids: new Map([
        [relationshipDocumentKey(parent), 'parent-document'],
        [relationshipDocumentKey(child), 'child-document'],
      ]),
      predicateUuids: new Map([['belongs_to', 'predicate-1']]),
      signal: new AbortController().signal,
      post,
      findExisting,
    }
    const first = await persistImportRelationships(options)
    relationshipExists = true
    const repeat = await persistImportRelationships(options)

    expect(first).toEqual([
      { relationshipKey: 'child-type:source:parent-1:belongs_to', status: 'created' },
    ])
    expect(repeat).toEqual([
      { relationshipKey: 'child-type:source:parent-1:belongs_to', status: 'existing' },
    ])
    expect(findExisting).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('does not post after cancellation during the duplicate lookup', async () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const child = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            { object_type_slug: 'children', to_parent_predicate: 'belongs_to' },
          ]),
        ],
      ]),
      candidates: [parent, child],
    })
    const controller = new AbortController()
    const post = vi.fn()
    const findExisting = vi.fn(async () => {
      controller.abort()
      return false
    })

    const results = await persistImportRelationships({
      plans,
      documentUuids: new Map([
        [relationshipDocumentKey(parent), 'parent-document'],
        [relationshipDocumentKey(child), 'child-document'],
      ]),
      predicateUuids: new Map([['belongs_to', 'predicate-1']]),
      signal: controller.signal,
      post,
      findExisting,
    })

    expect(results[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('retry') })
    expect(post).not.toHaveBeenCalled()
  })

  it('reports which relationship UUID is unavailable', async () => {
    const parent = candidate('source', 'parent-1', 'parent-type', 'parents')
    const child = candidate('source', 'parent-1', 'child-type', 'children')
    const plans = planImportRelationships({
      parentObjectTypes: new Map([
        [
          'parent-type',
          objectType('parent-type', 'parents', [
            {
              object_type_slug: 'children',
              to_parent_predicate: 'belongs_to',
            },
          ]),
        ],
      ]),
      candidates: [parent, child],
    })

    const results = await persistImportRelationships({
      plans,
      documentUuids: new Map(),
      predicateUuids: new Map([['belongs_to', 'predicate-1']]),
      signal: new AbortController().signal,
      post: vi.fn(),
    })

    expect(results).toEqual([
      {
        relationshipKey: 'child-type:source:parent-1:belongs_to',
        status: 'blocked',
        error: 'UUID unavailable for child document, parent document',
      },
    ])
  })
})
