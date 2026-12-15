export type ServiceType = 'thursday' | 'sunday' | 'event';
export type AppRole = 'desk' | 'sub_leader' | 'team_leader' | 'admin';

export type Minister = { id: string; full_name: string };

export type RoleInfo = {
  id: string;
  name: string;
  sub_department_id: string;
  sub_department: string;
};

export type ServiceInfo = {
  id: string;
  title: string | null;
  type: ServiceType;
  service_date: string;
  initial_tag_count: number;
  status: 'open' | 'closed';
};

/** One minister's visit to one service, as the desk sees it. */
export type CheckinRec = {
  id: string;
  service_id: string;
  minister_id: string;
  checked_in_at: string;
  checked_out_at: string | null;
  tags_taken: number;
  tags_returned: number;
  role_ids: string[];
  /** True while this change exists only on this device (not yet confirmed by the server). */
  pending?: boolean;
};

export type CheckInOp = {
  seq?: number;
  kind: 'check_in';
  id: string; // client-generated visit id: makes retries safe
  service_id: string;
  minister_id: string;
  role_ids: string[];
  tags: number;
  at: string;
  device: string;
  error?: string; // set when the server refused it for good
};

export type CheckOutOp = {
  seq?: number;
  kind: 'check_out';
  checkin_id: string;
  service_id: string;
  minister_id: string;
  tags_returned: number;
  at: string;
  error?: string;
};

export type QueueOp = CheckInOp | CheckOutOp;

/** Everything the desk needs, as last fetched from the server. */
export type ServerSnapshot = {
  service: ServiceInfo | null;
  ministers: Minister[];
  roles: RoleInfo[];
  /** minister id -> role ids they usually serve (pre-fills the check-in form) */
  usual: Record<string, string[]>;
  checkins: CheckinRec[];
  syncedAt: string | null;
};

export const EMPTY_SNAPSHOT: ServerSnapshot = {
  service: null, ministers: [], roles: [], usual: {}, checkins: [], syncedAt: null,
};
