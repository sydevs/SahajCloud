export type { CheckResult, DocumentReport, ReadinessGroup } from './types'

export { buildGroupView } from './groupView'
export { isUploadAssigned, labelOf, refId } from './helpers'

export { runSection } from './runSection'
export { buildStatusGlobalConfig } from './buildStatusGlobalConfig'
export { extractStatusConfig } from './extractMetadata'

export type { GroupSpec, SectionSpec, StatusGlobalSpec } from './spec'
