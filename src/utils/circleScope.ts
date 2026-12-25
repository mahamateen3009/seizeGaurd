import type {
  CareCircle,
  CircleMemberPublicProfile,
  SeizureLog,
  SosEvent,
} from '../types/database';
import { classifyLog } from './logClassification';

export interface CircleReportScope {
  circle: CareCircle | null;
  circleName: string;
  patientName: string;
  scopedLogs: SeizureLog[];
  scopedSosEvents: SosEvent[];
  memberNames: Record<string, string>;
}

interface ResolveCircleScopeParams {
  selectedCircleId: string;
  circles: CareCircle[];
  circleMembers: CircleMemberPublicProfile[];
  logs: SeizureLog[];
  sosEvents?: SosEvent[];
  currentUserId: string;
  currentUserName: string;
}

/**
 * Strictly filters logs/events by the selected Care Circle and dynamically
 * resolves the patient belonging to that circle (never defaulting to the
 * logged-in caregiver's name when viewing another person's circle).
 */
export function resolveCircleReportScope({
  selectedCircleId,
  circles,
  circleMembers,
  logs,
  sosEvents = [],
  currentUserId,
  currentUserName,
}: ResolveCircleScopeParams): CircleReportScope {
  const circle = circles.find((c) => c.id === selectedCircleId) ?? null;

  const memberNames: Record<string, string> = {};
  for (const m of circleMembers) {
    if (m.full_name?.trim()) {
      memberNames[m.user_id] = m.full_name.trim();
    }
  }
  if (currentUserName.trim()) {
    memberNames[currentUserId] = currentUserName.trim();
  }

  if (!circle) {
    const personalLogs = logs.filter((l) => l.circle_id === null);
    return {
      circle: null,
      circleName: 'Personal Logs',
      patientName: currentUserName.trim() || 'SeizeGuard Member',
      scopedLogs: personalLogs,
      scopedSosEvents: [],
      memberNames,
    };
  }

  const scopedLogs = logs.filter((l) => l.circle_id === circle.id);
  const scopedSosEvents = sosEvents.filter((e) => e.circle_id === circle.id);
  const membersInCircle = circleMembers.filter((m) => m.circle_id === circle.id);

  const nameInCircle: Record<string, string> = {};
  for (const m of membersInCircle) {
    if (m.full_name?.trim()) {
      nameInCircle[m.user_id] = m.full_name.trim();
    }
  }
  if (
    currentUserName.trim() &&
    (circle.created_by === currentUserId ||
      membersInCircle.some((m) => m.user_id === currentUserId))
  ) {
    nameInCircle[currentUserId] = currentUserName.trim();
  }

  let patientName = '';

  if (circle.created_by !== currentUserId) {
    // Viewing/exporting someone else's Care Circle (e.g., Muma's circle):
    // Attribute to the circle creator first, or another non-self member, never self.
    const creatorName = nameInCircle[circle.created_by];
    if (creatorName) {
      patientName = creatorName;
    } else {
      const otherMemberWithLog = scopedLogs.find((l) => l.user_id !== currentUserId);
      if (otherMemberWithLog && nameInCircle[otherMemberWithLog.user_id]) {
        patientName = nameInCircle[otherMemberWithLog.user_id];
      } else {
        const anyOtherMember = membersInCircle.find(
          (m) => m.user_id !== currentUserId && m.full_name?.trim()
        );
        patientName =
          anyOtherMember?.full_name.trim() || `${circle.name.trim()} Member`;
      }
    }
  } else {
    // Circle was created by currentUserId:
    // If another member in the circle has active guard or auto/SOS episodes while
    // currentUserId does not, attribute to that protected member; otherwise creator.
    const otherMembers = membersInCircle.filter((m) => m.user_id !== currentUserId);
    if (otherMembers.length > 0) {
      const selfHasAlertOrGuard =
        membersInCircle.some((m) => m.user_id === currentUserId && m.is_guard_active) ||
        scopedLogs.some(
          (l) => l.user_id === currentUserId && classifyLog(l) !== 'self_logged'
        );

      const protectedOther = otherMembers.find(
        (m) =>
          m.is_guard_active ||
          scopedLogs.some(
            (l) => l.user_id === m.user_id && classifyLog(l) !== 'self_logged'
          )
      );

      if (!selfHasAlertOrGuard && protectedOther?.full_name?.trim()) {
        patientName = protectedOther.full_name.trim();
      }
    }

    if (!patientName) {
      patientName =
        nameInCircle[currentUserId] || currentUserName.trim() || 'SeizeGuard Member';
    }
  }

  return {
    circle,
    circleName: circle.name,
    patientName,
    scopedLogs,
    scopedSosEvents,
    memberNames,
  };
}
