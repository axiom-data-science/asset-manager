import { strToU8, zipSync } from 'fflate'
import type { JSONSchema6 } from 'json-schema'
import { getCSVSchemaAtPath, getCSVSchemaFields, resolveLocalSchemaRefs } from './csv_adapter'

type TemplateSheet = {
    name: string
    rows: string[][]
    dropdowns?: { column: number; values: string[] }[]
}

export const createWorkbookTemplateSheets = (
    objectTypeSlug: string,
    schemaUuid: string,
    schema: JSONSchema6,
    schemaVersion?: number
): TemplateSheet[] => {
    const resolved = resolveLocalSchemaRefs(schema, schema) as JSONSchema6
    const dropdowns = new Map<string, NonNullable<TemplateSheet['dropdowns']>>()
    const fields = [...new Map(getCSVSchemaFields(schema).map((field) => [field.path, field])).values()]
    const leaves = fields.filter(({ path }) =>
        !fields.some((other) => other.path.startsWith(path + '.') || other.path.startsWith(path + '[].'))
    )
    if (leaves.length === 0) throw new Error('The selected schema has no fields to export.')

    const dataSheets = new Map<string, string[][]>([['', [['Record ID']]]])
    const tabs = [['tab', 'object', 'path', 'sourceMapping', 'valueField', 'schemaUuid', 'schemaVersion']]
    const fieldsRows = [['tab', 'heading', 'field']]
    const lookups = [['childTab', 'parentTab', 'parentField', 'childField', 'predicate']]
    for (const field of leaves) {
        const segments = field.path.split('.')
        for (let index = 0; index < segments.length - 1; index++) {
            if (!segments[index].endsWith('[]')) continue
            const path = segments.slice(0, index + 1).join('.')
            if (dataSheets.has(path)) continue
            const ancestors = [...dataSheets.keys()].filter((ancestor) => ancestor && path.startsWith(ancestor + '.'))
            dataSheets.set(path, [['Record ID', ...ancestors.map((ancestor) => ancestor + ' ID'), path + ' ID']])
        }
    }
    const nameByPath = new Map([...dataSheets.keys()].map((path, index) =>
        [path, index === 0 ? 'Records' : `Items ${index}`]
    ))
    for (const [path, rows] of dataSheets) {
        const name = nameByPath.get(path)!
        tabs.push([name, objectTypeSlug, path, objectTypeSlug, '', path ? '' : schemaUuid, path ? '' : String(schemaVersion ?? '')])
        for (const heading of rows[0]) fieldsRows.push([name, heading, ''])
        if (!path) continue
        lookups.push([name, 'Records', 'Record ID', 'Record ID'])
        for (const [ancestor, parentName] of nameByPath) {
            if (ancestor && path.startsWith(ancestor + '.')) {
                for (const heading of dataSheets.get(ancestor)![0].filter((value) => value === 'Record ID' || value.endsWith('[] ID'))) {
                    lookups.push([name, parentName, heading, heading])
                }
            }
        }
    }
    for (const field of leaves) {
        const tabPath = [...dataSheets.keys()].reverse().find((path) => path && field.path.startsWith(path + '.')) ?? ''
        const relativePath = tabPath ? field.path.slice(tabPath.length + 1) : field.path
        const [headings] = dataSheets.get(tabPath)!
        const title = field.title === field.id ? field.id.replace(/([a-z0-9])([A-Z])/g, ' ').replace(/_/g, ' ') : field.title
        const label = title + (field.required ? ' *' : '')
        let heading = label
        for (let suffix = 2; headings.includes(heading); suffix++) heading = `${label} (${suffix})`
        headings.push(heading)
        fieldsRows.push([nameByPath.get(tabPath)!, heading, relativePath])
        const values = !field.path.endsWith('[]') && getCSVSchemaAtPath(resolved, field.path)?.enum
        if (values && values.length > 0 && values.every((value) => typeof value === 'string' && !/[,"\r\n]/.test(value))
            && values.join(',').length <= 255) {
            const options = dropdowns.get(tabPath) ?? []
            options.push({ column: headings.length - 1, values: values as string[] })
            dropdowns.set(tabPath, options)
        }
    }
    return [
        ...[...dataSheets].map(([path, rows]) => ({ name: nameByPath.get(path)!, rows, dropdowns: dropdowns.get(path) })),
        { name: 'Instructions', rows: [
            ['Workbook instructions'],
            ['Enter one record per row on Records. Use a unique Record ID when adding items.'],
            ['On item sheets, repeat the Record ID and any ancestor item IDs. Assign a unique ID to each item within its record.'],
            ['An asterisk marks a field required in its schema object. For scalar lists, enter a JSON array such as ["first","second"].'],
            ['Keep worksheet names, headings, and metadata intact.'],
        ] },
        { name: '_workbook', rows: [['version'], ['1']] },
        { name: '_tabs', rows: tabs },
        { name: '_fields', rows: fieldsRows },
        { name: '_lookups', rows: lookups },
        { name: '_schemas', rows: [
            ['object', 'jsonChunk'],
            ...(JSON.stringify(schema).match(/[\s\S]{1,12000}/g) ?? []).map((chunk) => [objectTypeSlug, JSON.stringify(chunk)]),
        ] },
    ]
}

const xml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[char]!)

const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships'
const officeRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relationships = (entries: string) => `<Relationships xmlns="${packageRelationships}">${entries}</Relationships>`
const relationship = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${officeRelationships}/${type}" Target="${target}"/>`

const columnName = (index: number): string =>
    index < 26 ? String.fromCharCode(65 + index) : columnName(Math.floor(index / 26) - 1) + columnName(index % 26)

export const writeWorkbookTemplate = (sheets: TemplateSheet[]) => {
    const worksheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'
    const parts: Record<string, string> = {
        '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
            <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
            <Default Extension="xml" ContentType="application/xml"/>
            <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
            ${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="${worksheetType}"/>`).join('')}
        </Types>`,
        '_rels/.rels': relationships(relationship('rId1', 'officeDocument', 'xl/workbook.xml')),
        'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${officeRelationships}"><sheets>
            ${sheets.map(({ name }, index) => `<sheet name="${xml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}
        </sheets></workbook>`,
        'xl/_rels/workbook.xml.rels': relationships(sheets.map((_, index) =>
            relationship(`rId${index + 1}`, 'worksheet', `worksheets/sheet${index + 1}.xml`)
        ).join('')),
    }
    sheets.forEach(({ rows, dropdowns }, index) => {
        const data = rows.map((row, rowIndex) =>
            `<row r="${rowIndex + 1}">${row.map((value, column) =>
                `<c r="${columnName(column)}${rowIndex + 1}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`
            ).join('')}</row>`
        ).join('')
        const validations = dropdowns?.map(({ column, values }) => {
            const range = `${columnName(column)}2:${columnName(column)}1048576`
            return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${range}"><formula1>${xml('"' + values.join(',') + '"')}</formula1></dataValidation>`
        }).join('')
        const dataValidations = validations ? `<dataValidations count="${dropdowns?.length}">${validations}</dataValidations>` : ''
        parts[`xl/worksheets/sheet${index + 1}.xml`] = `<worksheet xmlns="${spreadsheet}"><sheetData>${data}</sheetData>${dataValidations}</worksheet>`
    })
    return zipSync(Object.fromEntries(Object.entries(parts).map(([path, contents]) => [path, strToU8(contents)])))
}
