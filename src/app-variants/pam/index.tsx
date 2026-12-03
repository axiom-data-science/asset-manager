import type { AppVariantDefinition } from '@/variants/types'
import Header from '@/app-variants/pam/header'
import WaterLevelEntry from '@/app-variants/pam/entry'
import { AudioLines } from 'lucide-react'
import PAMCreateDocumentSuccess from './create_document_success'

export const appVariant = {
    id: 'pam',
    branding: {
        siteTitle: 'Water Level',
    },
    components: {
        Header,
        HomePage: WaterLevelEntry,
        DocumentSuccessPage: PAMCreateDocumentSuccess,
    },
    csvImportViews: [
        {
            id: 'pam-csv',
            label: 'PAM project import',
            path: '/import/csv/pam',
            icon: AudioLines,
            config: {
                mapping: 'required',
                relationships: 'fixed',
                workbookComposition: 'tab-lookups',
                relationshipPresentation: 'guided',
                schemaChoices: [
                    {
                        key: 'locationDetail',
                        label: 'PAM site location type',
                        showLabel: false,
                        placeholder: 'Choose a site location type',
                        options: [
                            { value: 'stationary_marine', label: 'Stationary marine' },
                            { value: 'stationary_terrestrial', label: 'Stationary terrestrial' },
                            { value: 'mobile_marine', label: 'Mobile marine' },
                            {
                                value: 'multipoint_stationary_marine',
                                label: 'Multipoint stationary marine',
                            },
                        ],
                    },
                ],
                relationshipRules: [
                    {
                        parentObjectTypeSlug: 'pam_project',
                        childObjectTypeSlug: 'pam_site',
                        parentMatchField: 'project',
                        childMatchField: 'project',
                        predicate: 'has_parent',
                        existingParentPolicy: 'lookup',
                    },
                    {
                        parentObjectTypeSlug: 'pam_site',
                        childObjectTypeSlug: 'pam_deployment',
                        parentMatchField: 'siteOrCruiseName',
                        childMatchField: 'siteOrCruiseName',
                        predicate: 'has_parent',
                        existingParentPolicy: 'lookup',
                    },
                ],
                sourceConfigs: [
                    {
                        key: 'pam-project',
                        label: 'Projects',
                        description: 'Upload the PAM project CSV.',
                        fileName: 'pam_project.csv',
                        typeSlug: 'pam_project',
                        typeKnown: true,
                        mapping: 'required',
                        optional: true,
                        role: 'parent',
                        relationshipFields: ['project'],
                    },
                    {
                        key: 'pam-site',
                        label: 'Sites',
                        description: 'Choose the site location type, then upload the PAM site CSV.',
                        fileName: 'pam_site.csv',
                        typeSlug: 'pam_site',
                        typeKnown: true,
                        mapping: 'required',
                        optional: true,
                        role: 'child',
                        relationshipFields: ['project', 'siteOrCruiseName'],
                        schemaChoice: {
                            key: 'locationDetail',
                            branchPath: 'locationDetail',
                            valuePath: 'locationDetail.type',
                        },
                    },
                    {
                        key: 'pam-deployment',
                        label: 'Deployments',
                        description: 'Upload the PAM deployment CSV.',
                        fileName: 'pam_deployment.csv',
                        typeSlug: 'pam_deployment',
                        typeKnown: true,
                        mapping: 'required',
                        optional: true,
                        role: 'child',
                        relationshipFields: ['siteOrCruiseName', 'deploymentTitle'],
                    },
                    {
                        key: 'pam-recordings',
                        label: 'Recording array items',
                        description: 'Rows are embedded in each deployment’s recordings array.',
                        fileName: 'pam_recordings.csv',
                        typeSlug: 'pam_deployment',
                        typeKnown: true,
                        mapping: 'required',
                        optional: true,
                        role: 'array',
                        relationshipFields: ['deploymentTitle'],
                        arrayTarget: {
                            parentSourceKey: 'pam-deployment',
                            arrayFieldPath: 'recordings',
                            parentMatchField: 'deploymentTitle',
                            rowMatchField: 'deploymentTitle',
                        },
                    },
                    {
                        key: 'pam-quality-entries',
                        label: 'Quality entry array items',
                        description: 'Rows are embedded in each deployment’s qualityEntries array.',
                        fileName: 'pam_quality_entries.csv',
                        typeSlug: 'pam_deployment',
                        typeKnown: true,
                        mapping: 'required',
                        optional: true,
                        role: 'array',
                        relationshipFields: ['deploymentTitle'],
                        arrayTarget: {
                            parentSourceKey: 'pam-deployment',
                            arrayFieldPath: 'qualityEntries',
                            parentMatchField: 'deploymentTitle',
                            rowMatchField: 'deploymentTitle',
                        },
                    },
                ],
            },
        },
    ],
} satisfies AppVariantDefinition
