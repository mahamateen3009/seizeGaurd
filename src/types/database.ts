export type TriggerType =
  | 'manual_sos'
  | 'auto_fall'
  | 'erratic_touch'
  | 'rapid_app_switch'
  | 'volume_button_mash'
  | 'power_button_toggle'
  | 'manual_log';
export type SosStatus = 'active' | 'acknowledged' | 'resolved';
export type SeizureSource = 'auto_fall' | 'manual_sos' | 'manual_log';
export type SeizureType =
  | 'Tonic-Clonic'
  | 'Absence'
  | 'Focal'
  | 'Myoclonic'
  | 'Other';

export interface Profile {
  id: string;
  full_name: string;
  is_guard_active: boolean;
  lat: number | null;
  lng: number | null;
  push_subscription: Record<string, unknown> | null;
  alert_email: string | null;
  email_alerts_enabled: boolean;
  updated_at: string;
}

export interface CircleMemberPublicProfile {
  circle_id: string;
  user_id: string;
  full_name: string;
  is_guard_active: boolean;
  lat: number | null;
  lng: number | null;
  updated_at: string;
}

export interface CareCircle {
  id: string;
  name: string;
  invite_code: string;
  created_by: string;
  created_at: string;
}

export interface CircleMember {
  id: string;
  circle_id: string;
  user_id: string;
  joined_at: string;
  profile?: CircleMemberPublicProfile | null;
}

export interface CareCircleWithMembers extends CareCircle {
  members: CircleMember[];
}

export interface SosEvent {
  id: string;
  triggered_by: string;
  circle_id: string;
  lat: number | null;
  lng: number | null;
  trigger_type: TriggerType;
  status: SosStatus;
  acknowledged_by: string | null;
  seizure_type?: SeizureType | null;
  duration_seconds?: number;
  possible_trigger?: string | null;
  notes?: string;
  created_at: string;
}

export interface SeizureLog {
  id: string;
  user_id: string;
  circle_id: string | null;
  occurred_at: string;
  duration_seconds: number;
  source: SeizureSource;
  seizure_type?: SeizureType | null;
  possible_trigger?: string | null;
  notes: string;
}
