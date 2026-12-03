// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { appVariant } from './index'

describe('PAM CSV import view', () => {
    it('uses the PAM entry and document success pages', () => {
        expect(appVariant.components?.HomePage).toBeDefined()
        expect(appVariant.components?.DocumentSuccessPage).toBeDefined()
    })

    it('configures the known document sources and parent-child relationships', () => {
        const view = appVariant.csvImportViews?.find(({ id }) => id === 'pam-csv')

        expect(view).toMatchObject({
            path: '/import/csv/pam',
            config: {
                mapping: 'required',
                relationships: 'fixed',
                workbookComposition: 'tab-lookups',
                relationshipRules: [
                    {
                        parentObjectTypeSlug: 'pam_project',
                        childObjectTypeSlug: 'pam_site',
                        parentMatchField: 'project',
                        childMatchField: 'project',
                        predicate: 'has_parent',
                    },
                    {
                        parentObjectTypeSlug: 'pam_site',
                        childObjectTypeSlug: 'pam_deployment',
                        parentMatchField: 'siteOrCruiseName',
                        childMatchField: 'siteOrCruiseName',
                        predicate: 'has_parent',
                    },
                ],
                sourceConfigs: expect.arrayContaining([
                    expect.objectContaining({ key: 'pam-project', typeSlug: 'pam_project', role: 'parent' }),
                    expect.objectContaining({ key: 'pam-site', typeSlug: 'pam_site', role: 'child' }),
                    expect.objectContaining({ key: 'pam-deployment', typeSlug: 'pam_deployment', role: 'child' }),
                ]),
            },
        })

        expect(view?.config.sourceConfigs).toHaveLength(5)
        expect(view?.config.sourceConfigs?.every(({ typeKnown }) => typeKnown)).toBe(true)
        expect(view?.config.sourceConfigs?.find(({ key }) => key === 'pam-deployment')).toMatchObject({
            relationshipFields: ['siteOrCruiseName', 'deploymentTitle'],
        })
    })

    it('maps workbook roots to the three current PAM document types', () => {
        const sources = appVariant.csvImportViews?.find(({ id }) => id === 'pam-csv')?.config.sourceConfigs

        expect(sources).toEqual(expect.arrayContaining([
            expect.objectContaining({
                key: 'pam-project',
                fileName: 'pam_project.csv',
                typeSlug: 'pam_project',
            }),
            expect.objectContaining({
                key: 'pam-site',
                fileName: 'pam_site.csv',
                typeSlug: 'pam_site',
            }),
            expect.objectContaining({
                key: 'pam-deployment',
                fileName: 'pam_deployment.csv',
                typeSlug: 'pam_deployment',
            }),
        ]))
    })

    it('targets current deployment arrays for CSV array sources', () => {
        const sources = appVariant.csvImportViews?.find(({ id }) => id === 'pam-csv')?.config.sourceConfigs

        expect(sources).toEqual(expect.arrayContaining([
            expect.objectContaining({
                key: 'pam-recordings',
                role: 'array',
                arrayTarget: expect.objectContaining({
                    arrayFieldPath: 'recordings',
                    parentSourceKey: 'pam-deployment',
                }),
            }),
            expect.objectContaining({
                key: 'pam-quality-entries',
                role: 'array',
                arrayTarget: expect.objectContaining({
                    arrayFieldPath: 'qualityEntries',
                    parentSourceKey: 'pam-deployment',
                }),
            }),
        ]))
        expect(sources?.some(({ arrayTarget }) => arrayTarget?.arrayFieldPath === 'analyses')).toBe(false)
    })

    it('exposes the four site location branches and emits the discriminator field', () => {
        const config = appVariant.csvImportViews?.find(({ id }) => id === 'pam-csv')?.config

        expect(config?.relationshipPresentation).toBe('guided')
        expect(config?.relationshipRules).toEqual([
            expect.objectContaining({
                parentObjectTypeSlug: 'pam_project',
                childObjectTypeSlug: 'pam_site',
                existingParentPolicy: 'lookup',
            }),
            expect.objectContaining({
                parentObjectTypeSlug: 'pam_site',
                childObjectTypeSlug: 'pam_deployment',
                existingParentPolicy: 'lookup',
            }),
        ])
        expect(config?.sourceConfigs
            ?.filter(({ role }) => role !== 'array')
            .every(({ optional }) => optional)).toBe(true)
        expect(config?.schemaChoices).toEqual([
            expect.objectContaining({
                key: 'locationDetail',
                placeholder: 'Choose a site location type',
                options: [
                    { value: 'stationary_marine', label: 'Stationary marine' },
                    { value: 'stationary_terrestrial', label: 'Stationary terrestrial' },
                    { value: 'mobile_marine', label: 'Mobile marine' },
                    { value: 'multipoint_stationary_marine', label: 'Multipoint stationary marine' },
                ],
            }),
        ])
        expect(config?.sourceConfigs?.find(({ key }) => key === 'pam-site')).toMatchObject({
            schemaChoice: {
                key: 'locationDetail',
                branchPath: 'locationDetail',
                valuePath: 'locationDetail.type',
            },
        })
    })
})