import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import type { JSONSchema6 } from 'json-schema'
import { parseCSV } from '@/lib/csv'
import { createCSVImportAdapter, inferCSVSchemaFieldMappings } from './csv_adapter'
import {
    composeWorkbookByTabLookups,
    convertWorkbookSheets,
    parseWorkbook,
    parseWorkbookFile,
} from './workbook'
import { createWorkbookTemplateSheets, writeWorkbookTemplate } from './workbook_template'
import { selectWorkbookSheets } from './workbook_selection'
import {
    createCSVMappingFixture,
    createCSVMappingWorkbookArrayBuffer,
    createCSVMappingWorkbookFile,
    csvMappingFixtureText,
    csvMappingFixtureWorksheetData,
} from './testing/csvMappingFixture'

const createSheet = (name: string, headers: string[], rows: Array<Array<string | number>>) => {
    const text = [headers, ...rows]
        .map((row) => row.map((value) => String(value)).join(','))
        .join('\n')
    return { name, text, parsed: parseCSV(text) }
}

const pamTabRows = [
    ['project', 'pam_project', '', 'pam-project', ''],
    ['contributors', 'pam_project', 'contributor[]', 'pam-project', ''],
    ['related_projects', 'pam_project', 'relatedProjects[]', 'pam-project', 'relatedProject'],
    ['history', 'pam_project', 'history[]', 'pam-project', ''],
    ['site', 'pam_site', '', 'pam-site', ''],
    ['stationary_location', 'pam_site', 'locationDetail', 'pam-site', ''],
    ['deployment', 'pam_deployment', '', 'pam-deployment', ''],
    ['recordings', 'pam_deployment', 'recordings[]', 'pam-deployment', ''],
    ['channels', 'pam_deployment', 'recordings[].channels[]', 'pam-deployment', ''],
    ['dutyCycles', 'pam_deployment', 'recordings[].channels[].dutyCycles[]', 'pam-deployment', ''],
    ['sampleRates', 'pam_deployment', 'recordings[].channels[].sampleRates[]', 'pam-deployment', ''],
    ['qualityEntries', 'pam_deployment', 'qualityEntries[]', 'pam-deployment', ''],
    ['channelNumbers', 'pam_deployment', 'qualityEntries[].channelNumbers[]', 'pam-deployment', 'channelNumber'],
]

const pamLookupRows = [
    ['site', 'project', 'project', 'project'],
    ['stationary_location', 'site', 'project', 'project'],
    ['stationary_location', 'site', 'siteOrCruiseName', 'siteOrCruiseName'],
    ['deployment', 'project', 'project', 'project'],
    ['deployment', 'site', 'siteOrCruiseName', 'siteOrCruiseName'],
    ...['recordings', 'channels', 'dutyCycles', 'sampleRates', 'qualityEntries', 'channelNumbers']
        .flatMap((tab) => [
            [tab, 'deployment', 'project', 'project'],
            [tab, 'deployment', 'siteOrCruiseName', 'siteOrCruiseName'],
            [tab, 'deployment', 'deploymentTitle', 'deploymentTitle'],
        ]),
    ['channels', 'recordings', 'recordingId', 'recordingId'],
    ['dutyCycles', 'channels', 'channelId', 'channelId'],
    ['sampleRates', 'dutyCycles', 'dutyCycleId', 'dutyCycleId'],
    ['channelNumbers', 'qualityEntries', 'qualityEntryId', 'qualityEntryId'],
    ['related_projects', 'project', 'project', 'project'],
    ['contributors', 'project', 'project', 'project'],
    ['history', 'project', 'project', 'project'],
]

const createPamWorkbookFixture = (duplicateChannel = false) => [
    createSheet('project', ['project', 'dataSubmitter'], [['P-1', 'Survey team']]),
    createSheet('contributors', ['project', 'name', 'email'], [
        ['P-1', 'Ada', 'ada@example.org'],
        ['P-1', 'Grace', 'grace@example.org'],
    ]),
    createSheet('related_projects', ['project', 'relatedProject'], [['P-1', 'P-0']]),
    createSheet('history', ['project', 'name', 'date', 'statement', 'processing_step'], [
        ['P-1', 'Created', '2026-01-01', 'Initial project', 'submission'],
    ]),
    createSheet('site', ['project', 'siteOrCruiseName', 'platform'], [['P-1', 'S-1', 'Mooring']]),
    createSheet('stationary_location', [
        'project',
        'siteOrCruiseName',
        'type',
        'seaArea',
        'deploymentLocation.latitude',
    ], [['P-1', 'S-1', 'stationary_marine', 'Pacific', 44.5]]),
    createSheet('deployment', [
        'project',
        'siteOrCruiseName',
        'deploymentTitle',
        'dataCollectionName',
        'averageFileLengthMinutes',
        'deploymentDescription',
        'instrument',
        'sourceURI',
        'calibrationState',
        'sensitivityFlatValue',
    ], [['P-1', 'S-1', 'D-1', 'dataset-1', 10, 'Example', 'Hydrophone', 'https://example.org/audio', 'Factory Calibrated', -165]]),
    createSheet('recordings', [
        'project',
        'siteOrCruiseName',
        'deploymentTitle',
        'recordingId',
    ], [['P-1', 'S-1', 'D-1', 'R-1']]),
    createSheet('channels', [
        'project',
        'siteOrCruiseName',
        'deploymentTitle',
        'recordingId',
        'channelId',
        'startTime',
        'endTime',
    ], [
        ['P-1', 'S-1', 'D-1', 'R-1', 'C-1', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'],
        ...(duplicateChannel
            ? [['P-1', 'S-1', 'D-1', 'R-1', 'C-2', '2026-01-02T00:00:00Z', '2026-01-03T00:00:00Z']]
            : []),
    ]),
    createSheet('dutyCycles', [
        'project',
        'siteOrCruiseName',
        'deploymentTitle',
        'recordingId',
        'channelId',
        'dutyCycleId',
        'startTime',
        'duration',
        'interval',
    ], [['P-1', 'S-1', 'D-1', 'R-1', 'C-1', 'DC-1', '2026-01-01T00:00:00Z', 600, 600]]),
    createSheet('sampleRates', [
        'project',
        'siteOrCruiseName',
        'deploymentTitle',
        'recordingId',
        'dutyCycleId',
        'sampleRateId',
        'startTime',
        'sampleRate',
        'sampleBits',
    ], [['P-1', 'S-1', 'D-1', 'R-1', 'DC-1', 'SR-1', '2026-01-01T00:00:00Z', 48000, 24]]),
    createSheet('qualityEntries', [
        'project',
        'siteOrCruiseName',
        'deploymentTitle',
        'qualityEntryId',
        'startTime',
        'endTime',
        'minFrequency',
        'maxFrequency',
        'qualityLevel',
    ], [['P-1', 'S-1', 'D-1', 'QE-1', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 20, 20000, 'good']]),
    createSheet('channelNumbers', [
        'project',
        'siteOrCruiseName',
        'deploymentTitle',
        'qualityEntryId',
        'channelNumber',
    ], [['P-1', 'S-1', 'D-1', 'QE-1', 1]]),
    createSheet('_tabs', ['tab', 'object', 'path', 'sourceMapping', 'valueField'], pamTabRows),
    createSheet('_lookups', ['childTab', 'parentTab', 'parentField', 'childField'], pamLookupRows),
]

describe('parseWorkbook', () => {
    it('rejects bytes that are not a workbook without requiring authentication', async () => {
        const bytes = new TextEncoder().encode('not an XLSX workbook')
        await expect(parseWorkbook(bytes.buffer)).rejects.toThrow()
    })

    it('parses real XLSX bytes and files with ordered non-empty sheets and canonical CSV parity', async () => {
        const sheets = await parseWorkbook(await createCSVMappingWorkbookArrayBuffer())
        const [sites, deployments] = sheets

        expect(sheets.map(({ name }) => name)).toEqual(['Sites', 'Deployments'])
        expect(sites.text).toBe(csvMappingFixtureText)
        expect(sites.parsed.data).toEqual([
            {
                external_key: 'site-1',
                display_name: 'North, Bay',
                summary: 'Line "one", checked',
                owner_name: 'Ada',
                latitude: 44.25,
                parent_code: 'P-9',
                unused: 'discard-me',
            },
        ])
        expect(deployments.text).toContain('deploy-2,South Dock,Deployment row,Lin,12.5,P-2,second-only')
        await expect(parseWorkbookFile(await createCSVMappingWorkbookFile())).resolves.toEqual(sheets)

        const csvSource = createCSVMappingFixture(csvMappingFixtureText).source
        const workbookSource = createCSVMappingFixture(sites.text).source
        const loadRecords = async (adapter: typeof csvSource.adapter) => {
            const candidates = await adapter.discover({
                url: adapter.defaultImportUrl,
                signal: new AbortController().signal,
            })
            return Promise.all(candidates.map((candidate) => adapter.load({ candidate })))
        }

        await expect(loadRecords(workbookSource.adapter)).resolves.toEqual(
            await loadRecords(csvSource.adapter)
        )
        await expect(loadRecords(workbookSource.adapter)).resolves.toMatchObject([
            {
                label: 'North, Bay',
                slug: 'site-1',
                description: 'Line "one", checked',
                data: {
                    metadata: { name: 'North, Bay', summary: 'Line "one", checked', owner: { name: 'Ada' } },
                    locationDetail: {
                        type: 'stationary_marine',
                        deploymentLocation: { latitude: 44.25 },
                    },
                    parent_code: 'P-9',
                },
            },
        ])
    })
})

describe('composeWorkbookByTabLookups', () => {
    it('composes the checked-in simplified PAM workbook using its corrected metadata', async () => {
        const workbookPath = new URL('../../public/pam/pam_import_workbook.xlsx', import.meta.url)
        const bytes = await readFile(workbookPath)
        const sheets = await parseWorkbook(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        )
        const composed = composeWorkbookByTabLookups(sheets)

        expect(composed.map(({ name }) => name)).toEqual([
            'pam_project',
            'pam_site',
            'pam_deployment',
        ])
        expect(composed[0].parsed.headers.map(({ key }) => key)).toContain('contributor[].name')
        expect(composed[1].parsed.headers.map(({ key }) => key)).toContain('locationDetail.type')
        expect(composed[2].parsed.headers.map(({ key }) => key)).toContain(
            'recordings[].channels[].dutyCycles[].duration'
        )
        expect(composed[2].parsed.headers.map(({ key }) => key)).toContain(
            'qualityEntries[].channelNumbers[]'
        )
    })

    it('composes the flattened PAM deployment workbook through its metadata sheets', async () => {
        const workbookPath = new URL(
            '../../public/pam/pam_import_flattened_deployment_workbook.xlsx',
            import.meta.url
        )
        const bytes = await readFile(workbookPath)
        const sheets = await parseWorkbook(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        )
        const [project, site, deployment] = composeWorkbookByTabLookups(sheets)

        expect(sheets.map(({ name }) => name)).toContain('_tabs')
        expect(sheets.map(({ name }) => name)).toContain('_lookups')
        expect([project.name, site.name, deployment.name]).toEqual([
            'pam_project',
            'pam_site',
            'pam_deployment',
        ])
        expect(project.parsed.data[0]).toMatchObject({
            project: 'Example PAM Project',
            'contributor[].name': 'Example Scientist',
        })
        expect(site.parsed.data[0]).toMatchObject({
            project: 'Example PAM Project',
            siteOrCruiseName: 'Example PAM Site',
            'locationDetail.deploymentLocation.seaFloorDepth': -100,
            'locationDetail.deploymentLocation.instrumentDepth': -50,
        })
        expect(deployment.parsed.data[0]).toMatchObject({
            project: 'Example PAM Project',
            siteOrCruiseName: 'Example PAM Site',
            'recordings[].channels[].dutyCycles[].duration': 600,
            'recordings[].channels[].sampleRates[].sampleRate': 48000,
            'qualityEntries[].comments': 'Example channel passed quality review',
            'qualityEntries[].channelNumbers[]': 1,
        })

        const schema: JSONSchema6 = {
            type: 'object',
            properties: {
                recordings: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            channels: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        startTime: { type: 'string' },
                                        endTime: { type: 'string' },
                                        dutyCycles: {
                                            type: 'array',
                                            items: {
                                                type: 'object',
                                                properties: {
                                                    duration: { type: 'number' },
                                                    interval: { type: 'number' },
                                                },
                                            },
                                        },
                                        sampleRates: {
                                            type: 'array',
                                            items: {
                                                type: 'object',
                                                properties: {
                                                    sampleBits: { type: 'integer' },
                                                    sampleRate: { type: 'number' },
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
                qualityEntries: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            comments: { type: 'string' },
                            maxFrequency: { type: 'number' },
                            minFrequency: { type: 'number' },
                            channelNumbers: { type: 'array', items: { type: 'integer' } },
                        },
                    },
                },
            },
        }
        const headers = deployment.parsed.headers.map(({ key }) => key)
        const adapter = createCSVImportAdapter({
            id: 'pam-flattened-deployment',
            text: deployment.text,
            mapping: {
                dataColumns: headers,
                fieldMappings: inferCSVSchemaFieldMappings(headers, schema),
                omitEmptyValues: true,
            },
            schema,
        })
        const [candidate] = await adapter.discover({
            url: adapter.defaultImportUrl,
            signal: new AbortController().signal,
        })
        const record = await adapter.load({ candidate })
        expect(record.data).toMatchObject({
            recordings: [
                {
                    channels: [
                        {
                            startTime: '2025-06-01T12:00:00Z',
                            endTime: '2025-06-30T12:00:00Z',
                            dutyCycles: [{ duration: 600, interval: 600 }],
                            sampleRates: [{ sampleBits: 24, sampleRate: 48000 }],
                        },
                    ],
                },
            ],
            qualityEntries: [
                {
                    comments: 'Example channel passed quality review',
                    maxFrequency: 20000,
                    minFrequency: 20,
                    channelNumbers: [1],
                },
            ],
        })
    })

    it('composes the multi-project flattened PAM workbook with matched parent keys', async () => {
        const workbookPath = new URL(
            '../../public/pam/pam_import_flattened_deployment_workbook_example.xlsx',
            import.meta.url
        )
        const bytes = await readFile(workbookPath)
        const [project, site, deployment] = composeWorkbookByTabLookups(
            await parseWorkbook(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
        )

        expect(project.parsed.data).toHaveLength(3)
        expect(site.parsed.data).toHaveLength(6)
        expect(deployment.parsed.data).toHaveLength(12)
        for (const projectRow of project.parsed.data) {
            const projectSites = site.parsed.data.filter((row) => row.project === projectRow.project)
            expect(projectSites).toHaveLength(2)

            for (const siteRow of projectSites) {
                const siteDeployments = deployment.parsed.data.filter(
                    (row) =>
                        row.project === projectRow.project &&
                        row.siteOrCruiseName === siteRow.siteOrCruiseName
                )
                expect(siteDeployments).toHaveLength(2)
                expect(
                    siteDeployments.every(
                        (row) =>
                            row['recordings[].channels[].dutyCycles[].duration'] === 600 &&
                            row['recordings[].channels[].sampleRates[].sampleRate'] === 48000 &&
                            row['qualityEntries[].channelNumbers[]'] === 1
                    )
                ).toBe(true)
            }
        }
    })

    it('composes the multi-project example workbook with multiple sites and deployments', async () => {
        const workbookPath = new URL(
            '../../public/pam/pam_import_workbook_example.xlsx',
            import.meta.url
        )
        const bytes = await readFile(workbookPath)
        const [project, site, deployment] = composeWorkbookByTabLookups(
            await parseWorkbook(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
        )

        expect(project.parsed.data).toHaveLength(3)
        expect(site.parsed.data).toHaveLength(6)
        expect(deployment.parsed.data).toHaveLength(12)
        const affiliations = project.parsed.data.map((row) => {
            const value = String(row['contributor[].affiliation'])
            return value.startsWith('[') ? JSON.parse(value) as string[] : [value]
        })
        expect(affiliations.flat()).toEqual(['AFSC', 'CROWE', 'BOEM', 'BOSL'])
        expect(affiliations.some((projectAffiliations) => projectAffiliations.length > 1)).toBe(
            true
        )
        expect(
            site.parsed.data.every(
                (row) =>
                    Number(row['locationDetail.deploymentLocation.seaFloorDepth']) < 0 &&
                    Number(row['locationDetail.deploymentLocation.instrumentDepth']) < 0
            )
        ).toBe(true)

        for (const projectRow of project.parsed.data) {
            const projectSites = site.parsed.data.filter((row) => row.project === projectRow.project)
            expect(projectSites).toHaveLength(2)

            for (const siteRow of projectSites) {
                expect(
                    deployment.parsed.data.filter(
                        (row) =>
                            row.project === projectRow.project &&
                            row.siteOrCruiseName === siteRow.siteOrCruiseName
                    )
                ).toHaveLength(2)
            }
        }
    })

    it('composes the simplified PAM workbook into project, site, and nested deployment sources', async () => {
        const [project, site, deployment] = composeWorkbookByTabLookups(createPamWorkbookFixture())

        expect([project.name, site.name, deployment.name]).toEqual([
            'pam_project',
            'pam_site',
            'pam_deployment',
        ])
        expect(project.parsed.data[0]).toMatchObject({
            project: 'P-1',
            'contributor[].name': '["Ada","Grace"]',
            'relatedProjects[]': 'P-0',
            'history[].statement': 'Initial project',
        })
        expect(site.parsed.data[0]).toMatchObject({
            project: 'P-1',
            'locationDetail.type': 'stationary_marine',
            'locationDetail.deploymentLocation.latitude': 44.5,
        })

        const schema: JSONSchema6 = {
            type: 'object',
            properties: {
                deploymentTitle: { type: 'string' },
                dataCollectionName: { type: 'string' },
                averageFileLengthMinutes: { type: 'number' },
                deploymentDescription: { type: 'string' },
                instrument: { type: 'string' },
                sourceURI: { type: 'string' },
                calibrationState: { type: 'string' },
                sensitivityFlatValue: { type: 'number' },
                recordings: {
                    type: 'array',
                    items: {
                        type: 'object',
                        required: ['channels'],
                        properties: {
                            channels: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        startTime: { type: 'string' },
                                        endTime: { type: 'string' },
                                        dutyCycles: {
                                            type: 'array',
                                            items: {
                                                type: 'object',
                                                properties: {
                                                    startTime: { type: 'string' },
                                                    duration: { type: 'number' },
                                                    interval: { type: 'number' },
                                                },
                                            },
                                        },
                                        sampleRates: {
                                            type: 'array',
                                            items: {
                                                type: 'object',
                                                properties: {
                                                    startTime: { type: 'string' },
                                                    sampleRate: { type: 'number' },
                                                    sampleBits: { type: 'integer' },
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
                qualityEntries: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            startTime: { type: 'string' },
                            endTime: { type: 'string' },
                            minFrequency: { type: 'number' },
                            maxFrequency: { type: 'number' },
                            qualityLevel: { type: 'string' },
                            channelNumbers: {
                                type: 'array',
                                items: { type: 'integer' },
                            },
                        },
                    },
                },
            },
        }
        const headers = deployment.parsed.headers.map(({ key }) => key)
        const adapter = createCSVImportAdapter({
            id: 'pam-deployment',
            text: deployment.text,
            mapping: {
                dataColumns: headers,
                fieldMappings: inferCSVSchemaFieldMappings(headers, schema),
                omitEmptyValues: true,
            },
            fieldMappings: { label: 'dataCollectionName' },
            schema,
        })
        const [candidate] = await adapter.discover({
            url: adapter.defaultImportUrl,
            signal: new AbortController().signal,
        })
        const record = await adapter.load({ candidate })

        expect(record.data).toMatchObject({
            recordings: [
                {
                    channels: [
                        {
                            startTime: '2026-01-01T00:00:00Z',
                            dutyCycles: [{ duration: 600, interval: 600 }],
                            sampleRates: [{ sampleRate: 48000, sampleBits: 24 }],
                        },
                    ],
                },
            ],
            qualityEntries: [
                {
                    qualityLevel: 'good',
                    channelNumbers: [1],
                },
            ],
        })
    })

    it('composes repeated nested array rows while preserving their parent grouping', () => {
        const [, , deployment] = composeWorkbookByTabLookups(
            createPamWorkbookFixture(true)
        )
        const row = deployment.parsed.data[0]

        expect(JSON.parse(String(row['recordings[].channels[].startTime']))).toEqual([[
            '2026-01-01T00:00:00Z',
            '2026-01-02T00:00:00Z',
        ]])
    })

    it('reports stale metadata references instead of ignoring sheets', () => {
        const sheets = createPamWorkbookFixture().filter(({ name }) => name !== 'qualityEntries')
        expect(() => composeWorkbookByTabLookups(sheets)).toThrow(
            'The workbook metadata references missing sheets: qualityEntries'
        )
    })
})

describe('convertWorkbookSheets', () => {
    it('returns each non-empty worksheet as an independent CSV source', () => {
        expect(
            convertWorkbookSheets([
                { sheet: 'Sites', data: [['site_name', 'depth'], ['North, Bay', 12]] },
                { sheet: 'Deployments', data: [['deployment'], ['A-1']] },
                { sheet: 'Empty', data: [] },
            ])
        ).toEqual([
            {
                name: 'Sites',
                text: 'site_name,depth\n"North, Bay",12',
                parsed: expect.objectContaining({
                    headers: expect.arrayContaining([
                        expect.objectContaining({ key: 'site_name' }),
                        expect.objectContaining({ key: 'depth' }),
                    ]),
                    data: [{ site_name: 'North, Bay', depth: 12 }],
                }),
            },
            {
                name: 'Deployments',
                text: 'deployment\nA-1',
                parsed: expect.objectContaining({
                    headers: [expect.objectContaining({ key: 'deployment' })],
                    data: [{ deployment: 'A-1' }],
                }),
            },
        ])
    })

    it('produces the same configured canonical records from CSV and converted worksheet data', async () => {
        const csvFixture = createCSVMappingFixture(csvMappingFixtureText)
        const [worksheet] = convertWorkbookSheets([
            {
                sheet: 'Sites',
                data: csvMappingFixtureWorksheetData,
            },
        ])
        const worksheetFixture = createCSVMappingFixture(worksheet.text)
        const loadRecords = async (adapter: typeof csvFixture.source.adapter) => {
            const candidates = await adapter.discover({
                url: adapter.defaultImportUrl,
                signal: new AbortController().signal,
            })
            return Promise.all(candidates.map((candidate) => adapter.load({ candidate })))
        }

        expect(worksheet.text).toBe(csvMappingFixtureText)
        await expect(loadRecords(worksheetFixture.source.adapter)).resolves.toEqual(
            await loadRecords(csvFixture.source.adapter)
        )
        await expect(loadRecords(csvFixture.source.adapter)).resolves.toMatchObject([
            {
                label: 'North, Bay',
                slug: 'site-1',
                description: 'Line "one", checked',
                data: {
                    metadata: { name: 'North, Bay', summary: 'Line "one", checked', owner: { name: 'Ada' } },
                    locationDetail: {
                        type: 'stationary_marine',
                        deploymentLocation: { latitude: 44.25 },
                    },
                    parent_code: 'P-9',
                },
            },
        ])
    })
})

describe('selectWorkbookSheets', () => {
    it('keeps only selected sheets in workbook order', () => {
        const sheets = convertWorkbookSheets([
            { sheet: 'Sites', data: [['site_name'], ['North']] },
            { sheet: 'Deployments', data: [['deployment'], ['A-1']] },
        ])

        expect(selectWorkbookSheets(sheets, new Set(['Deployments']))).toEqual([sheets[1]])
        expect(selectWorkbookSheets(sheets, new Set())).toEqual([])
        expect(selectWorkbookSheets(sheets, new Set(['Deployments', 'Sites']))).toEqual(sheets)
    })
})

describe('explicit workbook column mappings', () => {
    it('maps friendly headings and joins on differently named workbook-only columns', () => {
        const sheets = [
            createSheet('Survey intake', ['Survey ID', 'Survey name'], [['S1', 'Coastal survey']]),
            createSheet('Team members', ['Related survey', 'Full name'], [['S1', 'Morgan']]),
            createSheet('_tabs', ['tab', 'object', 'path', 'sourceMapping', 'valueField'], [
                ['Survey intake', 'survey', '', 'survey', ''],
                ['Team members', 'survey', 'contributors[]', 'survey', ''],
            ]),
            createSheet('_lookups', ['childTab', 'parentTab', 'parentField', 'childField'], [
                ['Team members', 'Survey intake', 'Survey ID', 'Related survey'],
            ]),
            createSheet('_fields', ['tab', 'heading', 'field'], [
                ['Survey intake', 'Survey ID', ''],
                ['Survey intake', 'Survey name', 'surveyName'],
                ['Team members', 'Related survey', ''],
                ['Team members', 'Full name', 'name'],
            ]),
        ]

        expect(composeWorkbookByTabLookups(sheets)).toEqual([
            expect.objectContaining({
                objectTypeSlug: 'survey',
                parsed: expect.objectContaining({
                    data: [{ surveyName: 'Coastal survey', 'contributors[].name': 'Morgan' }],
                }),
            }),
        ])
    })
})

it('round-trips a generated schema workbook through XLSX parsing and nested composition', async () => {
    const template = createWorkbookTemplateSheets('survey', 'schema-1', {
        type: 'object',
        properties: {
            name: { type: 'string', title: 'Survey name' },
            members: {
                type: 'array',
                items: { type: 'object', properties: { name: { type: 'string', title: 'Full name' } } },
            },
        },
    })
    template[0].rows.push(['S1', 'Coastal survey'])
    template[1].rows.push(['S1', 'M1', 'Morgan'], ['S1', 'M2', 'Cameron'])
    const bytes = writeWorkbookTemplate(template)
    const sheets = await parseWorkbook(new Uint8Array(bytes).buffer)
    expect(composeWorkbookByTabLookups(sheets)).toEqual([
        expect.objectContaining({
            objectTypeSlug: 'survey',
            schemaUuid: 'schema-1',
            parsed: expect.objectContaining({
                data: [{ name: 'Coastal survey', 'members[].name': '["Morgan","Cameron"]' }],
            }),
        }),
    ])
})

it('turns an explicit root-to-root lookup into a document relationship rule', () => {
    const sheets = [
        createSheet('Surveys', ['Survey name'], [['Coastal']]),
        createSheet('Stations', ['Survey reference', 'Station name'], [['Coastal', 'North']]),
        createSheet('_tabs', ['tab', 'object', 'path', 'sourceMapping', 'valueField'], [
            ['Surveys', 'survey', '', 'surveys', ''],
            ['Stations', 'station', '', 'stations', ''],
        ]),
        createSheet('_fields', ['tab', 'heading', 'field'], [
            ['Surveys', 'Survey name', 'name'],
            ['Stations', 'Survey reference', 'survey'],
            ['Stations', 'Station name', 'name'],
        ]),
        createSheet('_lookups', ['childTab', 'parentTab', 'parentField', 'childField', 'predicate'], [
            ['Stations', 'Surveys', 'Survey name', 'Survey reference', 'has_parent'],
        ]),
    ]

    expect(composeWorkbookByTabLookups(sheets)[1]).toMatchObject({
        parentWorksheet: 'Surveys',
        relationshipRule: {
            parentObjectTypeSlug: 'survey',
            childObjectTypeSlug: 'station',
            parentMatchField: 'name',
            childMatchField: 'survey',
            predicate: 'has_parent',
        },
    })
})
