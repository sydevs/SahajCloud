import { RecordAtlasSnapshot } from './AtlasSnapshot/RecordAtlasSnapshot'
import { CheckCachePurge } from './CheckCachePurge/CheckCachePurge'
import { CleanupCollections } from './CleanupCollections/CleanupCollections'
import { CleanupOrphanedMedia } from './CleanupOrphanedMedia/CleanupOrphanedMedia'
import { DeliverSubmissions } from './DeliverSubmissions/DeliverSubmissions'
import { SendDigests } from './Digests/SendDigests'
import { ExpireEvents } from './ExpireEvents/ExpireEvents'
import { LocalizeEventAddress } from './LocalizeEventAddress/LocalizeEventAddress'
import { LocalizeRegionName } from './LocalizeRegionName/LocalizeRegionName'
import { PruneTranslations } from './PruneTranslations/PruneTranslations'
import { RecoverLostJobs } from './RecoverLostJobs/RecoverLostJobs'
import { RefreshEventLabels } from './RefreshEventLabels/RefreshEventLabels'
import { SendPostEventFollowUps } from './RegistrationNotifications/SendPostEventFollowUps'
import { SendSessionReminders } from './RegistrationNotifications/SendSessionReminders'
import { ScreenSubmissions } from './ScreenSubmissions/ScreenSubmissions'
import { SyncLectureMetadata } from './SyncLectureMetadata/SyncLectureMetadata'
import { TranscribeRecording } from './TranscribeRecording/TranscribeRecording'
import { VerifyEmbeds } from './VerifyEmbeds/VerifyEmbeds'

// Export all tasks as an array
// Note: TrackUsage and ResetUsage tasks are auto-registered by the usagePlugin
export const tasks = [
  RecordAtlasSnapshot,
  CheckCachePurge,
  CleanupOrphanedMedia,
  DeliverSubmissions,
  ExpireEvents,
  LocalizeEventAddress,
  LocalizeRegionName,
  PruneTranslations,
  RecoverLostJobs,
  RefreshEventLabels,
  ScreenSubmissions,
  SendPostEventFollowUps,
  SendDigests,
  SendSessionReminders,
  CleanupCollections,
  SyncLectureMetadata,
  TranscribeRecording,
  VerifyEmbeds,
]
