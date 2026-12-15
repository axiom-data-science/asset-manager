import readXlsxFile, { type Sheet, type SheetData } from 'read-excel-file/universal'
import { parseCSV, type ParsedCSV } from '@/lib/csv'
import type { JSONSchema6 } from 'json-schema'
import type { ImportRelationshipRule } from './types'

export type ParsedWorkbookSheet = {
    name: string
    text: string
    parsed: ParsedCSV
    objectTypeSlug?: string
    embeddedSchema?: JSONSchema6
    schemaUuid?: string
    schemaVersion?: string
    parentWorksheet?: string
    relationshipRule?: ImportRelationshipRule
}

type WorkbookTabMapping = {
    tab: string
    object: string
    path: string
    sourceMapping: string
    valueField: string
    schemaUuid: string
    schemaVersion: string
}

type WorkbookLookup = {
    childTab: string
    parentTab: string
    parentField: string
    childField: string
    predicate: string
}

const serializeCell = (value: SheetData[number][number]): string => {
    const text = value instanceof Date ? value.toISOString() : String(value ?? '')
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const worksheetToCSV = (rows: SheetData): string =>
    rows
        .filter((row) => row.some((value) => value !== null && value !== ''))
        .map((row) => row.map(serializeCell).join(','))
        .join('\n')

export const convertWorkbookSheets = (sheets: Sheet[]): ParsedWorkbookSheet[] =>
    sheets.flatMap(({ sheet: name, data }) => {
        const text = worksheetToCSV(data)
        const parsed = parseCSV(text, !sheets.some(({ sheet }) => sheet === '_fields'))
        return parsed.headers.length > 0 ? [{ name, text, parsed }] : []
    })

export const parseWorkbook = async (data: ArrayBuffer): Promise<ParsedWorkbookSheet[]> =>
    convertWorkbookSheets(await readXlsxFile(data))

export const parseWorkbookFile = async (file: File): Promise<ParsedWorkbookSheet[]> =>
    parseWorkbook(await file.arrayBuffer())

const rowText = (row: Record<string, string | number>, key: string): string =>
    String(row[key] ?? '').trim()

const rowsForMetadata = <T,>(
    sheet: ParsedWorkbookSheet | undefined,
    requiredColumns: string[],
    createEntry: (row: Record<string, string | number>) => T | undefined,
    label: string
): T[] => {
    if (!sheet) throw new Error(`The workbook is missing the ${label} metadata sheet.`)
    const headers = new Set(sheet.parsed.headers.map(({ key }) => key))
    const missingColumns = requiredColumns.filter((column) => !headers.has(column))
    if (missingColumns.length > 0) {
        throw new Error(
            `The workbook ${label} metadata is missing columns: ${missingColumns.join(', ')}.`
        )
    }
    return sheet.parsed.data.flatMap((row) => {
        const entry = createEntry(row)
        return entry ? [entry] : []
    })
}

const rowsMatch = (
    parentRow: Record<string, string | number>,
    childRow: Record<string, string | number>,
    lookups: WorkbookLookup[]
): boolean =>
    lookups.length > 0 &&
    lookups.every(({ parentField, childField }) => {
        const parentValue = rowText(parentRow, parentField)
        const childValue = rowText(childRow, childField)
        return parentValue !== '' && childValue !== '' && parentValue === childValue
    })

const workbookRowHasData = (value: string | number): boolean =>
    typeof value === 'number' || String(value).trim() !== ''

const arrayPathPrefixes = (path: string): string[] => {
    const prefixes: string[] = []
    const segments: string[] = []
    for (const segment of path.split('.')) {
        segments.push(segment)
        if (segment.endsWith('[]')) prefixes.push(segments.join('.'))
    }
    return prefixes
}

const nestedArrayHasMultipleItems = (value: unknown): boolean =>
    Array.isArray(value) &&
    (value.length > 1 || value.some((item) => nestedArrayHasMultipleItems(item)))

const unwrapSingleArrayItems = (value: unknown): unknown =>
    Array.isArray(value) && value.length === 1 ? unwrapSingleArrayItems(value[0]) : value

const nestedArrayHasData = (value: unknown): boolean =>
    Array.isArray(value)
        ? value.some(nestedArrayHasData)
        : value !== null && value !== undefined && workbookRowHasData(value as string | number)

const workbookIdentityFields = new Set([
    'recordingId',
    'channelId',
    'dutyCycleId',
    'sampleRateId',
    'qualityEntryId',
    'analysisId',
])

const composeWorkbookSource = (
    rootTab: WorkbookTabMapping,
    tabs: WorkbookTabMapping[],
    lookups: WorkbookLookup[],
    sheetsByName: Map<string, ParsedWorkbookSheet>,
    fieldMappings?: Map<string, Map<string, string>>
): ParsedWorkbookSheet => {
    const rootSheet = sheetsByName.get(rootTab.tab)
    if (!rootSheet) throw new Error(`The workbook is missing the ${rootTab.tab} source sheet.`)

    const sourceTabs = tabs.filter(
        (tab) => tab.object === rootTab.object && tab.sourceMapping === rootTab.sourceMapping
    )
    const sourceTabNames = new Set(sourceTabs.map(({ tab }) => tab))
    const linkedAncestorRows = (
        childTab: string,
        childRow: Record<string, string | number>,
        ancestorTab: string,
        visited = new Set<string>()
    ): Record<string, string | number>[] => {
        if (childTab === ancestorTab) return [childRow]
        if (visited.has(childTab)) return []
        const nextVisited = new Set(visited).add(childTab)
        const parentTabNames = new Set(
            lookups
                .filter(
                    (lookup) =>
                        lookup.childTab === childTab && sourceTabNames.has(lookup.parentTab)
                )
                .map(({ parentTab }) => parentTab)
        )
        const matches = new Set<Record<string, string | number>>()
        for (const parentTab of parentTabNames) {
            const parentLookups = lookups.filter(
                (lookup) => lookup.childTab === childTab && lookup.parentTab === parentTab
            )
            const parentSheet = sheetsByName.get(parentTab)
            if (!parentSheet) continue
            const parentRows = parentSheet.parsed.data.filter((parentRow) =>
                rowsMatch(parentRow, childRow, parentLookups)
            )
            for (const parentRow of parentRows) {
                linkedAncestorRows(parentTab, parentRow, ancestorTab, nextVisited).forEach(
                    (ancestorRow) => matches.add(ancestorRow)
                )
            }
        }
        return [...matches]
    }

    const dataField = (tab: string, heading: string, excluded = false) =>
        fieldMappings ? fieldMappings.get(tab)?.get(heading) : excluded ? undefined : heading

    const composedRows = rootSheet.parsed.data.map((rootRow) => {
        const outputRow = new Map<string, string | number>()
        Object.entries(rootRow).forEach(([field, value]) => {
            const destination = dataField(rootTab.tab, field)
            if (destination && workbookRowHasData(value)) outputRow.set(destination, value)
        })

        for (const tab of sourceTabs) {
            if (tab.tab === rootTab.tab) continue
            const sheet = sheetsByName.get(tab.tab)
            if (!sheet) throw new Error(`The workbook is missing the ${tab.tab} source sheet.`)

            const rootLookups = lookups.filter(
                (lookup) => lookup.childTab === tab.tab && lookup.parentTab === rootTab.tab
            )
            if (rootLookups.length === 0) {
                throw new Error(
                    `The workbook has no direct lookup from ${tab.tab} to ${rootTab.tab}.`
                )
            }

            const matchingRows = sheet.parsed.data.filter((childRow) =>
                rowsMatch(rootRow, childRow, rootLookups)
            )
            const childLookups = lookups.filter((lookup) => lookup.childTab === tab.tab)
            const lookupsByParent = childLookups.reduce((grouped, lookup) => {
                const entries = grouped.get(lookup.parentTab) ?? []
                grouped.set(lookup.parentTab, [...entries, lookup])
                return grouped
            }, new Map<string, WorkbookLookup[]>())
            const validateParentRows = (childRow: Record<string, string | number>) => {
                for (const [parentTab, parentLookups] of lookupsByParent) {
                    if (parentTab === rootTab.tab) continue
                    if (!sourceTabNames.has(parentTab)) continue
                    const parentSheet = sheetsByName.get(parentTab)
                    if (!parentSheet) throw new Error(`The workbook is missing the ${parentTab} source sheet.`)
                    const childParentMatches = parentSheet.parsed.data.filter((parentRow) =>
                        rowsMatch(parentRow, childRow, parentLookups)
                    )
                    if (childParentMatches.length !== 1) {
                        throw new Error(
                            `The ${tab.tab} row must match exactly one ${parentTab} row by ${parentLookups
                                .map(({ childField }) => childField)
                                .join(', ')}.`
                        )
                    }
                }
            }

            if (tab.path.includes('[]')) {
                matchingRows.forEach(validateParentRows)
                const ancestorTabs = arrayPathPrefixes(tab.path)
                    .slice(0, -1)
                    .map((ancestorPath) => {
                        const ancestorTab = sourceTabs.find(({ path }) => path === ancestorPath)
                        if (!ancestorTab) {
                            throw new Error(
                                `The ${tab.tab} array path ${tab.path} is missing its ${ancestorPath} parent tab.`
                            )
                        }
                        return ancestorTab
                    })
                const ancestorRowsByChild = new Map<
                    Record<string, string | number>,
                    Record<string, string | number>[]
                >()
                for (const childRow of matchingRows) {
                    const ancestors = ancestorTabs.map((ancestorTab) => {
                        const matches = linkedAncestorRows(tab.tab, childRow, ancestorTab.tab)
                        if (matches.length !== 1) {
                            throw new Error(
                                `The ${tab.tab} row must match exactly one ${ancestorTab.tab} row for nested array path ${tab.path}.`
                            )
                        }
                        return matches[0]
                    })
                    ancestorRowsByChild.set(childRow, ancestors)
                }
                const nestedValuesForField = (
                    rows: Record<string, string | number>[],
                    field: string,
                    ancestorIndex = 0
                ): unknown[] => {
                    if (ancestorIndex === ancestorTabs.length) {
                        return rows.map((row) => row[field] ?? null)
                    }
                    const groups = new Map<
                        Record<string, string | number>,
                        Record<string, string | number>[]
                    >()
                    for (const row of rows) {
                        const ancestor = ancestorRowsByChild.get(row)?.[ancestorIndex]
                        if (!ancestor) {
                            throw new Error(
                                `The ${tab.tab} row is missing its ${ancestorTabs[ancestorIndex].tab} array parent.`
                            )
                        }
                        const group = groups.get(ancestor) ?? []
                        group.push(row)
                        groups.set(ancestor, group)
                    }
                    if (fieldMappings) {
                        const ancestorTab = ancestorTabs[ancestorIndex].tab
                        const parentTab = ancestorTabs[ancestorIndex - 1]?.tab ?? rootTab.tab
                        const parentRow = ancestorIndex === 0 ? rootRow : ancestorRowsByChild.get(rows[0])?.[ancestorIndex - 1]
                        const ancestorRows = sheetsByName.get(ancestorTab)?.parsed.data ?? []
                        return ancestorRows
                            .filter((ancestor) => parentRow !== undefined && linkedAncestorRows(ancestorTab, ancestor, parentTab).includes(parentRow))
                            .map((ancestor) => {
                                const group = groups.get(ancestor)
                                return group ? nestedValuesForField(group, field, ancestorIndex + 1) : []
                            })
                    }
                    return [...groups.values()].map((group) =>
                        nestedValuesForField(group, field, ancestorIndex + 1)
                    )
                }
                const setArrayValue = (field: string, values: unknown[]) => {
                    if (!nestedArrayHasData(values)) return
                    const value = nestedArrayHasMultipleItems(values)
                        ? JSON.stringify(values)
                        : unwrapSingleArrayItems(values)
                    if (outputRow.has(tab.path) || outputRow.has(field)) {
                        throw new Error(
                            `Multiple workbook values map to ${tab.path || field} for ${rootTab.object} "${rowText(rootRow, 'project') || rowText(rootRow, 'deploymentTitle')}".`
                        )
                    }
                    outputRow.set(field, value as string | number)
                }

                if (tab.valueField) {
                    setArrayValue(tab.path, nestedValuesForField(matchingRows, tab.valueField))
                    continue
                }

                const relationshipFields = new Set(
                    childLookups.map(({ childField }) => childField)
                )
                const dataFields = new Set(matchingRows.flatMap((row) => Object.keys(row)))
                for (const field of dataFields) {
                    const destination = dataField(tab.tab, field, relationshipFields.has(field) || workbookIdentityFields.has(field))
                    if (!destination) continue
                    const path = `${tab.path}.${destination}`
                    setArrayValue(path, nestedValuesForField(matchingRows, field))
                }
                continue
            }

            for (const childRow of matchingRows) {
                validateParentRows(childRow)
                const relationshipFields = new Set(
                    childLookups.map(({ childField }) => childField)
                )
                if (tab.valueField) {
                    const value = childRow[tab.valueField]
                    if (value !== undefined && workbookRowHasData(value)) {
                        if (outputRow.has(tab.path)) {
                            throw new Error(
                                `Multiple workbook values map to ${tab.path} for ${rootTab.object} "${rowText(rootRow, 'project') || rowText(rootRow, 'deploymentTitle')}".`
                            )
                        }
                        outputRow.set(tab.path, value)
                    }
                    continue
                }

                for (const [field, value] of Object.entries(childRow)) {
                    const destination = dataField(tab.tab, field, relationshipFields.has(field) || workbookIdentityFields.has(field))
                    if (!destination || !workbookRowHasData(value)) continue
                    const path = tab.path ? `${tab.path}.${destination}` : destination
                    if (outputRow.has(path)) {
                        throw new Error(
                            `Multiple workbook values map to ${path} for ${rootTab.object} "${rowText(rootRow, 'project') || rowText(rootRow, 'deploymentTitle')}".`
                        )
                    }
                    outputRow.set(path, value)
                }
            }
        }

        return outputRow
    })

    const declaredHeaders = fieldMappings ? sourceTabs.flatMap(({ tab, path, valueField }) =>
        valueField ? [path] : [...(fieldMappings.get(tab)?.values() ?? [])]
            .filter(Boolean)
            .map((field) => path ? `${path}.${field}` : field)
    ) : []
    const headers = [...new Set([...declaredHeaders, ...composedRows.flatMap((row) => [...row.keys()])])]
    const text = worksheetToCSV([
        headers,
        ...composedRows.map((row) => headers.map((header) => row.get(header) ?? '')),
    ])
    return {
        name: fieldMappings ? rootTab.tab : rootTab.object,
        text,
        parsed: parseCSV(text, !fieldMappings),
        ...(fieldMappings && { objectTypeSlug: rootTab.object, schemaUuid: rootTab.schemaUuid || undefined, schemaVersion: rootTab.schemaVersion || undefined }),
    }
}

export const composeWorkbookByTabLookups = (
    sheets: ParsedWorkbookSheet[]
): ParsedWorkbookSheet[] => {
    const sheetsByName = new Map(sheets.map((sheet) => [sheet.name, sheet]))
    const explicit = sheetsByName.has('_fields')
    if (sheetsByName.has('_workbook')) {
        const versions = rowsForMetadata(
            sheetsByName.get('_workbook'), ['version'], (row) => rowText(row, 'version'), '_workbook'
        )
        if (versions.length !== 1 || versions[0] !== '1' || !explicit) {
            throw new Error('Workbook format version 1 requires one version row and a _fields sheet.')
        }
    }
    const tabs = rowsForMetadata(
        sheetsByName.get('_tabs'),
        ['tab', 'object', 'path', 'sourceMapping', 'valueField'],
        (row): WorkbookTabMapping | undefined => {
            const tab = rowText(row, 'tab')
            if (explicit && (!tab || !rowText(row, 'object'))) {
                throw new Error('Each _tabs row must declare a worksheet and object type.')
            }
            if (!tab) return undefined
            return {
                tab,
                object: rowText(row, 'object'),
                path: rowText(row, 'path'),
                sourceMapping: rowText(row, 'sourceMapping'),
                valueField: rowText(row, 'valueField'),
                schemaUuid: rowText(row, 'schemaUuid'),
                schemaVersion: rowText(row, 'schemaVersion'),
            }
        },
        '_tabs'
    )
    const lookups = rowsForMetadata(
        sheetsByName.get('_lookups'),
        ['childTab', 'parentTab', 'parentField', 'childField'],
        (row): WorkbookLookup | undefined => {
            const childTab = rowText(row, 'childTab')
            const parentTab = rowText(row, 'parentTab')
            const parentField = rowText(row, 'parentField')
            const childField = rowText(row, 'childField')
            if (explicit && !(childTab && parentTab && parentField && childField)) {
                throw new Error('Each _lookups row must declare both worksheets and column headings.')
            }
            return childTab && parentTab && parentField && childField
                ? { childTab, parentTab, parentField, childField, predicate: rowText(row, 'predicate') }
                : undefined
        },
        '_lookups'
    )

    const tabNames = new Set(tabs.map(({ tab }) => tab))
    if (tabNames.size !== tabs.length) throw new Error('The workbook _tabs metadata repeats a worksheet.')
    const missingSheets = tabs
        .map(({ tab }) => tab)
        .filter((tab) => !sheetsByName.has(tab))
    if (missingSheets.length > 0) {
        throw new Error(
            `The workbook metadata references missing sheets: ${[...new Set(missingSheets)].join(', ')}.`
        )
    }
    const unknownLookupTabs = lookups
        .flatMap(({ childTab, parentTab }) => [childTab, parentTab])
        .filter((tab) => !tabNames.has(tab))
    if (unknownLookupTabs.length > 0) {
        throw new Error(
            `The workbook lookup metadata references unknown tabs: ${[...new Set(unknownLookupTabs)].join(', ')}.`
        )
    }

    const validateHeading = (tab: string, heading: string) => {
        if (!sheetsByName.get(tab)?.parsed.headers.some(({ key }) => key === heading)) {
            throw new Error(`The workbook metadata references an unknown column ${tab}.${heading}.`)
        }
    }
    if (explicit) {
        for (const { parentTab, childTab, parentField, childField } of lookups) {
            validateHeading(parentTab, parentField)
            validateHeading(childTab, childField)
        }
        for (const { tab, valueField } of tabs) {
            if (valueField) validateHeading(tab, valueField)
        }
    }

    const roots = tabs.filter(({ path }) => path === '')
    if (roots.length === 0) throw new Error('The workbook metadata does not declare any root tabs.')
    for (const tab of tabs) {
        const rootsForSource = roots.filter(
            (root) => root.object === tab.object && root.sourceMapping === tab.sourceMapping
        )
        if (rootsForSource.length !== 1) {
            throw new Error(
                `The ${tab.tab} tab must belong to exactly one root source for ${tab.object}.`
            )
        }
        if (tab.tab !== rootsForSource[0].tab) {
            const rootLookups = lookups.filter(
                (lookup) => lookup.childTab === tab.tab && lookup.parentTab === rootsForSource[0].tab
            )
            const rootSheet = sheetsByName.get(rootsForSource[0].tab)
            const childSheet = sheetsByName.get(tab.tab)
            if (!rootSheet || !childSheet || rootLookups.length === 0) {
                throw new Error(
                    `The ${tab.tab} tab must declare a lookup to its root tab ${rootsForSource[0].tab}.`
                )
            }
            for (const childRow of childSheet.parsed.data) {
                const matches = rootSheet.parsed.data.filter((rootRow) =>
                    rowsMatch(rootRow, childRow, rootLookups)
                )
                if (matches.length !== 1) {
                    throw new Error(
                        `The ${tab.tab} row must match exactly one ${rootsForSource[0].tab} row.`
                    )
                }
            }
        }
    }
    const fieldsSheet = sheetsByName.get('_fields')
    const fieldMappings = fieldsSheet && new Map<string, Map<string, string>>(
        tabs.map(({ tab }) => [tab, new Map()])
    )
    if (fieldMappings) {
        const fields = rowsForMetadata(fieldsSheet, ['tab', 'heading', 'field'], (row) => ({
            tab: rowText(row, 'tab'),
            heading: rowText(row, 'heading'),
            field: rowText(row, 'field'),
        }), '_fields')
        for (const { tab, heading, field } of fields) {
            const columns = fieldMappings.get(tab)
            if (!columns || !sheetsByName.get(tab)?.parsed.headers.some(({ key }) => key === heading)) {
                throw new Error(`The workbook _fields metadata references an unknown column ${tab}.${heading}.`)
            }
            if (columns.has(heading) || (field && [...columns.values()].includes(field))) {
                throw new Error(`The workbook _fields metadata repeats a heading or destination for ${tab}.${heading}.`)
            }
            columns.set(heading, field)
        }
        for (const { tab, valueField } of tabs) {
            for (const { key } of sheetsByName.get(tab)?.parsed.headers ?? []) {
                if (!fieldMappings.get(tab)?.has(key) && key !== valueField) {
                    throw new Error(`The workbook _fields metadata is missing a mapping for ${tab}.${key}.`)
                }
            }
        }
    }
    const embeddedSchemas = new Map<string, JSONSchema6>()
    const schemaSheet = sheetsByName.get('_schemas')
    if (explicit && schemaSheet) {
        const chunksByType = new Map<string, string[]>()
        const entries = rowsForMetadata(schemaSheet, ['object', 'jsonChunk'], (row) => ({
            object: rowText(row, 'object'),
            chunk: rowText(row, 'jsonChunk'),
        }), '_schemas')
        for (const { object, chunk } of entries) {
            if (!roots.some((root) => root.object === object)) {
                throw new Error(`The workbook schema metadata references an unknown object type ${object}.`)
            }
            const chunks = chunksByType.get(object) ?? []
            const text: unknown = JSON.parse(chunk)
            if (typeof text !== 'string') throw new Error(`Invalid schema metadata for ${object}.`)
            chunks.push(text)
            chunksByType.set(object, chunks)
        }
        for (const [object, chunks] of chunksByType) {
            const schema: unknown = JSON.parse(chunks.join(''))
            if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
                throw new Error(`Invalid schema metadata for ${object}.`)
            }
            embeddedSchemas.set(object, schema as JSONSchema6)
        }
    }

    return roots.map((root) => {
        const source = composeWorkbookSource(root, tabs, lookups, sheetsByName, fieldMappings)
        const embeddedSchema = embeddedSchemas.get(root.object)
        if (embeddedSchema) source.embeddedSchema = embeddedSchema
        if (!fieldMappings) return source
        const documentLookups = lookups.filter(({ childTab, parentTab }) =>
            childTab === root.tab && roots.some(({ tab }) => tab === parentTab)
        )
        if (documentLookups.length === 0) return source
        if (documentLookups.length > 1) {
            throw new Error(`The ${root.tab} worksheet can declare one document parent lookup.`)
        }
        const lookup = documentLookups[0]
        const parent = roots.find(({ tab }) => tab === lookup.parentTab)!
        const parentMatchField = fieldMappings.get(parent.tab)?.get(lookup.parentField)
        const childMatchField = fieldMappings.get(root.tab)?.get(lookup.childField)
        if (!parentMatchField || !childMatchField || !lookup.predicate || parent.object === root.object) {
            throw new Error(`The ${root.tab} document lookup needs mapped schema fields, a predicate, and a different parent type.`)
        }
        return {
            ...source,
            parentWorksheet: parent.tab,
            relationshipRule: {
                parentObjectTypeSlug: parent.object,
                childObjectTypeSlug: root.object,
                parentMatchField,
                childMatchField,
                predicate: lookup.predicate,
            },
        }
    })
}
