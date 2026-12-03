import type { ImportCandidate } from '@/import/types'
import type { IDocument } from '@/types/types'
import { classifyImportError, type ImportErrorKind } from '@/import/import_errors'

export type ImportRowState = ImportCandidate<unknown> & {
    selected: boolean
    imported: boolean
    loading: boolean
    error?: string
    errorKind?: ImportErrorKind
    savedDocument?: IDocument
}

export const DEFAULT_IMPORT_BATCH_SIZE = 10

const SERIAL_IMPORT_OBJECT_TYPE_SLUGS = new Set([
    'pam_project',
    'pam_site',
    'pam_deployment',
])

export const getInitialImportBatchSize = (objectTypeSlug?: string): number =>
    objectTypeSlug && SERIAL_IMPORT_OBJECT_TYPE_SLUGS.has(objectTypeSlug)
        ? 1
        : DEFAULT_IMPORT_BATCH_SIZE

export const createImportRows = (documents: ImportCandidate<unknown>[]): ImportRowState[] =>
    documents.map((document) => ({
        ...document,
        selected: true,
        imported: false,
        loading: false,
    }))

export const importCandidateListKey = (documents: ImportCandidate<unknown>[]): string =>
    documents
        .map((document) =>
            `${document.provenance.sourceId}:${document.provenance.externalId}:${document.uuid}`
        )
        .join('|')

export const applyBatchResults = (
    rows: ImportRowState[],
    batch: ImportRowState[],
    results: PromiseSettledResult<void>[]
): ImportRowState[] => {
    const resultsById = new Map(batch.map((row, index) => [row.uuid, results[index]]))

    return rows.map((row) => {
        const result = resultsById.get(row.uuid)
        if (!result) return row
        if (result.status === 'fulfilled') {
            return {
                ...row,
                imported: true,
                selected: false,
                loading: false,
                error: undefined,
                errorKind: undefined,
            }
        }
        const error = classifyImportError(result.reason)
        return {
            ...row,
            imported: false,
            loading: false,
            error: error.message,
            errorKind: error.kind,
        }
    })
}